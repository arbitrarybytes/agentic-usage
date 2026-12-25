(function () {
  'use strict';
  var root = document.documentElement;
  function $(id) { return document.getElementById(id); }
  function all(s) { return Array.prototype.slice.call(document.querySelectorAll(s)); }

  // Theme
  var themeBtn = $('theme');
  function setTheme(t, store) {
    root.setAttribute('data-theme', t);
    themeBtn.setAttribute('aria-label', 'Switch to ' + (t === 'dark' ? 'light' : 'dark') + ' theme');
    document.querySelector('meta[name="theme-color"]').content = t === 'dark' ? '#2C2B30' : '#F1EFFB';
    if (store) { try { localStorage.setItem('aum-theme', t); } catch (e) {} }
  }
  setTheme(root.getAttribute('data-theme'));
  themeBtn.addEventListener('click', function () {
    setTheme(root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark', true);
  });

  // Copy
  all('.copy').forEach(function (btn) {
    var timer;
    btn.addEventListener('click', function () {
      var pre = btn.closest('.code').querySelector('pre');
      function select() { window.getSelection().selectAllChildren(pre); }
      if (!navigator.clipboard) return select();
      navigator.clipboard.writeText(pre.textContent).then(function () {
        btn.textContent = $('live').textContent = 'Copied';
        clearTimeout(timer);
        timer = setTimeout(function () { btn.textContent = 'Copy'; $('live').textContent = ''; }, 2000);
      }, select);
    });
  });

  // Info tips: place each one under its button. Open and close are native.
  var openTip;
  all('.tip').forEach(function (tip) {
    tip.addEventListener('toggle', function (e) {
      if (e.newState !== 'open') { if (openTip === tip) openTip = null; return; }
      openTip = tip;
      tip.classList.add('placed');
      var b = document.querySelector('[popovertarget="' + tip.id + '"]').getBoundingClientRect();
      var w = tip.offsetWidth, h = tip.offsetHeight;
      var left = Math.max(8, Math.min(b.left + b.width / 2 - w / 2, root.clientWidth - w - 8));
      var top = b.bottom + 8;
      if (top + h > window.innerHeight) top = Math.max(8, b.top - h - 8);
      tip.style.left = left + 'px';
      tip.style.top = top + 'px';
    });
  });
  function closeTip() { if (openTip) openTip.hidePopover(); }
  window.addEventListener('scroll', closeTip, { passive: true });
  window.addEventListener('resize', closeTip);

  // Try a reading: the arithmetic of shared/meter.mjs for a 5-hour window.
  function duration(s) {
    var m = Math.max(1, Math.round(s / 60)), h = Math.floor(m / 60), d = Math.floor(h / 24);
    if (d >= 1) return h % 24 === 0 ? d + 'd' : d + 'd ' + (h % 24) + 'h';
    if (h >= 10) return h + 'h';
    if (h >= 1) return m % 60 === 0 ? h + 'h' : h + 'h ' + (m % 60) + 'm';
    return m + 'm';
  }
  function reading(used, elapsedMin) {
    var W = 18000, e = elapsedMin * 60, rem = W - e, full = used >= 100, pace = e / W * 100, out;
    if (!full && e >= W * 0.02 && used > 0) { var est = (100 - used) * e / used; if (est < rem) out = est; }
    var band = full || used >= 90 ? 'red' : used >= 70 || out !== undefined || used - pace >= 10 ? 'amber' : 'green';
    return { used: used, pace: pace, rem: rem, out: out, full: full, band: band };
  }
  var TONE = { green: ['g', 'ok'], amber: ['a', 'warning'], red: ['r', 'failed'] };
  function scale(p) { return p >= 80 ? 'r' : p >= 50 ? 'y' : 'g'; }
  function cap(text, warn) { return '<p class="g-cap' + (warn ? ' warn' : '') + '">' + text + '</p>'; }

  var used = $('used'), elapsed = $('elapsed'), dial = $('try-dial');
  function draw() {
    var r = reading(+used.value, +elapsed.value), i;
    var rem = duration(r.rem), out = r.out === undefined ? '' : duration(r.out);
    $('used-o').textContent = r.used + '%';
    $('elapsed-o').textContent = +elapsed.value ? duration(elapsed.value * 60) : '0m';

    var lit = Math.min(10, Math.ceil(r.used / 10));
    dial.querySelectorAll('use').forEach(function (u, n) {
      u.setAttribute('class', n < lit ? 's on ' + scale(n * 10) : 's');
    });
    var step = r.full ? 0 : Math.round(r.pace / 5) * 5;
    var tick = dial.querySelector('.tick');
    if (!tick) {
      tick = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      [['class', 'tick'], ['x1', '0.5'], ['y1', '50'], ['x2', '18'], ['y2', '50']].forEach(function (a) { tick.setAttribute(a[0], a[1]); });
      dial.insertBefore(tick, dial.querySelector('text'));
    }
    tick.setAttribute('transform', 'rotate(' + step * 1.8 + ' 50 50)');
    tick.style.display = step > 0 ? '' : 'none';
    var text = dial.querySelector('text');
    text.setAttribute('class', 'pct ' + scale(r.used));
    text.firstChild.nodeValue = r.used;
    dial.setAttribute('aria-label', '5-hour limit: ' + r.used + '% used. ' +
      (r.full ? 'Limit reached.' : rem + ' to reset.' + (out ? ' About ' + out + ' to limit.' : '')));
    $('try-caps').innerHTML = r.full ? cap('Limit reached', true) : cap(rem + ' to reset') + (out ? cap('~' + out + ' to limit', true) : '');

    var c = TONE[r.band][0], at = r.full ? -1 : Math.min(4, Math.floor(r.pace / 20)), cells = '';
    var filled = Math.min(5, Math.ceil(r.used * 5 / 100));
    for (i = 0; i < 5; i++) cells += i === at ? '<i class="tk"></i>' : i < filled ? '<i class="on ' + c + '"></i>' : '<i></i>';
    $('try-term').innerHTML = '<span class="td">5h <span class="bar" aria-hidden="true">' + cells + '</span> <b class="' + c + '">' + r.used + '%</b> ' +
      (r.full ? '<span class="r">limit reached</span> ' : '') +
      '<span class="dim">resets in ' + rem + (out ? ' ·' : '') + '</span>' +
      (out ? ' <span class="' + c + '">runs out in ~' + out + '</span>' : '') + '</span>';

    var band = $('try-band');
    band.className = 'pill ' + TONE[r.band][1];
    band.textContent = r.full ? 'Red: limit reached'
      : r.used >= 90 ? 'Red: 90% or more'
      : r.used >= 70 ? 'Amber: 70% or more'
      : out ? 'Amber: it runs out before the reset'
      : r.used - r.pace >= 10 ? 'Amber: 10 points or more ahead of pace'
      : 'Green: below 70% and on pace';
    $('try-say').textContent = r.full ? 'The limit is reached. The window resets in ' + rem + '.'
      : out ? 'At this pace the limit runs out in about ' + out + '. The window resets in ' + rem + '.'
      : 'At this pace the limit lasts until the window resets in ' + rem + '.';
  }
  used.addEventListener('input', draw);
  elapsed.addEventListener('input', draw);

  // Tool tabs
  var strip = document.querySelector('.tabs');
  var tabs = all('.tabs button');
  var panels = all('.tool');
  function select(i) {
    tabs.forEach(function (tab, n) {
      tab.setAttribute('aria-selected', n === i);
      tab.tabIndex = n === i ? 0 : -1;
      panels[n].hidden = n !== i;
    });
  }
  function hashTo(id) { try { history.replaceState(null, '', '#' + id); } catch (e) {} }
  strip.setAttribute('role', 'tablist');
  tabs.forEach(function (tab, i) {
    var panel = panels[i];
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', panel.id);
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', tab.id);
    tab.addEventListener('click', function () { select(i); hashTo(panel.id); });
    tab.addEventListener('keydown', function (e) {
      var to = { ArrowLeft: (i + 3) % 4, ArrowRight: (i + 1) % 4, Home: 0, End: 3 }[e.key];
      if (to === undefined) return;
      e.preventDefault();
      select(to);
      hashTo(panels[to].id);
      tabs[to].focus();
    });
  });
  strip.hidden = false;
  select(0);

  // Anchors, with those of the earlier page
  var ALIAS = { agy: 'antigravity-cli', copilot: 'copilot-cli', panel: 'antigravity-panel',
    meter: 'top', stage: 'top', synopsis: 'top', rules: 'reading', lab: 'reading',
    ref: 'questions', roadmap: 'install', contributing: 'questions', files: 'questions',
    environment: 'questions', tests: 'questions', 'why-amber': 'q-amber', 'only-context': 'q-context-only',
    'two-bands': 'q-two-bands', network: 'q-network', 'agy-context': 'q-agy-context', 'copilot-vscode': 'q-copilot-vscode' };
  var PREFIX = ['antigravity-panel', 'antigravity-cli', 'claude-code', 'copilot-cli', 'copilot', 'panel', 'agy'];
  function resolve(h) { return Object.prototype.hasOwnProperty.call(ALIAS, h) ? ALIAS[h] : h; }
  function route() {
    var h = location.hash.slice(1);
    if (!h) return;
    var el = $(resolve(h));
    if (!el) {
      PREFIX.some(function (p) {
        if (h.indexOf(p + '-') !== 0) return false;
        el = $(resolve(p));
        return true;
      });
    }
    if (!el) return;
    var i = panels.indexOf(el);
    if (i >= 0) { select(i); el = $('install'); }
    if (el.tagName === 'DETAILS') el.open = true;
    el.scrollIntoView();
  }
  window.addEventListener('hashchange', route);
  route();
  // Scroll again once fonts and images have their size.
  window.addEventListener('load', route);

  // The section in view
  if ('IntersectionObserver' in window) {
    var seen = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        var link = document.querySelector('nav a[href="#' + e.target.id + '"]');
        if (e.isIntersecting) link.setAttribute('aria-current', 'true');
        else link.removeAttribute('aria-current');
      });
    }, { rootMargin: '-40% 0px -55% 0px' });
    ['reading', 'install', 'layouts', 'questions'].forEach(function (id) { seen.observe($(id)); });
  }
})();
