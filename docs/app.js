(function () {
  'use strict';

  /* ------------------------------------------------------------------ util */

  var store = {
    get: function (k) { try { return window.localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { if (v == null) window.localStorage.removeItem(k); else window.localStorage.setItem(k, v); } catch (e) {} }
  };
  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function mq(q) { try { return window.matchMedia(q); } catch (e) { return { matches: false }; } }
  function onMq(m, fn) { if (m.addEventListener) m.addEventListener('change', fn); else if (m.addListener) m.addListener(fn); }
  var reduceMotion = mq('(prefers-reduced-motion: reduce)');
  function safe(fn) { return function () { try { return fn.apply(this, arguments); } catch (err) { console.error('[usage-meter]', err); } }; }
  var announceTimer;
  function announce(msg) {
    var el = $('#announce');
    if (!el) return;
    el.textContent = '';
    clearTimeout(announceTimer);
    announceTimer = setTimeout(function () { el.textContent = msg; }, 50);
  }

  /*@port*/
  /* ------------------------------------------- meter: port of shared/meter.mjs */

  var COLUMN = 23, GAP = 3, AHEAD_AMBER = 10, MIN_DELTA = 0.5, LEVELS = [0, 1];
  function isNumber(v) { return typeof v === 'number' && isFinite(v); }

  function bandOf(percent, pace, runsOutBeforeReset) {
    if (percent >= 90) return 'red';
    if (percent >= 70 || runsOutBeforeReset) return 'amber';
    if (isNumber(pace) && percent - pace >= AHEAD_AMBER) return 'amber';
    return 'green';
  }

  function duration(seconds) {
    var minutes = Math.max(1, Math.round(seconds / 60));
    var hours = Math.floor(minutes / 60);
    var days = Math.floor(hours / 24);
    if (days >= 1) return hours % 24 === 0 ? days + 'd' : days + 'd ' + (hours % 24) + 'h';
    if (hours >= 10) return hours + 'h';
    if (hours >= 1) return minutes % 60 === 0 ? hours + 'h' : hours + 'h ' + (minutes % 60) + 'm';
    return minutes + 'm';
  }

  function formatDelta(delta) { var r = Math.round(delta * 10) / 10; return '+' + (r % 1 === 0 ? String(r) : r.toFixed(1)) + '%'; }
  function deltaTag(d) { return isNumber(d.delta) && d.delta >= MIN_DELTA ? '(' + formatDelta(d.delta) + ')' : ''; }
  function captionWithDelta(d) { var t = deltaTag(d); if (!t) return d.caption || ''; return d.caption ? d.caption + ' ' + t : t; }
  function truncate(text, width) { if (width <= 0) return ''; return text.length > width ? text.slice(0, width - 1) + '\u2026' : text; }

  // The pieces of a dial's text, in the order a layout writes them. detail shows in the full layout only.
  function partsOf(d, layout) {
    var parts = [];
    function add(text, isWarning) { if (text) parts.push({ text: text, isWarning: isWarning }); }
    if (layout === 'full') add(d.detail, false);
    add(d.note, false);
    add(d.isFull ? 'limit reached' : undefined, true);
    add(d.resets, false);
    add(d.runsOut, true);
    return parts;
  }
  function captioned(d) { d.caption = partsOf(d, 'full').map(function (p) { return p.text; }).join(' \u00B7 '); return d; }
  function layoutOf(value) { return value === 'full' || value === 'text' || value === 'grouped' ? value : 'compact'; }

  // A dial's text at a wording level: 0 is the full text, 1 the shortest.
  function reword(text, level) {
    if (!(level >= 1)) return text;
    return text.replace('resets in ', 'resets ').replace('runs out in ', 'out ');
  }

  function fitCaption(d, width) {
    var base = d.caption || '', tag = deltaTag(d);
    if (base === '') return tag.length <= width ? tag : '';
    if (d.note && d.detail && base.length > width) {
      var suffix = ' \u00B7 ' + d.note, left = width - suffix.length;
      return left >= 2 ? truncate(d.detail, left) + suffix : truncate(d.note, width);
    }
    var steps = LEVELS.map(function (level) { return reword(base, level); });
    var shortest = steps[steps.length - 1].replace(/^limit reached(?= \u00B7 |$)/, 'full');
    steps.push(shortest);
    function join(t) { return tag === '' ? t : t + ' ' + tag; }
    var i;
    for (i = 0; i < steps.length; i++) if (join(steps[i]).length <= width) return join(steps[i]);
    for (i = 0; i < steps.length; i++) {
      if (steps[i].length <= width) {
        if (/\bresets /.test(steps[i])) return steps[i];
        break;
      }
    }
    if (tag === '') return truncate(shortest, width);
    var room = width - tag.length - 1;
    var reset = shortest.split(' \u00B7 out ')[0];
    if (/\bresets /.test(reset) && reset.length <= width && room <= reset.length) return truncate(shortest, width);
    if (room >= 4) return join(truncate(shortest, room));
    return tag.length <= width ? tag : truncate(base, width);
  }

  function barCells(d, cells) {   // 'f' filled, 'e' empty, 't' tick (tick wins, as in bar())
    cells = cells || 10;
    var step = 100 / cells;
    var filled = Math.min(cells, Math.ceil((d.percent * cells) / 100));
    var tick = d.pace === undefined ? -1 : Math.min(cells - 1, Math.floor(d.pace / step));
    var out = [];
    for (var i = 0; i < cells; i++) out.push(i === tick ? 't' : i < filled ? 'f' : 'e');
    return out;
  }
  function bandCls(b) { return b === 'red' ? 'r' : b === 'amber' ? 'a' : 'g'; }
  function pad(s, n, left) { while (s.length < n) s = left ? ' ' + s : s + ' '; return s; }
  function spaces(n) { return n > 0 ? new Array(n + 1).join(' ') : ''; }

  // A row is an array of segments: {text, tag, cls} or {cells, band}.
  function segsLen(segs) { return segs.reduce(function (n, s) { return n + (s.cells ? s.cells.length : s.text.length); }, 0); }
  function textCls(d, isWarning) { return isWarning ? bandCls(d.band) : 'dim'; }

  function clip(segs, width) {
    if (segsLen(segs) <= width) return segs;
    var out = [], room = width - 1;
    for (var i = 0; i < segs.length && room > 0; i++) {
      var s = segs[i], copy = {};
      for (var k in s) copy[k] = s[k];
      if (s.cells) copy.cells = s.cells.slice(0, room); else copy.text = s.text.slice(0, room);
      out.push(copy);
      room -= s.cells ? s.cells.length : s.text.length;
    }
    return width > 0 ? out.concat([{ text: '\u2026' }]) : [];
  }

  // A dial in the compact or text layout.
  function rowDial(d, layout, level) {
    var tag = deltaTag(d), out = [{ text: d.short || d.label, tag: 'b' }, { text: ' ' }];
    if (layout === 'compact') out.push({ cells: barCells(d, 5), band: d.band }, { text: ' ' });
    out.push({ text: d.percent + '%', tag: 'b', cls: bandCls(d.band) });
    if (tag !== '') out.push({ text: ' ' }, { text: tag, cls: textCls(d, d.isWarning) + ' delta' });
    partsOf(d, layout).forEach(function (part, i) {
      if (layout === 'text') out.push({ text: ', ', cls: 'dim' });
      else out.push(i === 0 ? { text: ' ' } : { text: ' \u00B7 ', cls: 'dim' });
      out.push({ text: reword(part.text, level), cls: textCls(d, part.isWarning) });
    });
    return out;
  }

  // A dial on a row of its own: where it is too wide, the delta tag goes first, then "limit reached" becomes "full".
  function narrowDial(d, layout, width) {
    var level = LEVELS[LEVELS.length - 1], cell = rowDial(d, layout, level);
    if (segsLen(cell) <= width) return cell;
    var bare = {};
    for (var k in d) if (k !== 'delta') bare[k] = d[k];
    var untagged = rowDial(bare, layout, level);
    if (segsLen(untagged) <= width) return untagged;
    var state = -1;
    untagged.forEach(function (s, i) { if (s.text === 'limit reached') state = i; });
    if (state < 0) return untagged;
    var short = untagged.slice();
    short[state] = { text: 'full', cls: untagged[state].cls };
    var isCut = segsLen(untagged.slice(0, state + 1)) >= width;
    return isCut || segsLen(short) <= width ? short : untagged;
  }

  // One row at the longest wording that fits, else as many rows as the shortest wording needs.
  function renderRow(dials, layout, width) {
    var between = layout === 'text' ? { text: ' \u00B7 ', cls: 'dim' } : { text: '   ' };
    function rowOf(cells) { return cells.reduce(function (row, cell, i) { return row.concat(i === 0 ? cell : [between].concat(cell)); }, []); }
    var cells;
    for (var l = 0; l < LEVELS.length; l++) {
      cells = dials.map(function (d) { return rowDial(d, layout, LEVELS[l]); });
      if (segsLen(rowOf(cells)) <= width) return [rowOf(cells)];
    }
    var rows = [];
    dials.forEach(function (d) {
      var cell = narrowDial(d, layout, width);
      var last = rows[rows.length - 1];
      if (last && segsLen(rowOf(last.concat([cell]))) <= width) last.push(cell);
      else rows.push([cell]);
    });
    return rows.map(function (row) { return clip(rowOf(row), width); });
  }

  function head(d) {
    return [
      { text: pad(d.label.slice(0, 7), 7), tag: 'b' }, { text: ' ' },
      { cells: barCells(d), band: d.band }, { text: ' ' },
      { text: pad(d.percent + '%', 4, true), tag: 'b', cls: bandCls(d.band) }
    ];
  }
  // Returns 1 or 2 segments; the delta tag gets its own span so it can be highlighted.
  function captionSegs(d, text) {
    var cls = textCls(d, d.isWarning), tag = deltaTag(d);
    if (tag && text.length > tag.length && text.slice(-tag.length) === tag) {
      return [{ text: text.slice(0, -tag.length), cls: cls }, { text: tag, cls: cls + ' delta' }];
    }
    return [{ text: text, cls: cls }];
  }

  // Two rows of bars and captions where the columns fit, one row per dial where they do not.
  function renderFull(dials, width) {
    for (var l = 0; l < LEVELS.length; l++) {
      var caps = dials.map(function (d) {
        return captionWithDelta({ caption: reword(d.caption || '', LEVELS[l]), delta: d.delta });
      });
      var cols = caps.map(function (c) { return Math.max(COLUMN, c.length); });
      if (cols.reduce(function (n, w) { return n + w; }, 0) + (dials.length - 1) * GAP > width) continue;
      var top = [], bottom = [];
      dials.forEach(function (d, i) {
        var last = i === dials.length - 1, segs = captionSegs(d, caps[i]);
        top.push.apply(top, head(d));
        if (!last) top.push({ text: spaces(cols[i] - segsLen(head(d)) + GAP) });
        bottom.push.apply(bottom, segs);
        if (!last) bottom.push({ text: spaces(cols[i] - caps[i].length + GAP) });
      });
      return caps.some(function (c) { return c !== ''; }) ? [top, bottom] : [top];
    }
    var room = Math.max(0, width - COLUMN - 2);
    return dials.map(function (d) {
      var text = fitCaption(d, room);
      return clip(text === '' ? head(d) : head(d).concat([{ text: '  ' }], captionSegs(d, text)), width);
    });
  }

  function isContext(d) { return d.id === 'context'; }
  function isLimit(d) { return d.id !== 'context'; }

  // The grouped layout's context row: its bar makes the row `total` wide, with at least 5 cells.
  function contextRow(d, total) {
    var label = d.short || d.label, pct = d.percent + '%';
    var cells = Math.max(5, total - label.length - pct.length - 2);
    return [{ text: label, tag: 'b' }, { text: ' ' }, { cells: barCells(d, cells), band: d.band }, { text: ' ' },
      { text: pct, tag: 'b', cls: bandCls(d.band) }];
  }

  // The limits as compact draws them, under a context bar as wide as their widest row.
  function renderGrouped(dials, width) {
    var context = dials.filter(isContext)[0], limits = dials.filter(isLimit);
    if (!context || !limits.length) return renderRow(dials, 'compact', width);
    var rows = renderRow(limits, 'compact', width);
    return [clip(contextRow(context, Math.max.apply(null, rows.map(segsLen))), width)].concat(rows);
  }

  // The status lines' rows at a terminal width, in the compact, text, full or grouped layout.
  function render(dials, width, layout) {
    if (!dials.length) return [];
    var chosen = layoutOf(layout);
    if (chosen === 'full') return renderFull(dials, width);
    if (chosen === 'grouped') return renderGrouped(dials, width);
    return renderRow(dials, chosen, width);
  }

  /* --------------------------------------------------------- simulator math */

  var WINDOWS = {
    '5h':  { sec: 5 * 3600,  unitSec: 60,   units: 300, max: 299, label: '5-hour', total: '5h', spoken: '5-hour window' },
    week:  { sec: 7 * 86400, unitSec: 3600, units: 168, max: 167, label: 'Weekly', total: '7d', spoken: 'weekly window' }
  };

  // label and short: what the dial is called; W: the window length in seconds.
  // claude: the Claude Code band keeps the pace tick at 100%; the other meters do not.
  function limitDial(label, W, used, elapsedSec, delta, short, claude) {
    var percent = Math.round(used), remaining = W - elapsedSec, clock = (elapsedSec / W) * 100;
    var isFull = used >= 100, runsOutIn, projected, notProjected;
    if (!isFull) {
      if (elapsedSec >= W * 0.02 && used > 0) {
        projected = ((100 - used) * elapsedSec) / used;
        if (projected < remaining) runsOutIn = projected;
      } else {
        notProjected = used <= 0 ? 'nothing used yet' : 'under 2% of the window has passed';
      }
    }
    var pace = !isFull || claude ? clock : undefined;
    return captioned({
      label: label, short: short || label, used: used, percent: percent, pace: pace, clock: clock, delta: delta,
      remaining: remaining, elapsed: elapsedSec, projected: projected, notProjected: notProjected, limit: isFull,
      band: isFull ? 'red' : bandOf(percent, pace, runsOutIn !== undefined),
      resets: 'resets in ' + duration(remaining),
      runsOutIn: runsOutIn,
      runsOut: runsOutIn === undefined ? undefined : 'runs out in ~' + duration(runsOutIn),
      isFull: isFull, isWarning: isFull || runsOutIn !== undefined
    });
  }

  function bandReason(d) {
    if (d.limit) return 'limit reached';
    if (d.percent >= 90) return '90% or more';
    if (d.percent >= 70) return '70% or more';
    if (d.isWarning) return 'runs out before the reset';
    if (d.percent - d.clock >= AHEAD_AMBER) return '10 or more points ahead of pace';
    return 'under 70% and not running out';
  }

  function fmt(n) { return n % 1 === 0 ? String(n) : n.toFixed(1); }
  function dur0(sec, unit) { return sec === 0 ? '0' + unit : duration(sec); }

  // The arithmetic behind a state: an array of lines, each an array of {text, cls} segments.
  // winSpec: { total: '5h' | '7d' | '30d', unit: 'm' | 'h' | 'd' }.
  function traceLines(winSpec, used, turn, d) {
    var T = winSpec.total, win = winSpec.unit, lines = [];
    function line(label, text) { return [{ text: pad(label, 10) + text }]; }
    lines.push(line('window', T + ': ' + dur0(d.elapsed, win) + ' in, ' + dur0(d.remaining, win) + ' left'));
    lines.push(line('pace', dur0(d.elapsed, win) + ' \u00F7 ' + T + ' = ' + Math.round(d.clock) + '%'));
    var diff = Math.round(d.percent - d.clock), n = Math.abs(diff), rel;
    if (diff === 0) rel = 'on pace';
    else rel = (n === 1 ? '1 point' : n + ' points') + (diff > 0 ? ' ahead of pace' : ' behind pace');
    lines.push(line('used', fmt(used) + '%, ' + rel));
    if (d.limit) {
      lines.push(line('run-out', 'limit reached: nothing left to project'));
    } else if (d.notProjected) {
      lines.push(line('run-out', 'not projected: ' + d.notProjected));
    } else {
      var X = duration(d.projected), Y = duration(d.remaining);
      lines.push(line('run-out', '(100 \u2212 ' + fmt(used) + ') \u00D7 ' + dur0(d.elapsed, win) + ' \u00F7 ' + fmt(used) + ' = ' + X));
      lines.push(line('', d.projected < d.remaining
        ? X + ' < ' + Y + ', so the caption adds "runs out in ~' + X + '"'
        : X + ' \u2265 ' + Y + ', so the caption is only "resets in ' + Y + '"'));
    }
    lines.push(line('delta', turn >= MIN_DELTA
      ? formatDelta(turn) + ' last turn, shown as (' + formatDelta(turn) + ')'
      : 'under 0.5 points, not shown'));
    lines.push([{ text: pad('band', 10) }, { text: d.band, cls: bandCls(d.band) }, { text: ': ' + bandReason(d) }]);
    return lines;
  }

  /* ------------------------------------------------------------ gauge geometry */

  function polar(r, deg) { var a = deg * Math.PI / 180; return [100 + r * Math.cos(a), 104 + r * Math.sin(a)]; }
  function f2(p) { return p[0].toFixed(2) + ' ' + p[1].toFixed(2); }
  function segPath(i) {
    var a0 = 180 + 18 * i + 1.2, a1 = a0 + 15.6;
    return 'M' + f2(polar(92, a0)) + ' A92 92 0 0 1 ' + f2(polar(92, a1)) +
           ' L' + f2(polar(66, a1)) + ' A66 66 0 0 0 ' + f2(polar(66, a0)) + ' Z';
  }
  /*@endport*/

  /* ---------------------------------------------------------------- screen */

  function cellEl(kind) {
    var i = document.createElement('i');
    i.className = 'c c--' + kind;
    i.textContent = kind === 't' ? '\u2503' : kind === 'f' ? '\u2588' : '\u2591';
    return i;
  }
  function paintRows(screen, rows) {
    var frag = document.createDocumentFragment();
    rows.forEach(function (segs) {
      var row = document.createElement('span'); row.className = 'row';
      segs.forEach(function (s) {
        var el;
        if (s.cells) {
          el = document.createElement('span'); el.className = 'bar'; el.setAttribute('data-band', s.band);
          s.cells.forEach(function (k) { el.appendChild(cellEl(k)); });
        } else if (s.tag || s.cls) {
          el = document.createElement(s.tag || 'span'); if (s.cls) el.className = s.cls; el.textContent = s.text;
        } else el = document.createTextNode(s.text);
        row.appendChild(el);
      });
      frag.appendChild(row);
    });
    while (screen.firstChild) screen.removeChild(screen.firstChild);
    screen.appendChild(frag);
  }
  function measureCols(screen) {
    var probe = document.createElement('span');
    probe.textContent = '0000000000';
    probe.style.cssText = 'position:absolute;visibility:hidden;white-space:pre;';
    screen.appendChild(probe);
    var ch = probe.getBoundingClientRect().width / 10;
    screen.removeChild(probe);
    var cs = getComputedStyle(screen);
    var inner = screen.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    return ch > 0 ? Math.max(COLUMN, Math.floor(inner / ch)) : 42;
  }

  /* ----------------------------------------------------------------- gauge */

  var SVGNS = 'http://www.w3.org/2000/svg';
  function svgEl(name, attrs) { var el = document.createElementNS(SVGNS, name); for (var k in attrs) el.setAttribute(k, attrs[k]); return el; }
  function drawGauge(svg, d) {
    var title = svg.querySelector('title');
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    if (title) svg.appendChild(title);
    var filled = Math.min(10, Math.ceil(d.percent / 10));
    for (var i = 0; i < 10; i++) svg.appendChild(svgEl('path', { d: segPath(i), 'class': 'gauge__seg gauge__seg--' + (i < filled ? d.band : 'empty') }));
    if (isNumber(d.pace)) {
      var a = 180 + 1.8 * Math.max(0, Math.min(100, d.pace)), p0 = polar(58, a), p1 = polar(100, a);
      var xy = { x1: p0[0].toFixed(2), y1: p0[1].toFixed(2), x2: p1[0].toFixed(2), y2: p1[1].toFixed(2) };
      svg.appendChild(svgEl('line', Object.assign({ 'class': 'gauge__halo' }, xy)));
      svg.appendChild(svgEl('line', Object.assign({ 'class': 'gauge__tick' }, xy)));
    }
    var t = svgEl('text', { x: '100', y: '100', 'text-anchor': 'middle', 'class': 'gauge__pct gauge__pct--' + d.band });
    t.textContent = String(d.percent);
    var u = svgEl('tspan', { 'class': 'gauge__unit' }); u.textContent = '%'; t.appendChild(u);
    svg.appendChild(t);
    var label = d.label + ': ' + d.percent + '%' + (d.caption ? ', ' + captionWithDelta(d) : '');
    if (title) title.textContent = label; else svg.setAttribute('aria-label', label);
  }

  /* ------------------------------------------------------ new pure functions */

  // The Claude Code plugin has two layouts: the switchers' other names draw its default one.
  function claudeLayoutOf(layout) { return layout === 'grouped' ? 'grouped' : 'default'; }

  // One dial of Claude Code's terminal band. Only grouped shortens the wording, at level 1.
  function claudeDial(d, level) {
    var out = [{ text: d.short, tag: 'b' }, { text: ' ' }, { cells: barCells(d, 5), band: d.band }, { text: ' ' },
      { text: d.percent + '%', tag: 'b', cls: bandCls(d.band) }];
    partsOf(d, 'compact').forEach(function (part, i) {
      out.push({ text: (i === 0 ? ' ' : ' \u00B7 ') + reword(part.text, level), cls: textCls(d, part.isWarning) });
    });
    return out;
  }

  // A dial wider than the terminal wraps onto more rows, between its pieces.
  function wrapSegs(segs, width) {
    var rows = [[]];
    segs.forEach(function (s) {
      var row = rows[rows.length - 1];
      if (row.length && segsLen(row) + segsLen([s]) > width) {
        rows.push(row = []);
        if (s.text) s = { text: s.text.replace(/^ (\u00B7 )?/, ''), tag: s.tag, cls: s.cls };
      }
      row.push(s);
    });
    return rows.map(function (row) { return clip(row, width); });
  }

  // Dials side by side, wrapping as an Ink Box does.
  function claudeRows(dials, cols, level) {
    var packed = [];
    dials.forEach(function (d) {
      var cell = claudeDial(d, level), last = packed[packed.length - 1];
      if (last && segsLen(last) + GAP + segsLen(cell) <= cols) last.push.apply(last, [{ text: spaces(GAP) }].concat(cell));
      else packed.push(cell);
    });
    return packed.reduce(function (rows, row) { return rows.concat(wrapSegs(row, cols)); }, []);
  }

  // Claude Code's grouped band, with the context row last: the wording shortens when the limits row does not fit,
  // and a row too wide even so leaves the context row the band's width.
  function claudeGrouped(dials, cols) {
    var context = dials.filter(isContext)[0], limits = dials.filter(isLimit);
    function widthAt(level) {
      return limits.reduce(function (n, d) { return n + segsLen(claudeDial(d, level)); }, GAP * Math.max(0, limits.length - 1));
    }
    var level = widthAt(0) <= cols ? 0 : 1;
    var rows = claudeRows(limits, cols, level);
    if (!context) return rows;
    return rows.concat([clip(contextRow(context, limits.length ? Math.min(cols, widthAt(level)) : 0), cols)]);
  }

  // Claude Code's terminal band.
  function terminalRows(dials, cols, layout) {
    return claudeLayoutOf(layout) === 'grouped' ? claudeGrouped(dials, cols) : claudeRows(dials, cols);
  }

  // One dial on one row, for the narrow pinned status line.
  function focusRow(d, cols, withDelta, layout, claude) {
    var x = withDelta ? d : Object.assign({}, d, { delta: undefined });
    if (claude) return clip(claudeDial(x), cols);
    if (layout === 'full') {
      var text = fitCaption(x, Math.max(0, cols - 25));
      return text === '' ? head(x) : head(x).concat([{ text: '  ' }], captionSegs(x, text));
    }
    return render([x], cols, layout)[0];
  }

  // The radial dial and the flat bar: a port of claude-code/agentic-usage/hooks/gauge.ts.
  // styles.css holds the colours and the motion.
  function toneOf(percent) { return percent >= 80 ? 'red' : percent >= 50 ? 'yellow' : 'green'; }
  function toneParts(percent, shape, startMs) {
    var lit = Math.min(10, Math.ceil(percent / 10)), out = '';
    for (var i = 0; i < 10; i++) {
      out += '<' + shape(i) + ' class="rseg"/>';
      if (i < lit) {
        out += '<' + shape(i) + ' class="rseg rseg--' + toneOf(i * 10) + (toneOf(percent) === 'red' && i === lit - 1 ? ' rseg--last' : '') +
          '" style="--d:' + (startMs + i * 55) + 'ms"/>';
      }
    }
    return out;
  }
  function radialAt(degrees, radius) {
    var a = ((180 + degrees) * Math.PI) / 180;
    return (50 + radius * Math.cos(a)).toFixed(2) + ' ' + (50 + radius * Math.sin(a)).toFixed(2);
  }
  function radialSeg(i) {
    var from = i * 18 + 1.8, to = (i + 1) * 18 - 1.8;
    return 'path d="M' + radialAt(from, 47) + 'A47 47 0 0 1 ' + radialAt(to, 47) + 'L' + radialAt(to, 35) + 'A35 35 0 0 0 ' + radialAt(from, 35) + 'Z"';
  }
  function radialSvg(d, order) {
    var pace = d.isFull ? 0 : Math.round((d.pace || 0) / 5) * 5, deg = pace * 1.8;
    return '<svg class="radial" viewBox="0 0 100 54" width="68" height="37" aria-hidden="true" focusable="false">' +
      '<g stroke-width="1.4" stroke-linejoin="round">' + toneParts(d.percent, radialSeg, order * 180) + '</g>' +
      (pace > 0 ? '<path class="radial__tick" d="M' + radialAt(deg, 32) + 'L' + radialAt(deg, 49.5) + '"/>' : '') +
      '<text class="ink--' + toneOf(d.percent) + '" x="50" y="49.5" text-anchor="middle" font-size="' + (d.percent > 99 ? 20 : 24) + '">' +
      d.percent + '<tspan font-size="13" dx="1">%</tspan></text></svg>';
  }
  function flatBarSvg(percent) {
    return '<svg class="flatbar" width="100%" height="14" aria-hidden="true" focusable="false"><rect class="flatbar__box" x=".3%" y=".5" width="99.4%" height="13" rx="3"/>' +
      toneParts(percent, function (i) { return 'rect x="' + (1.8 + i * 9.68).toFixed(2) + '%" y="3" width="9.28%" height="8" rx="1"'; }, 0) + '</svg>';
  }

  // The graphical Claude Code band as markup. Every string comes from this script's example figures.
  function bandHtml(dials, layout) {
    function line(strong, rest, cls) { return '<span><b' + (cls ? ' class="' + cls + '"' : '') + '>' + strong + '</b>' + (rest ? ' <span class="dim">' + rest + '</span>' : '') + '</span>'; }
    function lines(d) {
      var out = '', tokens = isContext(d) && d.detail ? d.detail.split(' / ') : null;
      if (tokens) out += line(tokens[0], '/ ' + tokens[1]);
      if (d.isFull) out += line('Limit reached', '', 'ink--red');
      if (d.resets) out += line(d.resets.replace('resets in ', ''), 'to reset');
      if (d.runsOut) out += line(d.runsOut.replace('runs out in ', ''), 'to limit', 'ink--yellow');
      return out;
    }
    function row(shown) {
      return shown.map(function (d, i) {
        return '<div class="rdial"><div class="rdial__face">' + radialSvg(d, i) + '<b class="rdial__name">' + d.label + '</b></div><div class="rdial__lines">' + lines(d) + '</div></div>';
      }).join('');
    }
    var context = dials.filter(isContext)[0], limits = dials.filter(isLimit);
    if (layout === 'default' || !context || !limits.length) return row(dials);
    return '<div class="rgroup"><div class="rgroup__row">' + row(limits) + '</div><div class="rgroup__context"><b class="rdial__name">' + context.label +
      ' <span class="ink--' + toneOf(context.percent) + '">' + context.percent + '%</span></b><div class="rgroup__bar">' + flatBarSvg(context.percent) + '</div>' + lines(context) + '</div></div>';
  }

  /* ----------------------------------------------------------------- storage */

  var sess = {
    get: function (k) { try { return window.sessionStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { if (v == null) window.sessionStorage.removeItem(k); else window.sessionStorage.setItem(k, v); } catch (e) {} }
  };
  var api = {};
  function echo(text) { if (api.pin && api.pin.echo) api.pin.echo(text); }

  function plural(n, w) { return n + ' ' + w + (n === 1 ? '' : 's'); }
  // '4d 1h' -> '4 days 1 hour'
  function spoken(str) {
    return str.replace(/(\d+)([dhm])/g, function (m, n, u) {
      return plural(parseInt(n, 10), u === 'd' ? 'day' : u === 'h' ? 'hour' : 'minute');
    });
  }
  function spokenCaption(c) {
    return spoken(c).replace(/~/g, 'about ').replace(/ \u00B7 /g, ', ');
  }

  /* ------------------------------------------------------------------- theme */

  var THEME_KEY = 'aum-theme', THEME_BG = { light: '#DDE2E9', dark: '#272F3C' };
  function initTheme() {
    var root = document.documentElement, radios = $$('input[name="theme"]');
    if (!radios.length) return;
    var sys = mq('(prefers-color-scheme: dark)');
    var mLight = $('meta[name="theme-color"][media*="light"]'), mDark = $('meta[name="theme-color"][media*="dark"]');
    function choice() { return root.getAttribute('data-theme') || 'system'; }
    function sync() {
      var t = root.getAttribute('data-theme'), c = choice();
      radios.forEach(function (r) { r.checked = r.value === c; r.parentNode.classList.toggle('is-checked', r.checked); });
      if (mLight && mDark) { mLight.setAttribute('content', t ? THEME_BG[t] : THEME_BG.light); mDark.setAttribute('content', t ? THEME_BG[t] : THEME_BG.dark); }
      radios.forEach(function (r) { if (r.value === 'system') r.parentNode.title = 'Follow system setting (' + (sys.matches ? 'dark' : 'light') + ' now)'; });
    }
    function apply(c) {
      if (!reduceMotion.matches && !root.classList.contains('reduce-motion')) { root.classList.add('theme-anim'); setTimeout(function () { root.classList.remove('theme-anim'); }, 260); }
      if (c === 'light' || c === 'dark') { root.setAttribute('data-theme', c); store.set(THEME_KEY, c); }
      else { root.removeAttribute('data-theme'); store.set(THEME_KEY, null); }
      sync();
    }
    radios.forEach(function (r) {
      r.addEventListener('change', safe(function () { if (r.checked) apply(r.value); }));
      r.addEventListener('focus', function () { r.parentNode.classList.add('is-focus'); });
      r.addEventListener('blur', function () { r.parentNode.classList.remove('is-focus'); });
    });
    onMq(sys, safe(sync));
    window.addEventListener('storage', safe(function (e) {
      if (e.key !== THEME_KEY) return;
      if (e.newValue === 'light' || e.newValue === 'dark') root.setAttribute('data-theme', e.newValue); else root.removeAttribute('data-theme');
      sync();
    }));
    sync();
    api.theme = {
      set: function (c) { apply(c); announce('Theme: ' + c); return c; },
      cycle: function () {
        var next = { system: 'light', light: 'dark', dark: 'system' }[choice()] || 'system';
        apply(next); announce('Theme: ' + next); return next;
      }
    };
  }

  /* -------------------------------------------------------------------- copy */

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
    return new Promise(function (resolve, reject) {
      var ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;';
      document.body.appendChild(ta); ta.select();
      var ok = false; try { ok = document.execCommand('copy'); } catch (e) {}
      document.body.removeChild(ta); if (ok) resolve(); else reject(new Error('copy failed'));
    });
  }
  function selectNode(node) {
    try {
      var range = document.createRange(); range.selectNodeContents(node);
      var sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
    } catch (e) {}
  }
  function initCopy() {
    var timers = new WeakMap();
    function setState(btn, state, label) {
      btn.classList.toggle('is-copied', state === 'ok');
      btn.classList.toggle('is-failed', state === 'fail');
      var l = $('.copy__label', btn); if (l) l.textContent = label;
    }
    function run(btn, reveal) {
      var pre = document.getElementById(btn.getAttribute('data-copy'));
      if (!pre) return Promise.resolve(null);
      var clone = pre.cloneNode(true);
      $$('.prompt', clone).forEach(function (n) { n.parentNode.removeChild(n); });
      var text = clone.textContent.replace(/\n$/, '');
      clearTimeout(timers.get(btn));
      var p;
      try { p = Promise.resolve(copyText(text)); } catch (err) { p = Promise.reject(err); }
      return p.then(function () {
        setState(btn, 'ok', 'Copied');
        announce('Copied to clipboard');
        var flat = text.replace(/\s+/g, ' ').trim();
        echo('copied: ' + (flat.length > 40 ? flat.slice(0, 40) + '\u2026' : flat));
        timers.set(btn, setTimeout(function () { setState(btn, '', 'Copy'); }, 2000));
        return text;
      }, function () {
        var win = btn.closest ? btn.closest('.win') : null, wid = win ? win.id : 'the page';
        setState(btn, 'fail', 'Select and copy');
        if (reveal && api.windows) api.windows.go(wid, { push: true });
        selectNode(pre);
        echo('copy failed: select the text in ' + wid + ' and press Ctrl+C');
        announce('Couldn\u2019t copy. Select the text and press Ctrl+C or Cmd+C.');
        timers.set(btn, setTimeout(function () { setState(btn, '', 'Copy'); }, 4000));
        return null;
      });
    }
    document.addEventListener('click', safe(function (e) {
      var btn = e.target.closest ? e.target.closest('[data-copy]') : null;
      if (btn) run(btn, false);
    }));
    api.copy = {
      byId: function (id, reveal) { var b = $('[data-copy="' + id + '"]'); return b ? run(b, !!reveal) : Promise.resolve(null); },
      button: function (id) { return $('[data-copy="' + id + '"]'); }
    };
  }

  /* ----------------------------------------------------------------- windows */

  var WINS = ['meter', 'claude-code', 'agy', 'copilot', 'panel', 'ref'];
  var ALIAS = { '': 'meter', synopsis: 'meter', meter: 'meter', rules: 'meter', lab: 'meter', install: 'meter', stage: 'meter',
    'antigravity-cli': 'agy', 'antigravity-panel': 'panel', 'copilot-cli': 'copilot',
    files: 'ref', environment: 'ref', tests: 'ref', questions: 'ref', roadmap: 'ref', contributing: 'ref',
    'why-amber': 'ref', 'only-context': 'ref', 'two-bands': 'ref', network: 'ref', 'agy-context': 'ref', 'copilot-vscode': 'ref' };
  var RENAMED = { 'antigravity-cli': 'agy', 'copilot-cli': 'copilot', 'antigravity-panel': 'panel' };
  var TITLES = {
    meter: 'Agentic Usage Meter',
    'claude-code': 'Agentic Usage Meter: Claude Code',
    agy: 'Agentic Usage Meter: Antigravity CLI',
    copilot: 'Agentic Usage Meter: GitHub Copilot CLI',
    panel: 'Agentic Usage Meter: Antigravity IDE panel',
    ref: 'Agentic Usage Meter: reference'
  };
  function winOf(h) {
    if (ALIAS.hasOwnProperty(h)) return ALIAS[h];
    for (var i = WINS.length - 1; i >= 0; i--) if (h === WINS[i] || h.indexOf(WINS[i] + '-') === 0) return WINS[i];
    return null;
  }

  function initWindows() {
    var wins = $$('.win');
    if (!wins.length) return;
    var root = document.documentElement, tabs = $$('[data-win-tab]');
    var byId = {}; wins.forEach(function (w) { byId[w.id] = w; });
    var cur = null, scrollMemory = {};
    try { if ('scrollRestoration' in history) history.scrollRestoration = 'manual'; } catch (e) {}

    function resolve(raw) {
      var h = String(raw || '').replace(/^#/, '');
      try { h = decodeURIComponent(h); } catch (e) {}
      var el = h ? document.getElementById(h) : null;
      var key = winOf(h);
      if (!key && el) { var w = el.closest ? el.closest('.win') : null; key = w && w.id; }
      if (!key || !byId[key]) key = 'meter';
      if (el && (!el.closest || el.closest('.win') !== byId[key] || el === byId[key])) el = null;
      return { win: key, el: el, raw: h };
    }
    function headingOf(key) { return $('#' + key + '-h'); }
    function show(key) {
      wins.forEach(function (w) {
        if (w.id === key) w.removeAttribute('hidden'); else w.setAttribute('hidden', 'until-found');
      });
      root.setAttribute('data-win', key);
      tabs.forEach(function (t) {
        var on = t.getAttribute('data-win-tab') === key, flag = $('.winlist__flag', t);
        if (on) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current');
        if (flag) flag.textContent = on ? '*' : '';
      });
      document.title = TITLES[key] || TITLES.meter;
    }
    function go(target, opts) {
      opts = opts || {};
      var r = resolve(target);
      var prev = cur, changed = r.win !== cur;
      if (prev) scrollMemory[prev] = window.pageYOffset;
      var inPrev = false;
      try { inPrev = !!(prev && document.activeElement && byId[prev].contains(document.activeElement)); } catch (e) {}
      if (changed) { cur = r.win; show(cur); }
      var id = r.el ? r.el.id : r.win, legacy = !!RENAMED[r.raw], want = '#' + id;
      if (typeof history !== 'undefined' && history.pushState) {
        try {
          if (opts.push && location.hash !== want) history.pushState(null, '', want);
          else if (legacy && !opts.push) history.replaceState(null, '', want);
        } catch (e) {}
      }
      if (opts.noScroll) {
        // browser find-in-page scrolls to the match itself
      } else if (r.el) r.el.scrollIntoView({ block: 'start', behavior: 'instant' });
      else if (changed || opts.top) window.scrollTo({ top: scrollMemory[r.win] || 0, behavior: 'instant' });
      if (changed && api.model) api.model.render({ silent: true });
      if (api.pin && api.pin.sync) api.pin.sync();
      if (opts.focus || (changed && inPrev)) {
        var f = r.el || headingOf(r.win);
        if (f) { if (!f.hasAttribute('tabindex')) f.setAttribute('tabindex', '-1'); try { f.focus({ preventScroll: true }); } catch (e) { f.focus(); } }
      }
      if (changed && !opts.initial) { var h2 = headingOf(r.win); announce((h2 ? h2.textContent : r.win) + ' window'); }
      return r.win;
    }
    api.windows = {
      go: go,
      current: function () { return cur; },
      list: WINS,
      index: function () { return WINS.indexOf(cur); },
      step: function (n) { return go(WINS[(WINS.indexOf(cur) + n + WINS.length) % WINS.length], { push: true }); },
      scrollY: function () { return scrollMemory; }
    };

    document.addEventListener('click', safe(function (e) {
      if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      var a = e.target.closest ? e.target.closest('a[href^="#"]') : null;
      if (!a || a.target === '_blank') return;
      var href = a.getAttribute('href');
      if (href === '#') return;
      e.preventDefault();
      if (href === '#main') { var f = headingOf(cur); if (f) f.focus({ preventScroll: true }); return; }
      go(href, { push: true });
    }));
    window.addEventListener('popstate', safe(function () { go(location.hash, { push: false }); }));
    window.addEventListener('hashchange', safe(function () {
      var r = resolve(location.hash);
      if (r.win !== cur) go(location.hash, { push: false });
    }));
    wins.forEach(function (w) {
      w.addEventListener('beforematch', safe(function () { go(w.id, { push: true, noScroll: true }); }));
    });

    go(location.hash, { initial: true });
    root.classList.add('wins-ready');
    window.addEventListener('load', function () { if (!resolve(location.hash).el && window.pageYOffset < 200) window.scrollTo({ top: 0, behavior: 'instant' }); });
  }

  /* ----------------------------------------------------------------- install */

  function initInstall() {
    var box = $('#install');
    if (!box) return;
    var radios = $$('input[name="tool"]', box), panels = $$('.install__panel', box);
    var tool = sess.get('aum-tool');
    if (['claude-code', 'agy', 'copilot', 'panel'].indexOf(tool) < 0) tool = 'claude-code';
    function set(t, user) {
      tool = t;
      radios.forEach(function (r) { r.checked = r.value === t; r.parentNode.classList.toggle('is-checked', r.checked); });
      panels.forEach(function (p) {
        var off = p.getAttribute('data-tool') !== t;
        p.classList.toggle('is-off', off);
        if (off) { p.setAttribute('inert', ''); p.setAttribute('aria-hidden', 'true'); } else { p.removeAttribute('inert'); p.removeAttribute('aria-hidden'); }
      });
      if (user) { sess.set('aum-tool', t); if (api.model) api.model.render({ silent: true }); }
    }
    radios.forEach(function (r) {
      r.addEventListener('change', safe(function () { if (r.checked) set(r.value, true); }));
      r.addEventListener('focus', function () { r.parentNode.classList.add('is-focus'); });
      r.addEventListener('blur', function () { r.parentNode.classList.remove('is-focus'); });
    });
    set(tool, false);
    api.install = { tool: function () { return tool; } };
  }

  /* ------------------------------------------------------------------- model */

  var state = { win: '5h', used: 82, units: 191, turn: 3, layout: 'compact' };
  var CTX = function (detail) { return captioned({ id: 'context', label: 'Context', short: 'Ctx', percent: 14, band: 'green', detail: detail, isFull: false, isWarning: false }); };
  var SECS5 = { '5h': 5 * 3600, week: 7 * 86400 };
  var SURF = {
    'claude-code': { ctx: CTX('140k / 1M'), labels: { '5h': '5-hour', week: 'Weekly' }, shorts: { '5h': '5h', week: 'Week' }, secs: SECS5, delta: false, name: 'Claude Code' },
    agy:     { ctx: CTX('Gemini 4 Argon (Medium)'), labels: { '5h': '5-hour', week: 'Weekly' }, shorts: { '5h': '5h', week: 'Week' }, secs: SECS5, delta: true, name: 'agy' },
    panel:   { ctx: CTX('Gemini 4 Argon (Medium)'), labels: { '5h': '5-hour', week: 'Weekly' }, shorts: { '5h': '5h', week: 'Week' }, secs: SECS5, delta: true, name: 'the panel' },
    copilot: { ctx: CTX('Claude Sonnet 4.5'), labels: { '5h': 'Premium', week: 'Chat' }, shorts: { '5h': 'Prem', week: 'Chat' }, secs: { '5h': 30 * 86400, week: 30 * 86400 }, delta: true, name: 'Copilot CLI' }
  };
  var OTHER_STD = { '5h': { used: 20, frac: 2 / 7 }, week: { used: 30, frac: 0.4 } };
  var OTHER = { 'claude-code': OTHER_STD, agy: OTHER_STD, panel: OTHER_STD,
    copilot: { '5h': { used: 20, frac: 8 / 30 }, week: { used: 30, frac: 0.4 } } };
  var PRESETS = {
    fresh:   { win: '5h',   used: 2,   units: 4,   turn: 0,   name: 'fresh window' },
    onpace:  { win: '5h',   used: 40,  units: 120, turn: 1,   name: 'on pace' },
    heavy:   { win: '5h',   used: 82,  units: 191, turn: 3,   name: 'heavy turn' },
    sprint:  { win: 'week', used: 12,  units: 2,   turn: 4,   name: 'weekly sprint' },
    near:    { win: '5h',   used: 93,  units: 250, turn: 0.5, name: 'near the limit' },
    limit:   { win: '5h',   used: 100, units: 270, turn: 0,   name: 'limit reached' },
    seventy: { win: '5h',   used: 72,  units: 240, turn: 0,   name: 'amber at 70%' },
    ahead45: { win: '5h',   used: 45,  units: 120, turn: 0,   name: 'runs out early' }
  };
  var SIMWIN = { '5h': { total: '5h', unit: 'm' }, week: { total: '7d', unit: 'h' } };

  function clampTurn() { state.turn = Math.max(0, Math.min(state.turn, Math.floor(state.used * 2) / 2)); }
  function otherKey() { return state.win === '5h' ? 'week' : '5h'; }
  function fracNow() { return state.units / WINDOWS[state.win].units; }

  // The three dials a surface draws for the current state: Context, then the 5-hour (or Premium) dial, then Weekly (or Chat).
  function drivenOf(s) {
    var S = SURF[s], W = S.secs[state.win];
    var d = limitDial(S.labels[state.win], W, state.used, Math.round(fracNow() * W), state.turn, S.shorts[state.win], s === 'claude-code');
    if (!S.delta) d.delta = undefined;
    return d;
  }
  function dialsFor(s) {
    var S = SURF[s], ok = otherKey(), o = OTHER[s][state.win], W = S.secs[ok];
    var other = limitDial(S.labels[ok], W, o.used, Math.round(o.frac * W), undefined, S.shorts[ok], s === 'claude-code');
    var drv = drivenOf(s);
    return state.win === '5h' ? [S.ctx, drv, other] : [S.ctx, other, drv];
  }
  function simSpec(s) {
    return s === 'copilot' ? { total: '30d', unit: 'd' } : SIMWIN[state.win];
  }

  // The toast texts of the plugin's readingAlerts and checkTurn.
  function toastsFor(d) {
    var out = [], used = Math.round(state.used), pace = Math.round(d.clock);
    var resets = ' Resets in ' + duration(d.remaining) + '.';
    if (state.win === '5h' && state.turn >= 3) out.push('That turn used ' + Math.round(state.turn) + '% of the 5-hour limit.');
    if (state.used >= 80) out.push(d.label + ' limit ' + used + '% used.' + resets);
    if (state.used - d.clock >= 20) {
      out.push(d.label + ' limit ' + used + '% used, ' + pace + '% of the window gone.' +
        (d.runsOutIn !== undefined ? ' Runs out in ~' + duration(d.runsOutIn) + ' at this pace.' : ''));
    }
    return out;
  }

  // Screen-reader text. The model name and token count show in the full layout only.
  function srFor(name, dials, withDelta, extra, layout) {
    var ctx = dials[0];
    var parts = [name + ', example figures.', 'Context ' + ctx.percent + '%' + (layout === 'full' ? ', ' + ctx.caption : '') + '.'];
    dials.slice(1).forEach(function (x) {
      var s = x.label + ' limit ' + x.percent + '% used, ' + spokenCaption(x.caption);
      if (withDelta && isNumber(x.delta) && x.delta >= MIN_DELTA) s += ', up ' + fmt(Math.round(x.delta * 10) / 10) + ' points last turn';
      parts.push(s + '.');
    });
    if (extra) parts.push(extra);
    return parts.join(' ');
  }

  var views = [], hooks = [], ro = null, roRaf = 0;
  function viewActive(v) {
    if (v.when && !v.when()) return false;
    if (!v.winKey) return true;
    return !api.windows || api.windows.current() === v.winKey;
  }
  function landed(el) {
    $$('.delta', el).forEach(function (n) {
      n.classList.remove('just-landed'); void n.offsetWidth; n.classList.add('just-landed');
      n.addEventListener('animationend', function () { n.classList.remove('just-landed'); }, { once: true });
    });
  }
  function surfaceOf(v) { return v.dyn ? api.pin.surface().s : v.surface; }

  function paintText(v, D, opts) {
    var screen = $('.screen', v.el), s = surfaceOf(v), dials = D(s);
    var cols = measureCols(screen);
    v.cols = cols;
    var rows = s === 'claude-code' ? terminalRows(dials, cols, state.layout) : render(dials, cols, state.layout);
    paintRows(screen, rows);
    v.el.classList.add('is-live');
    if (v.readout) v.readout.textContent = cols + ' columns, ' + (s === 'claude-code' ? claudeLayoutOf(state.layout) : state.layout) + ' layout: ' + plural(rows.length, 'row');
    if (v.sr) v.sr.textContent = srFor(SURF[s].name === 'agy' || s === 'panel' ? 'agy status line' : s === 'copilot' ? 'GitHub Copilot CLI status line' : 'Claude Code in a terminal', dials, SURF[s].delta, undefined, s === 'claude-code' ? 'compact' : state.layout);
    if (opts.landed) landed(screen);
  }
  function paintBand(v, D, opts) {
    var dials = D('claude-code'), band = $('.band', v.el), layout = claudeLayoutOf(state.layout);
    // The segments light up when the layout changes, not at every step of a slider.
    band.classList.toggle('is-playing', v.bandLayout !== layout);
    v.bandLayout = layout;
    band.setAttribute('data-layout', layout);
    band.innerHTML = bandHtml(dials, layout);
    var drv = dials[state.win === '5h' ? 1 : 2], list = $('.toasts__list', v.el), now = toastsFor(drv);
    if (list) {
      var prev = $$('li', list).map(function (li) { return li.textContent; });
      while (list.firstChild) list.removeChild(list.firstChild);
      if (!now.length) { var none = document.createElement('li'); none.className = 'toast toast--none'; none.textContent = 'none for this reading'; list.appendChild(none); }
      now.forEach(function (t) {
        var li = document.createElement('li'); li.className = 'toast'; li.textContent = t;
        if (opts.landed && prev.indexOf(t) < 0) li.classList.add('is-new');
        list.appendChild(li);
      });
    }
    if (v.sr) v.sr.textContent = srFor('Claude Code band', dials, false, now.length ? 'Toasts: ' + now.join(' ') : 'No toasts for this reading.', 'full');
  }
  function paintPanel(v, D, opts) {
    var dials = D('panel'), cards = $$('.pcard', v.el);
    dials.forEach(function (d, i) {
      var c = cards[i]; if (!c) return;
      drawGauge($('svg.gauge', c), d);
      $('.pcard__label', c).textContent = d.label;
      var cap = $('.pcard__cap', c), tag = deltaTag(d);
      while (cap.firstChild) cap.removeChild(cap.firstChild);
      cap.className = 'pcard__cap' + (d.isWarning ? ' is-' + d.band : '');
      cap.appendChild(document.createTextNode(d.caption || ''));
      if (tag) { cap.appendChild(document.createTextNode(' ')); var sp = document.createElement('span'); sp.className = 'delta'; sp.textContent = tag; cap.appendChild(sp); }
    });
    var warn = dials.filter(function (d) { return d.isWarning || d.band === 'red'; });
    var alertEl = $('.palert', v.el);
    if (alertEl) {
      alertEl.textContent = warn.map(function (d) { var c = captionWithDelta(d); return d.label + ' at ' + d.percent + '%' + (c ? ' \u2014 ' + c : ''); }).join('; ');
      var worst = warn.some(function (d) { return d.band === 'red'; }) ? 'red' : 'amber';
      alertEl.setAttribute('data-band', worst);
      alertEl.classList.toggle('is-empty', !warn.length);
    }
    if (v.sr) v.sr.textContent = srFor('Antigravity side pane', dials, true, undefined, 'full');
    if (opts.landed) landed(v.el);
  }
  function paintView(v, D, opts) {
    if (v.kind === 'band') paintBand(v, D, opts);
    else if (v.kind === 'panel') paintPanel(v, D, opts);
    else if (v.kind === 'focus') {
      var s = surfaceOf(v), dials = D(s), drv = dials[state.win === '5h' ? 1 : 2];
      var cols = measureCols(v.el); v.cols = cols;
      paintRows(v.el, [focusRow(drv, cols, SURF[s].delta, state.layout, s === 'claude-code')]);
      if (opts.landed) landed(v.el);
    } else paintText(v, D, opts);
  }
  function renderAll(opts) {
    opts = opts || {};
    var cache = {};
    function D(s) { return cache[s] || (cache[s] = dialsFor(s)); }
    clampTurn();
    views.forEach(function (v) {
      try {
        if (!viewActive(v)) { v.dirty = true; return; }
        paintView(v, D, opts); v.dirty = false;
      } catch (err) { console.error('[usage-meter] view ' + v.kind + '/' + v.surface + ' failed', err); }
    });
    hooks.forEach(function (h) { try { h(D, opts); } catch (err) { console.error('[usage-meter] render hook failed', err); } });
  }
  function repaintCols() {
    roRaf = 0;
    var cache = {};
    function D(s) { return cache[s] || (cache[s] = dialsFor(s)); }
    views.forEach(function (v) {
      if (v.kind === 'band' || v.kind === 'panel' || !viewActive(v)) return;
      try {
        var target = v.kind === 'focus' ? v.el : $('.screen', v.el);
        if (measureCols(target) !== v.cols) { paintView(v, D, {}); if (v.after) v.after(D); }
      } catch (err) { console.error('[usage-meter] resize failed', err); }
    });
  }
  function addView(v) {
    views.push(v);
    if (v.kind !== 'band' && v.kind !== 'panel') {
      var target = v.kind === 'focus' ? v.el : $('.screen', v.el);
      if (ro) ro.observe(target);
    }
  }

  function initModel() {
    if (typeof ResizeObserver !== 'undefined') ro = new ResizeObserver(function () { if (!roRaf) roRaf = requestAnimationFrame(safe(repaintCols)); });
    else window.addEventListener('resize', function () { if (!roRaf) roRaf = requestAnimationFrame(safe(repaintCols)); });
    api.model = {
      render: renderAll,
      state: state,
      hooks: hooks,
      addView: addView,
      D: function (s) { return dialsFor(s); },
      driven: drivenOf
    };
  }

  function initSurfaces() {
    $$('[data-surface]').forEach(function (el) {
      var win = el.closest ? el.closest('.win') : null;
      var kind = el.getAttribute('data-kind');
      addView({ el: el, kind: kind, surface: el.getAttribute('data-surface'), winKey: win ? win.id : null,
                readout: $('.readout', el), sr: $('.surf-sr', el) });
    });
    var animate = !reduceMotion.matches && !document.documentElement.classList.contains('reduce-motion');
    api.animate = animate;
    if (animate) { state.used = 79; state.turn = 0; }
    renderAll({ silent: true });
  }

  /* ------------------------------------------------------------------ layout */

  // Every layout switcher on the page sets the same value.
  function initLayout() {
    var radios = $$('input[data-layout-switch]');
    function sync() {
      radios.forEach(function (r) { r.checked = r.value === (r.name === 'layout-claude-code' ? claudeLayoutOf(state.layout) : state.layout); r.parentNode.classList.toggle('is-checked', r.checked); });
    }
    state.layout = layoutOf(sess.get('aum-layout'));
    radios.forEach(function (r) {
      r.addEventListener('change', safe(function () {
        if (!r.checked) return;
        state.layout = layoutOf(r.value);
        sess.set('aum-layout', state.layout);
        sync();
        api.model.render({ silent: true });
        announce('Layout: ' + r.value);
      }));
      r.addEventListener('focus', function () { r.parentNode.classList.add('is-focus'); });
      r.addEventListener('blur', function () { r.parentNode.classList.remove('is-focus'); });
    });
    sync();
  }

  /* --------------------------------------------------------------------- lab */

  function initLab() {
    var form = $('#sim');
    if (!form) return;
    var usedIn = $('#sim-used'), elIn = $('#sim-elapsed'), turnIn = $('#sim-turn');
    var usedOut = $('#sim-used-out'), elOut = $('#sim-elapsed-out'), turnOut = $('#sim-turn-out');
    var trace = $('#sim-trace'), traceH = $('#sim-trace-h'), traceNote = $('#sim-trace-note');
    var presetBtns = $$('.presets [data-preset]'), winRadios = $$('input[name="win"]', form);
    var announceTimer2, touched = false;

    function setRange(input, value, min, max) {
      input.value = String(value);
      input.style.setProperty('--p', ((value - min) / (max - min) * 100) + '%');
    }
    function matchPreset() {
      var hit = null;
      ['fresh', 'onpace', 'heavy', 'sprint', 'near', 'limit'].forEach(function (k) {
        var p = PRESETS[k];
        if (p.win === state.win && p.used === state.used && p.units === state.units && p.turn === state.turn) hit = k;
      });
      presetBtns.forEach(function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-preset') === hit ? 'true' : 'false'); });
    }

    function paint(D, opts) {
      var s = api.pin ? api.pin.surface().s : 'claude-code';
      var ts = s === 'copilot' ? 'copilot' : 'agy';
      var w = WINDOWS[state.win], d = drivenOf(ts);
      var elapsedSec = state.units * w.unitSec;
      elIn.max = String(w.max);
      setRange(usedIn, state.used, 0, 100);
      setRange(elIn, state.units, 0, w.max);
      setRange(turnIn, state.turn, 0, 10);
      var sd = drivenOf('agy');
      usedIn.style.setProperty('--track', 'var(--' + sd.band + '-fill)');
      usedOut.textContent = fmt(state.used) + '%';
      elOut.textContent = (state.units === 0 ? dur0(0, SIMWIN[state.win].unit) : duration(elapsedSec)) + ' of ' + w.total;
      turnOut.textContent = state.turn >= MIN_DELTA ? formatDelta(state.turn) : 'none';
      usedIn.setAttribute('aria-valuetext', fmt(state.used) + ' percent used');
      elIn.setAttribute('aria-valuetext', (state.units === 0 ? (state.win === 'week' ? '0 hours' : '0 minutes') : spoken(duration(elapsedSec))) + ' into a ' + w.spoken);
      turnIn.setAttribute('aria-valuetext', state.turn >= MIN_DELTA ? fmt(state.turn) + ' points last turn' : 'none, under the 0.5 point threshold');
      winRadios.forEach(function (r) { r.checked = r.value === state.win; r.parentNode.classList.toggle('is-checked', r.checked); });
      matchPreset();

      var spec = simSpec(ts);
      if (traceH) traceH.textContent = ts === 'copilot'
        ? 'arithmetic, ' + SURF.copilot.labels[state.win] + ', 30-day window'
        : 'arithmetic, ' + (state.win === '5h' ? '5-hour' : 'weekly') + ' window';
      if (traceNote) traceNote.hidden = false;
      while (trace.firstChild) trace.removeChild(trace.firstChild);
      traceLines(spec, state.used, state.turn, d).forEach(function (segs) {
        var ln = document.createElement('span'); ln.className = 'tl';
        segs.forEach(function (sg) {
          if (sg.cls) { var sp = document.createElement('span'); sp.className = sg.cls; sp.textContent = sg.text; ln.appendChild(sp); }
          else ln.appendChild(document.createTextNode(sg.text));
        });
        trace.appendChild(ln);
      });

      if (!opts.silent) {
        clearTimeout(announceTimer2);
        announceTimer2 = setTimeout(function () {
          var sdd = drivenOf('agy'), b = sdd.band.charAt(0).toUpperCase() + sdd.band.slice(1);
          var msg = b + '. ' + fmt(state.used) + '% used, ' + spokenCaption(sdd.caption);
          if (state.turn >= MIN_DELTA) msg += ', up ' + fmt(state.turn) + ' points last turn';
          announce(msg + '.');
        }, 500);
      }
    }
    hooks.push(paint);

    function update(opts) { api.model.render(opts || {}); }
    function manual() { touched = true; }
    usedIn.addEventListener('input', safe(function () { manual(); state.used = parseFloat(usedIn.value); update(); }));
    elIn.addEventListener('input', safe(function () { manual(); state.units = parseInt(elIn.value, 10); update(); }));
    turnIn.addEventListener('input', safe(function () { manual(); state.turn = parseFloat(turnIn.value); update(); }));
    winRadios.forEach(function (r) {
      r.addEventListener('change', safe(function () {
        if (!r.checked || r.value === state.win) return;
        manual();
        var oldU = WINDOWS[state.win].units, newU = WINDOWS[r.value].units;
        state.win = r.value;
        state.units = Math.max(0, Math.min(WINDOWS[r.value].max, Math.round(state.units / oldU * newU)));
        update();
      }));
      r.addEventListener('focus', function () { r.parentNode.classList.add('is-focus'); });
      r.addEventListener('blur', function () { r.parentNode.classList.remove('is-focus'); });
    });

    function load(key, quiet) {
      var p = PRESETS[key]; if (!p) return;
      manual();
      state.win = p.win; state.used = p.used; state.units = p.units; state.turn = p.turn;
      update();
      if (!quiet) echo('lab: ' + p.name);
    }
    function turn() {
      manual();
      var t = state.turn >= MIN_DELTA ? state.turn : 1, w = WINDOWS[state.win];
      state.used = Math.min(100, state.used + t);
      state.units = Math.min(w.max, state.units + (state.win === '5h' ? 9 : 1));
      state.turn = t;
      update({ landed: true });
      echo('turn: ' + formatDelta(t));
    }
    presetBtns.forEach(function (b) { b.addEventListener('click', safe(function () { load(b.getAttribute('data-preset')); })); });
    var runBtn = $('#sim-run'), resetBtn = $('#sim-reset');
    if (runBtn) runBtn.addEventListener('click', safe(turn));
    if (resetBtn) resetBtn.addEventListener('click', safe(function () { load('heavy'); }));

    api.lab = { load: load, turn: turn, touched: function () { return touched; }, PRESETS: PRESETS };

    // The one orchestrated moment: a turn lands on every surface in the same frame.
    if (api.animate) {
      setTimeout(safe(function () {
        if (touched) return;
        state.used = 82; state.turn = 3;
        api.model.render({ landed: true, silent: true });
      }), 1200);
    }
  }

  function initRules() {
    $$('[data-load]').forEach(function (b) {
      b.addEventListener('click', safe(function () { if (api.lab) api.lab.load(b.getAttribute('data-load')); }));
    });
  }

  /* --------------------------------------------------------------------- pin */

  function initPin() {
    var pin = $('#pin');
    if (!pin) return;
    var root = document.documentElement;
    var screen = $('#pin-screen'), asEl = $('#pin-as'), asX = $('#pin-as-x'), msg = $('#pin-msg'), sr = $('#pin-sr');
    var focusEl = $('#pin-focus'), openBtn = $('.pin__open', pin), keysBtn = $('.pin__keys', pin);
    var sheet = $('#sheet'), scrim = $('#sheet-scrim'), sheetScreen = $('#sheet-screen'), sheetAs = $('#sheet-as');
    var mobile = mq('(max-width: 767px)'), msgTimer = null, sheetOpen = false, lastOpener = null;

    function surface() {
      var key = api.windows ? api.windows.current() : 'meter', s;
      if (key === 'claude-code' || key === 'agy' || key === 'copilot') s = key;
      else if (key === 'panel') s = 'panel';
      else s = api.install ? api.install.tool() : 'claude-code';
      var asName = s === 'panel' ? 'agy' : s;
      return { s: s === 'panel' ? 'agy' : s, as: asName, panel: s === 'panel' };
    }
    function echoMsg(text) {
      if (!msg) return;
      msg.textContent = text; msg.classList.add('is-echo');
      clearTimeout(msgTimer);
      msgTimer = setTimeout(function () { msg.textContent = 'example'; msg.classList.remove('is-echo'); }, 2500);
    }
    function after() {
      var cur = surface();
      if (asEl) asEl.textContent = cur.as;
      if (asX) asX.hidden = !cur.panel;
      if (sheetAs) sheetAs.textContent = cur.as + (cur.panel ? ' (the panel reads the same state)' : '');
      if (!mobile.matches && screen) {
        var rows = $$('.row', screen).length || 2;
        var h = Math.max(56, rows * 20 + 16);
        root.style.setProperty('--pin-h', h + 'px');
      } else root.style.removeProperty('--pin-h');
      var D = api.model.D, dials = D(cur.s), S = SURF[cur.s];
      if (sr) sr.textContent = srFor('Status line', dials, S.delta, undefined, state.layout).replace('Status line, example figures.', 'Status line, example figures, as ' + cur.as + ' draws it.');
    }
    var deskView = { el: $('.pin__desk', pin), kind: 'text', surface: 'agy', dyn: true, winKey: null, when: function () { return !mobile.matches; }, after: after };
    var focusView = { el: focusEl, kind: 'focus', surface: 'agy', dyn: true, winKey: null, when: function () { return mobile.matches; }, after: after };
    var sheetView = { el: $('.sheet__body', sheet), kind: 'text', surface: 'agy', dyn: true, winKey: null, when: function () { return sheetOpen; }, after: after };
    // the text views paint into '.screen' inside their el
    if (deskView.el) api.model.addView(deskView);
    if (focusEl) api.model.addView(focusView);
    if (sheet) api.model.addView(sheetView);
    api.model.hooks.push(after);
    onMq(mobile, safe(function () { if (sheetOpen && !mobile.matches) closeSheet(false); api.model.render({ silent: true }); }));

    /* sheet */
    function focusables() { return $$('button, [href], input, [tabindex]:not([tabindex="-1"])', sheet).filter(function (n) { return !n.disabled && n.offsetParent !== null; }); }
    function openSheet() {
      if (!sheet || sheetOpen) return;
      lastOpener = openBtn; sheetOpen = true;
      sheet.hidden = false; scrim.hidden = false;
      void sheet.offsetHeight;
      sheet.classList.add('is-open'); scrim.classList.add('is-open');
      openBtn.setAttribute('aria-expanded', 'true');
      document.documentElement.classList.add('sheet-open');
      api.model.render({ silent: true });
      var t = $('#sheet-title'); if (t) { t.setAttribute('tabindex', '-1'); t.focus({ preventScroll: true }); }
    }
    function closeSheet(restore) {
      if (!sheetOpen) return;
      sheetOpen = false;
      sheet.classList.remove('is-open'); scrim.classList.remove('is-open');
      openBtn.setAttribute('aria-expanded', 'false');
      document.documentElement.classList.remove('sheet-open');
      var done = function () { if (!sheetOpen) { sheet.hidden = true; scrim.hidden = true; } };
      if (reduceMotion.matches || root.classList.contains('reduce-motion')) done(); else setTimeout(done, 200);
      if (restore !== false && openBtn) openBtn.focus();
    }
    if (openBtn) openBtn.addEventListener('click', safe(function () { if (sheetOpen) closeSheet(); else openSheet(); }));
    if (sheet) {
      sheet.addEventListener('keydown', safe(function (e) {
        if (e.key === 'Escape') { e.preventDefault(); closeSheet(); return; }
        if (e.key === 'Tab') {
          var f = focusables(); if (!f.length) return;
          var first = f[0], last = f[f.length - 1];
          if (e.shiftKey && (document.activeElement === first || document.activeElement === $('#sheet-title'))) { e.preventDefault(); last.focus(); }
          else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
        }
      }));
      var cl = $('.sheet__close', sheet); if (cl) cl.addEventListener('click', safe(function () { closeSheet(); }));
      var run = $('#sheet-run', sheet); if (run) run.addEventListener('click', safe(function () { if (api.lab) api.lab.turn(); }));
      var lab = $('#sheet-lab', sheet); if (lab) lab.addEventListener('click', safe(function () { closeSheet(false); if (api.windows) api.windows.go('#lab', { push: true, focus: true }); }));
    }
    if (scrim) scrim.addEventListener('click', safe(function () { closeSheet(); }));
    if (keysBtn) keysBtn.addEventListener('click', safe(function () { if (api.keys) api.keys.open(keysBtn); }));

    api.pin = {
      echo: echoMsg,
      surface: surface,
      sync: function () { after(); },
      sheetOpen: function () { return sheetOpen; },
      closeSheet: closeSheet
    };
  }

  /* ----------------------------------------------------------------- dialogs */

  function openDialog(dlg, opener) {
    if (!dlg) return;
    dlg._opener = opener || document.activeElement;
    if (typeof dlg.showModal === 'function') { try { dlg.showModal(); return; } catch (e) {} }
    dlg.setAttribute('open', '');
    dlg.classList.add('is-fallback');
  }
  function closeDialog(dlg) {
    if (!dlg) return;
    if (typeof dlg.close === 'function' && dlg.open) { try { dlg.close(); } catch (e) { dlg.removeAttribute('open'); } }
    else dlg.removeAttribute('open');
    dlg.classList.remove('is-fallback');
    var o = dlg._opener; if (o && o.focus && document.contains(o)) { try { o.focus(); } catch (e) {} }
  }
  function dialogOpen() { return !!document.querySelector('dialog[open]'); }
  function wireDialog(dlg) {
    dlg.addEventListener('keydown', safe(function (e) { if (e.key === 'Escape') { e.preventDefault(); closeDialog(dlg); } }));
    dlg.addEventListener('cancel', safe(function (e) { e.preventDefault(); closeDialog(dlg); }));
    dlg.addEventListener('click', safe(function (e) { if (e.target === dlg) closeDialog(dlg); }));
    $$('[data-close]', dlg).forEach(function (b) { b.addEventListener('click', safe(function () { closeDialog(dlg); })); });
  }

  /* ----------------------------------------------------------------- palette */

  function initPalette() {
    var dlg = $('#palette'), input = $('#palette-input'), list = $('#palette-list'), empty = $('#palette-empty');
    if (!dlg || !input || !list) return;
    wireDialog(dlg);
    var closeBtn = $('.palette__close', dlg);
    var mod = api.mac ? '\u2318K' : 'Ctrl K';
    var GH = 'https://github.com/arbitrarybytes/agentic-usage';
    var items = [];
    function add(kind, label, kw, act, arg, hint) { items.push({ kind: kind, label: label, kw: kw || '', act: act, arg: arg, hint: hint || '' }); }
    add('window', 'meter: overview, pace lab, rules', 'home start', 'go', 'meter', '0');
    add('window', 'claude-code: Claude Code band', 'plugin vscode anthropic', 'go', 'claude-code', '1');
    add('window', 'agy: Antigravity CLI status line', 'gemini antigravity terminal', 'go', 'agy', '2');
    add('window', 'copilot: GitHub Copilot CLI status line', 'github terminal', 'go', 'copilot', '3');
    add('window', 'panel: Antigravity IDE side pane', 'mcp aux_pane antigravity', 'go', 'panel', '4');
    add('window', 'ref: files, environment, tests, questions', 'reference faq', 'go', 'ref', '5');
    [['Claude Code: install', 'setup', 'claude-code-install'], ['Claude Code: run from a clone', 'settings CLAUDE_CODE_PLUGIN_DIRS', 'claude-code-clone'],
     ['Claude Code: update or remove', 'uninstall', 'claude-code-update'], ['Claude Code: develop', 'test validate', 'claude-code-develop'],
     ['agy: install', 'setup statusLine settings.json', 'agy-install'], ['agy: keep agy\u2019s own status bar', 'stack_with_default', 'agy-stack'],
     ['agy: per-turn deltas', 'delta state', 'agy-deltas'], ['Copilot CLI: install', 'setup config.json experimental', 'copilot-install'],
     ['Copilot CLI: Windows', 'cmd powershell', 'copilot-windows'], ['Copilot CLI: where the limits come from', 'quota cache gh api', 'copilot-quota'],
     ['panel: MCP config', 'setup mcpServers', 'panel-install'], ['panel: where the figures come from', 'agy usage json state', 'panel-data'],
     ['panel: limitations', '', 'panel-limits'], ['pace lab', 'simulator', 'lab'], ['rules: colours, pace, run-out, deltas', 'band green amber red', 'rules'],
     ['files', 'paths', 'files'], ['environment variables', 'env NO_COLOR', 'environment'], ['tests', 'node --test', 'tests'],
     ['questions', 'faq', 'questions'], ['roadmap', 'planned devin vscode', 'roadmap']
    ].forEach(function (s) { add('section', s[0], s[1], 'go', s[2]); });
    [['Copy the Claude Code install command', 'claude plugin install', 'claude-code-cmd', 'y on window 1'],
     ['Copy the agy statusLine settings', 'json', 'agy-json', 'y on window 2'],
     ['Copy the Copilot CLI statusLine settings', 'json config', 'copilot-json', 'y on window 3'],
     ['Copy the panel\u2019s MCP config', 'json mcpServers', 'panel-json', 'y on window 4'],
     ['Copy the git clone command', 'clone', 'agy-clone', ''],
     ['Copy the test command', 'node --test', 'tests-cmd', 'y on window 5']
    ].forEach(function (s) { add('copy', s[0], s[1], 'copy', s[2], s[3]); });
    add('theme', 'Theme: system', 'auto', 'theme', 'system', 't cycles');
    add('theme', 'Theme: light', '', 'theme', 'light');
    add('theme', 'Theme: dark', '', 'theme', 'dark');
    if (api.lab) {
      add('lab', 'Lab: run a turn', 'delta', 'lab', 'turn', 'r');
      ['fresh', 'onpace', 'heavy', 'sprint', 'near', 'limit'].forEach(function (k) { add('lab', 'Lab: ' + PRESETS[k].name, '', 'lab', k); });
      add('lab', 'Lab: reset', '', 'lab', 'reset');
    }
    add('link', 'Open the repository on GitHub', 'source', 'open', GH);
    add('link', 'Report an issue', 'bug', 'open', GH + '/issues');

    var shown = [], active = 0;
    function score(it, q) {
      var l = it.label.toLowerCase(), hay = (it.kind + ' ' + it.label + ' ' + it.kw).toLowerCase();
      if (l.indexOf(q) === 0) return 3;
      var words = hay.split(/[^a-z0-9_]+/);
      for (var i = 0; i < words.length; i++) if (words[i] && words[i].indexOf(q) === 0) return 2;
      var j = 0; for (var k = 0; k < hay.length && j < q.length; k++) if (hay.charAt(k) === q.charAt(j)) j++;
      return j === q.length ? 1 : 0;
    }
    function filter() {
      var q = input.value.trim().toLowerCase();
      if (!q) shown = items.slice(0, 40);
      else shown = items.map(function (it, i) { return { it: it, s: score(it, q), i: i }; })
        .filter(function (x) { return x.s > 0; })
        .sort(function (a, b) { return b.s - a.s || a.i - b.i; }).slice(0, 40).map(function (x) { return x.it; });
      active = 0; draw();
      if (empty) { empty.hidden = shown.length > 0; empty.textContent = shown.length ? '' : 'No match for \u201C' + input.value.trim() + '\u201D. Try a tool name, \u201Cinstall\u201D, \u201Ccopy\u201D or \u201Ctheme\u201D.'; }
    }
    function draw() {
      while (list.firstChild) list.removeChild(list.firstChild);
      shown.forEach(function (it, i) {
        var li = document.createElement('li');
        li.id = 'pal-' + i; li.setAttribute('role', 'option'); li.setAttribute('aria-selected', i === active ? 'true' : 'false');
        li.className = 'pal__opt'; li.setAttribute('data-i', String(i));
        var k = document.createElement('span'); k.className = 'pal__kind'; k.textContent = it.kind;
        var l = document.createElement('span'); l.className = 'pal__label'; l.textContent = it.label;
        li.appendChild(k); li.appendChild(l);
        if (it.hint) { var h = document.createElement('kbd'); h.className = 'hint'; h.textContent = it.hint; li.appendChild(h); }
        list.appendChild(li);
      });
      mark();
    }
    function mark() {
      var opts = $$('.pal__opt', list);
      opts.forEach(function (o, i) { o.setAttribute('aria-selected', i === active ? 'true' : 'false'); });
      input.setAttribute('aria-activedescendant', opts[active] ? opts[active].id : '');
      if (opts[active] && opts[active].scrollIntoView) opts[active].scrollIntoView({ block: 'nearest' });
    }
    function run(it) {
      if (!it) return;
      var opener = dlg._opener;
      closeDialog(dlg);
      if (it.act === 'go') api.windows && api.windows.go('#' + it.arg, { push: true, focus: true });
      else if (it.act === 'copy') api.copy && api.copy.byId(it.arg, true);
      else if (it.act === 'theme') { if (api.theme) { api.theme.set(it.arg); echo('theme: ' + it.arg); } }
      else if (it.act === 'lab') {
        if (!api.lab) return;
        if (it.arg === 'turn') api.lab.turn(); else if (it.arg === 'reset') api.lab.load('heavy'); else api.lab.load(it.arg);
      } else if (it.act === 'open') window.location.href = it.arg;
      if (it.act !== 'go' && opener && opener.focus && document.contains(opener)) { try { opener.focus(); } catch (e) {} }
    }
    input.addEventListener('input', safe(filter));
    input.addEventListener('keydown', safe(function (e) {
      var n = shown.length;
      if (e.key === 'ArrowDown') { e.preventDefault(); if (n) { active = (active + 1) % n; mark(); } }
      else if (e.key === 'ArrowUp') { e.preventDefault(); if (n) { active = (active - 1 + n) % n; mark(); } }
      else if (e.key === 'Home') { e.preventDefault(); active = 0; mark(); }
      else if (e.key === 'End') { e.preventDefault(); if (n) { active = n - 1; mark(); } }
      else if (e.key === 'Enter') { e.preventDefault(); run(shown[active]); }
    }));
    dlg.addEventListener('keydown', safe(function (e) {
      if (e.key !== 'Tab' || !closeBtn) return;
      e.preventDefault();
      if (document.activeElement === input) closeBtn.focus(); else input.focus();
    }));
    list.addEventListener('click', safe(function (e) { var li = e.target.closest ? e.target.closest('.pal__opt') : null; if (li) run(shown[+li.getAttribute('data-i')]); }));
    list.addEventListener('mousemove', safe(function (e) {
      var li = e.target.closest ? e.target.closest('.pal__opt') : null;
      if (li && +li.getAttribute('data-i') !== active) { active = +li.getAttribute('data-i'); mark(); }
    }));
    $$('.palbtn').forEach(function (b) { b.addEventListener('click', safe(function () { open(b); })); });
    function open(opener) {
      input.value = '';
      openDialog(dlg, opener || document.activeElement);
      filter();
      input.focus();
    }
    api.palette = { open: open, mod: mod };
  }

  /* -------------------------------------------------------------------- keys */

  function copyIdFor(key) {
    if (key === 'meter') { var t = api.install ? api.install.tool() : 'claude-code'; return 'hero-cmd-' + t; }
    return { 'claude-code': 'claude-code-cmd', agy: 'agy-json', copilot: 'copilot-json', panel: 'panel-json', ref: 'tests-cmd' }[key];
  }
  function initKeys() {
    var dlg = $('#keys');
    if (dlg) wireDialog(dlg);
    api.keys = { open: function (opener) { if (dlg) openDialog(dlg, opener || document.activeElement); } };
    document.addEventListener('keydown', safe(function (e) {
      if (e.defaultPrevented || e.isComposing) return;
      var chord = (e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'k' || e.key === 'K');
      if (chord) {
        if (api.palette) { e.preventDefault(); if (!($('#palette') || {}).open) api.palette.open(document.activeElement); }
        return;
      }
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      var t = e.target, tag = t && t.tagName ? t.tagName.toLowerCase() : '';
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || (t && t.isContentEditable)) {
        // sliders and radios are inputs too: digits there are values, not windows
        return;
      }
      if (t && t.closest && t.closest('dialog[open]')) return;
      if (dialogOpen()) return;
      if (api.pin && api.pin.sheetOpen()) return;
      var k = e.key, w = api.windows;
      if (/^[0-5]$/.test(k) && w) { e.preventDefault(); w.go(w.list[+k], { push: true }); }
      else if (k === '[' && w) { e.preventDefault(); w.step(-1); }
      else if (k === ']' && w) { e.preventDefault(); w.step(1); }
      else if ((k === ':' || k === '/') && api.palette) { e.preventDefault(); api.palette.open(document.activeElement); }
      else if (k === 'y' && api.copy && w) {
        var id = copyIdFor(w.current()), btn = id && api.copy.button(id);
        if (btn) { e.preventDefault(); btn.click(); }
      }
      else if (k === 'r' && api.lab) { e.preventDefault(); api.lab.turn(); }
      else if (k === 't' && api.theme) { e.preventDefault(); var n = api.theme.cycle(); echo('theme: ' + n); }
      else if (k === '?') { e.preventDefault(); api.keys.open(document.activeElement); }
    }));
  }

  function initPlatform() {
    var apple = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '');
    api.mac = apple;
    if (apple) $$('[data-mod]').forEach(function (n) { n.textContent = '\u2318K'; });
  }

  /* -------------------------------------------------------------------- boot */

  var modules = [
    ['platform', initPlatform],
    ['theme', initTheme],
    ['copy', initCopy],
    ['windows', initWindows],
    ['install', initInstall],
    ['model', initModel],
    ['layout', initLayout],
    ['surfaces', initSurfaces],
    ['lab', initLab],
    ['rules', initRules],
    ['pin', initPin],
    ['palette', initPalette],
    ['keys', initKeys]
  ];
  function boot() {
    for (var i = 0; i < modules.length; i++) {
      try { modules[i][1](); } catch (err) { console.error('[usage-meter] ' + modules[i][0] + ' failed to start:', err); }
    }
    try { if (api.model) api.model.render({ silent: true }); } catch (err) { console.error('[usage-meter] first render failed:', err); }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
