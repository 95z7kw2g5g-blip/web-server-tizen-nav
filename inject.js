/*
 * Pi TV Nav - spatial remote navigation for any page on your Raspberry Pi
 * ----------------------------------------------------------------------
 * Works three ways, same file:
 *   1. TizenBrew "mods" module  -> injected automatically into your Pi site
 *   2. <script src="/tv-nav.js"> on the Pi pages themselves
 *   3. Inside an iframe wrapper -> parent sends postMessage {type:'pi-tv-key'}
 *
 * Remote:
 *   Arrows ....... move focus to the nearest thing in that direction
 *   OK / Enter ... click / open / type
 *   Back ......... previous page, press twice at home to leave
 *   Red .......... reload          Green ... home (first page opened)
 *   Yellow ....... cursor mode     Blue/Info  help menu
 *   CH up/down ... scroll page     Play/Pause  play/pause media on page
 *
 * Escape hatches for your own pages:
 *   data-tv-focus        force an element to be navigable
 *   data-tv-autofocus    focus this first
 *   data-tv-passthrough  arrows go to the element, not to navigation
 */
(function () {
  if (window.__PI_TV_NAV__) return;
  window.__PI_TV_NAV__ = true;

  var candidates = [];
  var current = null;
  var dirty = true;
  var lastCollect = 0;
  var cursorMode = false;
  var cursorX = window.innerWidth / 2;
  var cursorY = window.innerHeight / 2;
  var cursorStep = 26;
  var lastCursorMove = 0;
  var lastBackAtHome = 0;
  var helpOpen = false;
  var helpIndex = 0;
  var enabled = true;
  try { enabled = window.localStorage.getItem('piTvNavEnabled') !== '0'; } catch (e) {}

  var startUrl = window.location.href;
  try {
    var savedStart = window.sessionStorage.getItem('piTvNavStartUrl');
    if (savedStart) { startUrl = savedStart; }
    else { window.sessionStorage.setItem('piTvNavStartUrl', startUrl); }
  } catch (e2) {}

  /* ---------------------------------------------------------- UI pieces */
  var ring, toastEl, toastTimer, cursorEl, helpEl;

  function makeUi() {
    if (ring) return;
    var style = document.createElement('style');
    style.textContent =
      '#pi-tv-ring{position:fixed;left:0;top:0;z-index:2147483646;pointer-events:none;' +
      'border:4px solid #ff3b30;border-radius:14px;box-sizing:border-box;' +
      'box-shadow:0 0 0 3px rgba(255,255,255,.85),0 10px 34px rgba(0,0,0,.45);' +
      'transition:transform .13s ease,width .13s ease,height .13s ease;opacity:0}' +
      '#pi-tv-toast{position:fixed;left:50%;bottom:44px;transform:translateX(-50%);' +
      'z-index:2147483647;pointer-events:none;background:rgba(10,12,20,.92);color:#fff;' +
      'font:600 24px/1.35 Arial,sans-serif;padding:16px 26px;border-radius:14px;' +
      'opacity:0;transition:opacity .25s ease;text-align:center;max-width:86vw}' +
      '#pi-tv-cursor{position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;' +
      'width:34px;height:34px;margin:-17px 0 0 -17px;border:4px solid #ff3b30;border-radius:50%;' +
      'box-shadow:0 0 0 3px rgba(255,255,255,.9);display:none}' +
      '#pi-tv-cursor:after{content:"";position:absolute;left:50%;top:50%;width:6px;height:6px;' +
      'margin:-3px 0 0 -3px;background:#ff3b30;border-radius:50%}' +
      '#pi-tv-help{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);' +
      'z-index:2147483647;background:rgba(10,12,20,.96);color:#fff;border-radius:20px;' +
      'font:24px/1.5 Arial,sans-serif;padding:34px 44px;min-width:520px;display:none;' +
      'box-shadow:0 24px 80px rgba(0,0,0,.6)}' +
      '#pi-tv-help h2{margin:0 0 14px;font-size:32px}' +
      '#pi-tv-help .pi-tv-item{padding:10px 16px;border-radius:10px}' +
      '#pi-tv-help .pi-tv-item.pi-tv-sel{background:#ff3b30;font-weight:700}' +
      '#pi-tv-help .pi-tv-keys{opacity:.75;font-size:20px;margin-top:16px}';
    (document.head || document.documentElement).appendChild(style);

    ring = document.createElement('div'); ring.id = 'pi-tv-ring';
    toastEl = document.createElement('div'); toastEl.id = 'pi-tv-toast';
    cursorEl = document.createElement('div'); cursorEl.id = 'pi-tv-cursor';
    helpEl = document.createElement('div'); helpEl.id = 'pi-tv-help';
    helpEl.innerHTML =
      '<h2>Pi TV Nav</h2>' +
      '<div class="pi-tv-item" data-act="reload">Reload page</div>' +
      '<div class="pi-tv-item" data-act="home">Go home</div>' +
      '<div class="pi-tv-item" data-act="cursor">Cursor mode on/off</div>' +
      '<div class="pi-tv-item" data-act="toggle">Turn navigation off/on</div>' +
      '<div class="pi-tv-item" data-act="close">Close</div>' +
      '<div class="pi-tv-keys">Arrows move &middot; OK select &middot; Back close<br>' +
      'Red reload &middot; Green home &middot; Yellow cursor &middot; Blue help<br>' +
      'CH +/- scroll &middot; Play/Pause media</div>';
    document.body.appendChild(ring);
    document.body.appendChild(toastEl);
    document.body.appendChild(cursorEl);
    document.body.appendChild(helpEl);
  }

  function toast(msg, ms) {
    makeUi();
    toastEl.textContent = msg;
    toastEl.style.opacity = '1';
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.style.opacity = '0'; }, ms || 2600);
  }

  /* ------------------------------------------------------ finding targets */
  function rectOf(el) { return el.getBoundingClientRect(); }
  function area(r) { return Math.max(0, r.width) * Math.max(0, r.height); }

  function isVisible(el) {
    if (!el || el.disabled) return false;
    var r = rectOf(el);
    if (r.width < 6 || r.height < 6) return false;
    var s = window.getComputedStyle(el);
    if (s.display === 'none' || s.visibility === 'hidden' || parseFloat(s.opacity) === 0) return false;
    if (el.getAttribute && el.getAttribute('aria-hidden') === 'true') return false;
    return true;
  }

  function insideOurUi(el) {
    var n = el;
    while (n) {
      if (n.id === 'pi-tv-help' || n.id === 'pi-tv-ring' ||
          n.id === 'pi-tv-toast' || n.id === 'pi-tv-cursor') return true;
      n = n.parentNode;
    }
    return false;
  }

  function collect() {
    candidates = [];
    if (!document.body) return candidates;
    var explicit = [];
    var sel = 'a[href],button,input,select,textarea,summary,[onclick],' +
      '[tabindex],[contenteditable="true"],[role="button"],[role="link"],' +
      '[role="tab"],[role="menuitem"],[data-tv-focus],video[controls],audio[controls]';
    var found = document.querySelectorAll(sel);
    var i, el, r;
    for (i = 0; i < found.length; i++) {
      el = found[i];
      if (insideOurUi(el)) continue;
      if (el.tagName === 'INPUT' && el.type === 'hidden') continue;
      var ti = el.getAttribute('tabindex');
      if (ti !== null && parseInt(ti, 10) < 0 && !el.hasAttribute('data-tv-focus')) continue;
      if (isVisible(el)) explicit.push(el);
    }

    /* Divs that act like buttons: outermost cursor:pointer elements.
       This is what makes dashboard tiles / cards navigable with zero
       changes to the page. Children inherit cursor:pointer, so only
       the outermost one counts. */
    var extra = [];
    var all = document.body.getElementsByTagName('*');
    if (all.length < 4000) {
      var skip = { SCRIPT: 1, STYLE: 1, SVG: 1, PATH: 1, BR: 1, HEAD: 1, LINK: 1, META: 1 };
      for (i = 0; i < all.length; i++) {
        el = all[i];
        if (skip[el.tagName] || insideOurUi(el)) continue;
        if (explicit.indexOf(el) !== -1) continue;
        r = rectOf(el);
        if (r.width < 24 || r.height < 16) continue;
        if (r.width > window.innerWidth * 0.92 && r.height > window.innerHeight * 0.85) continue;
        if (window.getComputedStyle(el).cursor !== 'pointer') continue;
        var p = el.parentNode;
        if (p && p.nodeType === 1 && p !== document.body &&
            window.getComputedStyle(p).cursor === 'pointer') continue;
        extra.push(el);
      }
      /* Repeated tile/card siblings, even without cursor:pointer */
      var groups = {};
      for (i = 0; i < all.length; i++) {
        el = all[i];
        if (!el.className || typeof el.className !== 'string') continue;
        if (!/(tile|card|app|item|btn|button)/i.test(el.className)) continue;
        if (explicit.indexOf(el) !== -1 || extra.indexOf(el) !== -1) continue;
        r = rectOf(el);
        if (r.width < 40 || r.height < 36 || !isVisible(el)) continue;
        var key = (el.parentNode ? 'p' : '') + '|' + el.className;
        if (!groups[key]) groups[key] = [];
        groups[key].push(el);
      }
      for (var g in groups) {
        if (groups[g].length >= 3) {
          for (i = 0; i < groups[g].length; i++) extra.push(groups[g][i]);
        }
      }
    }

    /* Drop a cursor:pointer wrapper when a real link/button inside it
       already covers most of it (clicking the wrapper would not follow
       the link), or when it wraps a whole toolbar of controls. */
    var keptExtra = [];
    for (i = 0; i < extra.length; i++) {
      el = extra[i];
      var er = rectOf(el), inside = 0, duplicate = false;
      for (var j = 0; j < explicit.length; j++) {
        if (el.contains(explicit[j])) {
          inside++;
          if (area(rectOf(explicit[j])) >= area(er) * 0.5) duplicate = true;
        }
      }
      if (!duplicate && inside < 4) keptExtra.push(el);
    }

    candidates = explicit.concat(keptExtra);
    candidates.sort(function (a, b) {
      var ra = rectOf(a), rb = rectOf(b);
      if (Math.abs(ra.top - rb.top) > 12) return ra.top - rb.top;
      return ra.left - rb.left;
    });
    dirty = false;
    lastCollect = new Date().getTime();
    return candidates;
  }

  function freshCandidates() {
    if (dirty || new Date().getTime() - lastCollect > 1200) collect();
    return candidates;
  }

  /* ------------------------------------------------------------ focusing */
  function updateRing() {
    if (!ring) return;
    if (!current || cursorMode || helpOpen || !document.contains(current)) {
      ring.style.opacity = '0';
      return;
    }
    var r = rectOf(current);
    ring.style.width = (r.width + 14) + 'px';
    ring.style.height = (r.height + 14) + 'px';
    ring.style.transform = 'translate(' + (r.left - 7) + 'px,' + (r.top - 7) + 'px)';
    var br = '14px';
    try { br = window.getComputedStyle(current).borderRadius || br; } catch (e) {}
    ring.style.borderRadius = br;
    ring.style.opacity = '1';
  }

  function setCurrent(el) {
    if (!el) return;
    makeUi();
    current = el;
    if (!/^(A|BUTTON|INPUT|SELECT|TEXTAREA)$/.test(el.tagName) &&
        !el.hasAttribute('tabindex')) {
      el.setAttribute('tabindex', '-1');
    }
    try { el.focus(); } catch (e) {}
    /* Keep the focused thing comfortably on screen */
    var r = rectOf(el), m = 70;
    var dy = 0, dx = 0;
    if (r.bottom > window.innerHeight - m) dy = r.bottom - (window.innerHeight - m);
    else if (r.top < m) dy = r.top - m;
    if (r.right > window.innerWidth - m) dx = r.right - (window.innerWidth - m);
    else if (r.left < m) dx = r.left - m;
    if (dx || dy) window.scrollBy(dx, dy);
    updateRing();
    setTimeout(updateRing, 160);
  }

  function focusFirst() {
    var list = freshCandidates();
    if (!list.length) return false;
    var auto = document.querySelector('[data-tv-autofocus],[autofocus]');
    if (auto && list.indexOf(auto) !== -1) { setCurrent(auto); return true; }
    /* First thing that is actually in the viewport, else first overall */
    for (var i = 0; i < list.length; i++) {
      var r = rectOf(list[i]);
      if (r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth) {
        setCurrent(list[i]);
        return true;
      }
    }
    setCurrent(list[0]);
    return true;
  }

  function move(dir, retried) {
    var list = freshCandidates();
    if (!list.length) { scrollPage(dir); return; }
    if (!current || !document.contains(current) || list.indexOf(current) === -1) {
      if (focusFirst()) return;
    }
    var cr = rectOf(current);
    var cx = cr.left + cr.width / 2, cy = cr.top + cr.height / 2;
    var best = null, bestScore = Infinity;
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      if (el === current) continue;
      var r = rectOf(el);
      var ex = r.left + r.width / 2, ey = r.top + r.height / 2;
      var dx = ex - cx, dy = ey - cy;
      var primary, perp, overlap;
      if (dir === 'right')      { primary = dx;  perp = Math.abs(dy); }
      else if (dir === 'left')  { primary = -dx; perp = Math.abs(dy); }
      else if (dir === 'down')  { primary = dy;  perp = Math.abs(dx); }
      else                      { primary = -dy; perp = Math.abs(dx); }
      if (primary < 12) continue;
      if (dir === 'left' || dir === 'right') {
        overlap = Math.min(cr.bottom, r.bottom) - Math.max(cr.top, r.top);
      } else {
        overlap = Math.min(cr.right, r.right) - Math.max(cr.left, r.left);
      }
      var score = primary + perp * 2.2;
      if (overlap > 0) score -= Math.min(overlap, 90) * 0.7;
      else score += 120; /* strongly prefer things lined up with us */
      if (score < bestScore) { bestScore = score; best = el; }
    }
    if (best) { setCurrent(best); return; }
    if (!retried) {
      scrollPage(dir);
      setTimeout(function () { dirty = true; move(dir, true); }, 220);
    }
  }

  function scrollPage(dir) {
    var stepY = Math.round(window.innerHeight * 0.72);
    var stepX = Math.round(window.innerWidth * 0.72);
    if (dir === 'down') window.scrollBy(0, stepY);
    else if (dir === 'up') window.scrollBy(0, -stepY);
    else if (dir === 'right') window.scrollBy(stepX, 0);
    else if (dir === 'left') window.scrollBy(-stepX, 0);
    setTimeout(updateRing, 180);
  }

  /* ------------------------------------------------------------ cursor */
  function drawCursor() {
    makeUi();
    cursorEl.style.display = cursorMode ? 'block' : 'none';
    cursorEl.style.transform = 'translate(' + cursorX + 'px,' + cursorY + 'px)';
  }
  function setCursorMode(on) {
    cursorMode = on;
    drawCursor();
    updateRing();
    toast(on ? 'Cursor mode: arrows move, OK clicks, Back exits'
             : 'Focus mode: arrows jump between items');
  }
  function moveCursor(dir) {
    var now = new Date().getTime();
    if (now - lastCursorMove < 140) cursorStep = Math.min(cursorStep + 7, 95);
    else cursorStep = 26;
    lastCursorMove = now;
    if (dir === 'left') cursorX -= cursorStep;
    if (dir === 'right') cursorX += cursorStep;
    if (dir === 'up') cursorY -= cursorStep;
    if (dir === 'down') cursorY += cursorStep;
    /* Push past the edge to scroll */
    if (cursorY > window.innerHeight - 8) { window.scrollBy(0, 90); cursorY = window.innerHeight - 8; }
    if (cursorY < 8) { window.scrollBy(0, -90); cursorY = 8; }
    if (cursorX > window.innerWidth - 8) { window.scrollBy(90, 0); cursorX = window.innerWidth - 8; }
    if (cursorX < 8) { window.scrollBy(-90, 0); cursorX = 8; }
    drawCursor();
  }
  function clickAtCursor() {
    cursorEl.style.display = 'none';
    var el = document.elementFromPoint(cursorX, cursorY);
    cursorEl.style.display = 'block';
    if (!el) return;
    var types = ['mousedown', 'mouseup', 'click'];
    for (var i = 0; i < types.length; i++) {
      var ev;
      try {
        ev = new MouseEvent(types[i], { bubbles: true, cancelable: true,
          clientX: cursorX, clientY: cursorY, view: window });
      } catch (e) {
        ev = document.createEvent('MouseEvents');
        ev.initMouseEvent(types[i], true, true, window, 1, cursorX, cursorY,
          cursorX, cursorY, false, false, false, false, 0, null);
      }
      el.dispatchEvent(ev);
    }
    dirty = true;
  }

  /* -------------------------------------------------------------- help */
  function drawHelp() {
    makeUi();
    helpEl.style.display = helpOpen ? 'block' : 'none';
    var items = helpEl.querySelectorAll('.pi-tv-item');
    for (var i = 0; i < items.length; i++) {
      items[i].className = 'pi-tv-item' + (i === helpIndex ? ' pi-tv-sel' : '');
    }
    updateRing();
  }
  function helpAction() {
    var items = helpEl.querySelectorAll('.pi-tv-item');
    var act = items[helpIndex].getAttribute('data-act');
    helpOpen = false; drawHelp();
    if (act === 'reload') window.location.reload();
    else if (act === 'home') window.location.href = startUrl;
    else if (act === 'cursor') setCursorMode(!cursorMode);
    else if (act === 'toggle') setEnabled(!enabled);
  }
  function setEnabled(on) {
    enabled = on;
    try { window.localStorage.setItem('piTvNavEnabled', on ? '1' : '0'); } catch (e) {}
    toast(on ? 'TV navigation on' : 'TV navigation off. Press Blue to turn it back on.');
    if (on) { dirty = true; focusFirst(); }
    else if (ring) ring.style.opacity = '0';
  }

  /* ----------------------------------------------------------- actions */
  function isTyping() {
    var a = document.activeElement;
    if (!a) return false;
    if (a.tagName === 'TEXTAREA' || a.isContentEditable) return true;
    if (a.tagName === 'INPUT') {
      return /^(text|search|url|email|password|tel|number|date|time|)$/.test(a.type || '');
    }
    return false;
  }

  function activate() {
    if (cursorMode) { clickAtCursor(); return; }
    if (!current || !document.contains(current)) { focusFirst(); return; }
    current.click();
    setTimeout(function () { dirty = true; }, 120);
  }

  function goBack() {
    if (helpOpen) { helpOpen = false; drawHelp(); return; }
    if (cursorMode) { setCursorMode(false); return; }
    if (isTyping()) { document.activeElement.blur(); return; }
    var here = window.location.href;
    if (here !== startUrl && window.history.length > 1) {
      window.history.back();
      return;
    }
    var now = new Date().getTime();
    if (now - lastBackAtHome < 2200) {
      /* Leave: back to TizenBrew / the standalone setup screen */
      try {
        if (window.tizen && tizen.application) {
          tizen.application.getCurrentApplication().exit();
          return;
        }
      } catch (e) {}
      window.history.back();
    } else {
      lastBackAtHome = now;
      toast('Press Back again to leave');
    }
  }

  function handleAction(action) {
    if (!enabled && action !== 'blue' && action !== 'info') return false;
    if (helpOpen) {
      if (action === 'up') { helpIndex = Math.max(0, helpIndex - 1); drawHelp(); }
      else if (action === 'down') {
        var n = helpEl.querySelectorAll('.pi-tv-item').length;
        helpIndex = Math.min(n - 1, helpIndex + 1); drawHelp();
      }
      else if (action === 'enter') helpAction();
      else if (action === 'back' || action === 'blue' || action === 'info') {
        helpOpen = false; drawHelp();
      }
      return true;
    }
    switch (action) {
      case 'left': case 'right': case 'up': case 'down':
        if (cursorMode) moveCursor(action); else move(action, false);
        return true;
      case 'enter': activate(); return true;
      case 'back': goBack(); return true;
      case 'red': window.location.reload(); return true;
      case 'green': window.location.href = startUrl; return true;
      case 'yellow': setCursorMode(!cursorMode); return true;
      case 'blue': case 'info':
        if (!enabled) { setEnabled(true); return true; }
        helpOpen = true; helpIndex = 0; drawHelp(); return true;
      case 'chup': scrollPage('up'); return true;
      case 'chdown': scrollPage('down'); return true;
      case 'playpause': case 'play': case 'pause':
        var media = document.querySelector('video,audio');
        if (media) {
          if (action === 'pause' || (action === 'playpause' && !media.paused)) media.pause();
          else media.play();
          return true;
        }
        return false;
    }
    return false;
  }

  var KEYMAP = {
    37: 'left', 38: 'up', 39: 'right', 40: 'down', 13: 'enter',
    10009: 'back', 461: 'back', 403: 'red', 404: 'green',
    405: 'yellow', 406: 'blue', 427: 'chup', 428: 'chdown',
    10252: 'playpause', 415: 'play', 19: 'pause', 457: 'info', 10182: 'back'
  };
  var NAME_MAP = {
    ArrowLeft: 'left', ArrowUp: 'up', ArrowRight: 'right', ArrowDown: 'down',
    Enter: 'enter', Escape: 'back', BrowserBack: 'back', GoBack: 'back'
  };

  document.addEventListener('keydown', function (e) {
    var action = KEYMAP[e.keyCode] || NAME_MAP[e.key];
    if (!action) return;
    if (!enabled && action !== 'blue' && action !== 'info') return;

    /* Let the page keep keys it genuinely needs */
    if (current && current.hasAttribute && current.hasAttribute('data-tv-passthrough') &&
        (action === 'left' || action === 'right' || action === 'up' || action === 'down')) return;
    if (current && current.tagName === 'INPUT' && current.type === 'range' &&
        (action === 'left' || action === 'right')) return;

    if (isTyping() && !helpOpen && !cursorMode) {
      var a = document.activeElement;
      if (action === 'left' || action === 'right') {
        try {
          var pos = a.selectionStart, len = (a.value || '').length;
          if (action === 'left' && pos > 0) return;
          if (action === 'right' && pos < len) return;
        } catch (err) { return; }
      }
      if (action === 'enter') return; /* submit / confirm typing */
    }

    if (handleAction(action)) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);

  /* Wrapper app (iframe) support */
  window.addEventListener('message', function (e) {
    var d = e.data;
    if (!d || typeof d !== 'object') return;
    if (d.type === 'pi-tv-ping') {
      try { window.parent.postMessage({ type: 'pi-tv-pong' }, '*'); } catch (err) {}
    } else if (d.type === 'pi-tv-key' && d.key) {
      handleAction(d.key);
    }
  });

  /* Keep our idea of "current" in sync with mouse / page focus changes */
  document.addEventListener('focusin', function (e) {
    if (e.target && !insideOurUi(e.target) && e.target !== document.body) {
      current = e.target;
      updateRing();
    }
  }, true);
  document.addEventListener('click', function () {
    setTimeout(function () { dirty = true; updateRing(); }, 80);
  }, true);
  window.addEventListener('scroll', updateRing, true);
  window.addEventListener('resize', function () { dirty = true; updateRing(); });

  /* Pages that render late (fetch apps.json, then draw tiles) */
  if (window.MutationObserver) {
    var pending = null;
    var observer = new MutationObserver(function () {
      dirty = true;
      if (pending) clearTimeout(pending);
      pending = setTimeout(function () {
        if (current && !document.contains(current)) { current = null; focusFirst(); }
        else updateRing();
      }, 250);
    });
    var startObserving = function () {
      if (document.body) observer.observe(document.body, { childList: true, subtree: true });
    };
    if (document.body) startObserving();
    else document.addEventListener('DOMContentLoaded', startObserving);
  }

  function boot() {
    makeUi();
    if (!enabled) { toast('TV navigation is off. Press Blue to turn it on.'); return; }
    var tries = [250, 800, 1700, 3200];
    for (var i = 0; i < tries.length; i++) {
      (function (delay, last) {
        setTimeout(function () {
          dirty = true;
          if (!current || !document.contains(current)) focusFirst();
          if (last) {
            toast('Arrows navigate  ·  OK select  ·  Back  ·  Blue help', 3800);
          }
        }, delay);
      })(tries[i], i === tries.length - 1);
    }
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }

  window.PiTVNav = {
    refresh: function () { dirty = true; collect(); updateRing(); },
    focusFirst: focusFirst,
    setEnabled: setEnabled,
    handleAction: handleAction
  };
})();
