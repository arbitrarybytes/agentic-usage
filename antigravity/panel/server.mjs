#!/usr/bin/env node
// Zero-dependency MCP stdio server for the Antigravity Usage Meter `aux_pane`
// MCP App prototype. Supports both newline-delimited JSON-RPC and
// Content-Length framing on stdin, replying in the same framing format.

import { formatSnapshotText, getUsageSnapshot } from './snapshot.mjs'
import { buildAppHtml } from './ui-bundle.mjs'

const APP_URI = 'ui://usage-meter/app.html'
const APP_MIME = 'text/html;profile=mcp-app'
const PROTOCOL_VERSION = '2025-11-25'

const TOOLS = [
  {
    name: 'open_usage_meter',
    title: 'Usage Meter',
    description: 'Opens the graphical Usage Meter panel showing Context, 5-hour, and Weekly dials.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    _meta: {
      ui: { resourceUri: APP_URI },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: 'Usage Meter' },
          { type: 'global', title: 'Usage Meter' },
        ],
      },
    },
  },
  {
    name: 'get_usage_snapshot',
    title: 'Get usage snapshot',
    description: 'Returns the latest normalized Context, 5-hour, and Weekly usage dials.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    _meta: {
      ui: { visibility: ['app'] },
    },
  },
  {
    name: 'refresh_usage',
    title: 'Refresh usage',
    description: 'Forces a fresh usage read from agy CLI or the shared statusline state file.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    _meta: {
      ui: { visibility: ['app'] },
    },
  },
]

const RESOURCES = [
  {
    uri: APP_URI,
    name: 'Usage Meter app',
    description: 'Self-contained MCP App UI for the Antigravity Usage Meter.',
    mimeType: APP_MIME,
    _meta: {
      ui: { prefersBorder: false },
    },
  },
]

let framing = 'newline'

function sendMessage(msg) {
  const json = JSON.stringify(msg)
  if (framing === 'content-length') {
    const byteLen = Buffer.byteLength(json, 'utf8')
    process.stdout.write(`Content-Length: ${byteLen}\r\n\r\n${json}`)
  } else {
    process.stdout.write(`${json}\n`)
  }
}

function sendResult(id, result) {
  sendMessage({ jsonrpc: '2.0', id, result })
}

function sendError(id, code, message) {
  sendMessage({ jsonrpc: '2.0', id, error: { code, message } })
}

/** An object whose `method`, if any, is a string. Batches (arrays) aren't supported. */
function isRequest(msg) {
  if (msg === null || typeof msg !== 'object' || Array.isArray(msg)) return false
  return msg.method === undefined || typeof msg.method === 'string'
}

async function handleRequest(msg) {
  if (!isRequest(msg)) {
    sendError(null, -32600, 'Invalid Request')
    return
  }
  const { id, method, params } = msg
  const isNotification = id === undefined || id === null

  try {
    if (method === 'initialize') {
      if (!isNotification) {
        sendResult(id, {
          protocolVersion: params?.protocolVersion || PROTOCOL_VERSION,
          capabilities: {
            tools: { listChanged: false },
            resources: { listChanged: false },
          },
          serverInfo: {
            name: 'usage-meter-panel',
            version: '0.1.0',
          },
        })
      }
      return
    }

    if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
      return
    }

    if (method === 'ping') {
      if (!isNotification) sendResult(id, {})
      return
    }

    if (method === 'resources/list') {
      if (!isNotification) sendResult(id, { resources: RESOURCES })
      return
    }

    if (method === 'resources/read') {
      if (params?.uri !== APP_URI) {
        if (!isNotification) sendError(id, -32002, `Resource not found: ${params?.uri}`)
        return
      }
      const html = buildAppHtml()
      if (!isNotification) {
        sendResult(id, {
          contents: [
            {
              uri: APP_URI,
              mimeType: APP_MIME,
              text: html,
            },
          ],
        })
      }
      return
    }

    if (method === 'tools/list') {
      if (!isNotification) sendResult(id, { tools: TOOLS })
      return
    }

    if (method === 'tools/call') {
      const name = params?.name
      if (name === 'open_usage_meter' || name === 'get_usage_snapshot' || name === 'refresh_usage') {
        const snapshot = await getUsageSnapshot()
        if (!isNotification) {
          sendResult(id, {
            content: [{ type: 'text', text: formatSnapshotText(snapshot) }],
            structuredContent: snapshot,
          })
        }
        return
      }
      if (!isNotification) sendError(id, -32601, `Unknown tool: ${name}`)
      return
    }

    if (!isNotification) {
      sendError(id, -32601, `Method not found: ${method}`)
    }
  } catch (err) {
    process.stderr.write(`[usage-meter-panel] error handling ${method}: ${err?.message || err}\n`)
    if (!isNotification) {
      sendError(id, -32603, 'Internal server error')
    }
  }
}

let buffer = Buffer.alloc(0)

function drainBuffer() {
  while (buffer.length > 0) {
    const headerEnd = buffer.indexOf('\r\n\r\n')
    const asPrefix = buffer.subarray(0, Math.min(16, buffer.length)).toString('ascii')

    if (asPrefix.startsWith('Content-Length:')) {
      if (headerEnd === -1) return
      const header = buffer.subarray(0, headerEnd).toString('ascii')
      const match = /Content-Length:\s*(\d+)/i.exec(header)
      if (!match) {
        buffer = buffer.subarray(headerEnd + 4)
        continue
      }
      const len = Number(match[1])
      const total = headerEnd + 4 + len
      if (buffer.length < total) return
      framing = 'content-length'
      const body = buffer.subarray(headerEnd + 4, total).toString('utf8')
      buffer = buffer.subarray(total)
      try {
        void handleRequest(JSON.parse(body))
      } catch (err) {
        process.stderr.write(`[usage-meter-panel] invalid JSON: ${err?.message}\n`)
      }
      continue
    }

    const nl = buffer.indexOf('\n')
    if (nl === -1) return
    const line = buffer.subarray(0, nl).toString('utf8').trim()
    buffer = buffer.subarray(nl + 1)
    if (line === '') continue
    framing = 'newline'
    try {
      void handleRequest(JSON.parse(line))
    } catch (err) {
      process.stderr.write(`[usage-meter-panel] invalid JSON line: ${err?.message}\n`)
    }
  }
}

process.stdin.on('data', chunk => {
  buffer = Buffer.concat([buffer, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)])
  drainBuffer()
})

process.stdin.on('end', () => {
  if (buffer.length > 0) {
    const rest = buffer.toString('utf8').trim()
    buffer = Buffer.alloc(0)
    if (rest.startsWith('{')) {
      try {
        void handleRequest(JSON.parse(rest))
      } catch {
        // Ignore trailing partial input.
      }
    }
  }
})
