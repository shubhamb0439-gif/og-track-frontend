/* ─────────────────────────────────────────────────────────────────────────────
   Side panel mode for the existing .modal-overlay pattern (see og-sidepanel.css).

   Opt in per modal, in markup only:
     <div class="modal-overlay sp" …>            details panel (640px)
     <div class="modal-overlay sp sp-wide" …>    wide panel (960px / 90%)
     data-sp-form                                 a form: "Discard changes?" check
   Modals still open and close exactly as before (classList 'open' / closeModal),
   so their own code, fields and actions are untouched. This file only watches
   them and adds the panel behaviour:
     • the whole page behind is dimmed and blurred evenly
     • × / Esc / clicking the blurred page closes (forms with changes ask first)
     • the AIDA button glides into the centre of the panel header as a round
       badge while a panel is open, and back when it closes
     • ↑ / ↓ move through the list in its current (filtered) order
     • expand toggles normal / wide width
   Lists opt in by tagging rows:  <tr data-sp-key="bug" data-sp-id="BIGC-036" onclick=…>
   and the details opener calls   ogPanel.setRecord('bug', id).
   ───────────────────────────────────────────────────────────────────────────── */
(function(){
  'use strict';
  if (window.ogPanel) return;

  var panels = [];          // registered .modal-overlay.sp elements
  var hooks = {};           // overlay id -> [fn] run after it closes
  var current = null;       // the open side panel
  var record = null;        // {key, id} of the record shown, for highlight + prev/next
  var listEl = null;        // container of the row last clicked (its order = prev/next order)
  var navigating = false;   // prev/next is clicking a row programmatically
  var lastCloseAt = -1e9;
  var bodyObs = null, syncQueued = false;
  var needScroll = false;   // bring the open row into view on the next sync

  var ICON = {
    up:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="18 15 12 9 6 15"/></svg>',
    down: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>',
    wide: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>',
    narrow:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="14" y1="10" x2="21" y2="3"/><line x1="3" y1="21" x2="10" y2="14"/></svg>'
  };

  // Header markup: index.html uses .modal-header + h2, Master Admin .modal-hdr + h3.
  var HEAD = '.modal-header, .modal-hdr';
  var HEAD_CLOSE = '.modal-header .modal-close, .modal-hdr .modal-close';
  function byId(x){ return typeof x === 'string' ? document.getElementById(x) : x; }
  function isOpen(ov){ return ov.classList.contains('open'); }
  function isForm(ov){ return ov.hasAttribute('data-sp-form'); }
  function esc(v){ return (window.CSS && CSS.escape) ? CSS.escape(v) : String(v).replace(/["\\]/g, '\\$&'); }
  function closeEl(ov){
    // A form whose × runs its own cancel (resets state, resolves a pending
    // prompt) closes through that, whether by ×, Cancel, Esc or a click away.
    if (ov._spCancel && isOpen(ov)){ ov._spCancel(); if (isOpen(ov)) ov.classList.remove('open'); return; }
    if (typeof window.closeModal === 'function' && ov.id) window.closeModal(ov.id);
    else ov.classList.remove('open');
  }

  // ── Unsaved-changes check (forms) ─────────────────────────────────────────
  function formState(ov){
    var vals = [];
    ov.querySelectorAll('.modal-body input, .modal-body select, .modal-body textarea').forEach(function(el){
      var t = (el.type || '').toLowerCase();
      if (t === 'file' || t === 'button' || t === 'submit' || t === 'hidden') return;
      vals.push(t === 'checkbox' || t === 'radio' ? el.checked : el.value);
    });
    // Files picked but not yet uploaded (attachment chips) count as changes too.
    ov.querySelectorAll('.batt-chips').forEach(function(c){ vals.push('#' + c.children.length); });
    return JSON.stringify(vals);
  }
  function markClean(x){ var ov = byId(x); if (ov) ov._spSnap = formState(ov); }
  function isDirty(x){
    var ov = byId(x);
    return !!(ov && isForm(ov) && isOpen(ov) && ov._spTouched && ov._spSnap != null && formState(ov) !== ov._spSnap);
  }

  // ── "Discard changes?" (a centred pop-up, above the panel) ────────────────
  var discardEl = null, discardGo = null;
  function discardModal(){
    if (discardEl) return discardEl;
    discardEl = document.createElement('div');
    discardEl.className = 'modal-overlay';
    discardEl.id = 'sp-discard-modal';
    discardEl.style.zIndex = '1100';
    discardEl.setAttribute('role', 'dialog');
    discardEl.setAttribute('aria-modal', 'true');
    discardEl.setAttribute('aria-labelledby', 'sp-discard-title');
    discardEl.innerHTML =
      '<div class="modal" style="max-width:400px">' +
        '<div class="modal-header"><h2 id="sp-discard-title">Discard changes?</h2></div>' +
        '<div class="modal-body"><p style="margin:0;font-size:var(--fs-sm);line-height:1.55;color:var(--g2)">You have unsaved changes. If you close now, they\u2019ll be lost.</p></div>' +
        '<div class="modal-footer" style="justify-content:flex-end">' +
          '<button type="button" class="btn btn-ghost" data-sp-act="keep">Keep editing</button>' +
          '<button type="button" class="btn btn-danger" data-sp-act="discard">Discard</button>' +
        '</div>' +
      '</div>';
    discardEl.addEventListener('click', function(e){
      var act = e.target.closest('[data-sp-act]');
      if (act && act.getAttribute('data-sp-act') === 'discard'){ var go = discardGo; hideDiscard(); if (go) go(); }
      else if (act || e.target === discardEl) hideDiscard();
    });
    document.body.appendChild(discardEl);
    return discardEl;
  }
  function askDiscard(go){
    var m = discardModal();
    discardGo = go;
    m.classList.add('open');
    var keep = m.querySelector('[data-sp-act="keep"]');
    if (keep) setTimeout(function(){ keep.focus(); }, 0);
  }
  function hideDiscard(){
    discardGo = null;
    if (discardEl) discardEl.classList.remove('open');
  }
  function discardOpen(){ return !!(discardEl && isOpen(discardEl)); }

  // Close a panel; a form with changes asks first. `after` runs once it's closed.
  function requestClose(x, after){
    var ov = byId(x);
    if (!ov) return;
    var go = function(){ closeEl(ov); if (typeof after === 'function') after(); };
    if (isDirty(ov)) askDiscard(go); else go();
  }

  // ── Header tools ──────────────────────────────────────────────────────────
  function toolBtn(cls, label, icon, fn){
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'sp-tool ' + cls;
    b.title = label; b.setAttribute('aria-label', label);
    b.innerHTML = icon;
    b.addEventListener('click', function(e){ e.stopPropagation(); fn(); });
    return b;
  }
  function addTools(ov){
    var head = ov.querySelector(HEAD);
    if (!head || head.querySelector('.sp-tools')) return;
    var t = document.createElement('div');
    t.className = 'sp-tools';
    if (!isForm(ov)){
      t.appendChild(toolBtn('sp-prev', 'Previous', ICON.up, function(){ nav(-1); }));
      t.appendChild(toolBtn('sp-next', 'Next', ICON.down, function(){ nav(1); }));
      var s = document.createElement('span'); s.className = 'sp-tool-sep sp-nav-sep'; t.appendChild(s);
    }
    var s2 = document.createElement('span'); s2.className = 'sp-tool-sep sp-expand-sep'; s2.style.display = 'none';
    t.appendChild(toolBtn('sp-expand', 'Expand', ICON.wide, function(){ toggleWide(ov); }));
    var anchor = head.querySelector('.help-mini') || head.querySelector('.modal-close');
    if (anchor) head.insertBefore(t, anchor); else head.appendChild(t);
    paintExpand(ov);
  }
  function paintExpand(ov){
    var b = ov.querySelector('.sp-expand');
    if (!b) return;
    var wide = ov.classList.contains('sp-wide');
    b.innerHTML = wide ? ICON.narrow : ICON.wide;
    b.title = wide ? 'Normal width' : 'Expand';
    b.setAttribute('aria-label', b.title);
    b.setAttribute('aria-pressed', wide ? 'true' : 'false');
  }
  function toggleWide(ov){ ov.classList.toggle('sp-wide'); paintExpand(ov); followHeader(); }

  // ── AIDA button: a badge in the centre of the panel header ────────────────
  // Two elements: the normal floating AIDA button (bottom right) and a round
  // badge for the panel header. The badge is a fixed element on the page (not
  // inside the panel) so it can still shrink away after the panel has gone.
  // It is placed once at the header's centre; only scale and opacity animate.
  //   open:  corner button shrinks out (180ms) → badge pops in at 200ms →
  //          its wave starts moving.
  //   close: wave calms, badge shrinks out (150ms) → corner button pops back.
  // Switching panels (details ↔ edit form), rows, ↑/↓ or expand: no
  // re-animation. Every pending step is cancelled when the next one starts,
  // so there are never two logos or none at rest. "Reduce motion": instant swap.
  var AIDA_BADGE = 40;
  var POP_MS = 320, OUT_MS = 180, IN_AT = 200, BACK_OUT_MS = 150;
  var aida = { state: 'home', timers: [], badge: null, follow: 0 };
  function reduceMotion(){ return !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches); }
  function launcherBtn(){ return document.getElementById('aida-launcher-btn'); }
  function later(fn, ms){ aida.timers.push(setTimeout(fn, ms)); }
  function cancelSteps(){ aida.timers.forEach(clearTimeout); aida.timers = []; }
  function setAnim(el, cls){   // one animation class at a time; restarts it
    if (!el) return;
    el.classList.remove('sp-ab-pop', 'sp-ab-out');
    if (cls){ void el.offsetWidth; el.classList.add(cls); }
  }


  // The badge's logo is a copy of the floating button's (same company colours
  // and theme), with its SVG ids renamed so the two never share clip paths.
  function badgeLogo(){
    var src = launcherBtn() && launcherBtn().querySelector('svg');
    var host = aida.badge && aida.badge.querySelector('.sp-ab-orb');
    if (!src || !host) return;
    host.innerHTML = src.outerHTML.replace(/\baida\d+-/g, 'aidasp-');
    var svg = host.querySelector('svg');
    if (svg){ svg.removeAttribute('aria-label'); svg.setAttribute('aria-hidden', 'true'); }
    wave.bind(host);
  }
  function ensureBadge(){
    if (aida.badge) return aida.badge;
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'sp-aida-badge';
    b.title = 'Ask AIDA'; b.setAttribute('aria-label', 'Ask AIDA');
    b.innerHTML = '<span class="sp-ab-orb"></span>';
    // Same as the floating button: open / close the AIDA chat.
    b.addEventListener('click', function(e){ e.stopPropagation(); var l = launcherBtn(); if (l) l.click(); });
    document.body.appendChild(b);
    aida.badge = b;
    // Follow light / dark (the floating button's logo re-themes itself).
    new MutationObserver(function(){ setTimeout(badgeLogo, 0); })
      .observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return b;
  }

  // ── The wave inside the badge's logo ──────────────────────────────────────
  // The light ribbon in the logo (a short dash at this size) is redrawn with
  // AidaOrb.waveBand: amplitude 0 = a straight dash, 1 = the logo's own wave.
  // It flows one wavelength per 1.8s (front) / 2.6s (back, the other way).
  // requestAnimationFrame only while the badge shows and the tab is visible.
  var wave = (function(){
    var front, back, gA, gB, raf = 0, amp = 0, ampFrom = 0, ampTo = 0, ampT0 = 0, ampMs = 1, t0 = 0, drawnAmp = -1, onDone = null;
    function bind(host){
      front = host.querySelector('.waveFront'); back = host.querySelector('.waveBack');
      gA = host.querySelector('.aida-waveA'); gB = host.querySelector('.aida-waveB');
      drawnAmp = -1; draw(performance.now());
    }
    function shape(k){
      if (!window.AidaOrb || !AidaOrb.waveBand) return;
      if (front) front.setAttribute('d', AidaOrb.waveBand(136, 14 * k, 140, 22, 8 * k, 0));
      if (back) back.setAttribute('d', AidaOrb.waveBand(150, 12 * k, 180, 18, 6 * k, 1.5));
      drawnAmp = k;
    }
    function ease(x){ return x < .5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2; }
    function draw(now){
      if (ampFrom !== ampTo){
        var p = Math.min(1, (now - ampT0) / ampMs);
        amp = ampFrom + (ampTo - ampFrom) * ease(p);
        if (p >= 1){ ampFrom = ampTo; amp = ampTo; var d = onDone; onDone = null; if (d) d(); }
      }
      if (Math.abs(amp - drawnAmp) > 0.002) shape(amp);
      var s = (now - t0) / 1000;
      if (gA) gA.setAttribute('transform', 'translate(' + (-((s / 1.8) % 1) * 140).toFixed(2) + ' 0)');
      if (gB) gB.setAttribute('transform', 'translate(' + (((s / 2.6) % 1) * 180 - 180).toFixed(2) + ' 0)');
    }
    function frame(now){
      raf = 0;
      draw(now);
      if (amp > 0 || ampTo > 0) raf = requestAnimationFrame(frame);   // a still dash needs no loop
    }
    function run(){ if (!raf && !document.hidden) raf = requestAnimationFrame(frame); }
    function to(k, ms, done){
      ampFrom = amp; ampTo = k; ampT0 = performance.now(); ampMs = Math.max(1, ms); onDone = done || null;
      if (!t0) t0 = performance.now();
      run();
    }
    function stop(){   // straight dash, no loop
      if (raf){ cancelAnimationFrame(raf); raf = 0; }
      amp = ampFrom = ampTo = 0; onDone = null; t0 = 0;
      shape(0);
      if (gA) gA.removeAttribute('transform');
      if (gB) gB.removeAttribute('transform');
    }
    document.addEventListener('visibilitychange', function(){
      if (document.hidden){ if (raf){ cancelAnimationFrame(raf); raf = 0; } }
      else if (amp > 0 || ampTo > 0) run();
    });
    return { bind: bind, to: to, stop: stop };
  })();

  function panelWidth(ov){
    var vw = window.innerWidth;
    if (vw <= 768) return vw;
    var wide = ov.classList.contains('sp-wide'), nested = ov.classList.contains('sp-nested');
    if (nested) return Math.round(wide ? Math.min(920, vw * 0.86) : Math.min(600, vw));
    return Math.round(wide ? Math.min(960, vw * 0.9) : Math.min(640, vw));
  }
  function headerOf(ov){
    var modal = ov && ov.querySelector(':scope > .modal');
    return modal && (modal.querySelector(':scope > .modal-header') || modal.querySelector(':scope > .modal-hdr'));
  }
  // Put the badge on the centre of the panel header. `live` = measure the
  // panel as it is right now (while its width is changing); otherwise use
  // where it will be once it has finished sliding in.
  function placeBadge(live){
    var b = aida.badge, hd = headerOf(current);
    if (!b || !hd) return;
    var root = document.documentElement, modal = hd.parentElement;
    var vw = root.clientWidth || window.innerWidth;
    var bl = parseFloat(getComputedStyle(modal).borderLeftWidth) || 0;
    var hr = hd.getBoundingClientRect(), cx;
    if (live){ var mr = modal.getBoundingClientRect(); cx = mr.left + bl + (mr.width - bl) / 2; }
    else { var pw = Math.min(panelWidth(current), vw); cx = vw - (pw - bl) / 2; }
    var cy = hr.top + hr.height / 2;
    b.style.left = Math.round(cx - AIDA_BADGE / 2) + 'px';
    b.style.top = Math.round(cy - AIDA_BADGE / 2) + 'px';
    b.style.zIndex = String(195 + depth(current) * 3);   // above the top panel
  }
  // Expand / normal width: keep the badge on the header while it resizes.
  function followHeader(){
    if (aida.follow) cancelAnimationFrame(aida.follow);
    var end = performance.now() + 320;
    var step = function(now){
      aida.follow = 0;
      if (!current) return;
      placeBadge(true);
      if (now < end) aida.follow = requestAnimationFrame(step); else placeBadge(false);
    };
    aida.follow = requestAnimationFrame(step);
  }

  function aidaDock(){
    var l = launcherBtn();
    if (!l || !headerOf(current)) return;
    var b = ensureBadge();
    placeBadge(false);
    document.documentElement.classList.add('sp-aida-dock');
    if (aida.state === 'docked') return;          // already in a header: just moved
    cancelSteps();
    aida.state = 'docked';
    badgeLogo();
    if (reduceMotion()){
      setAnim(l, null); l.classList.add('sp-ab-hidden');
      setAnim(b, null); b.classList.add('sp-ab-on');
      wave.stop();
      return;
    }
    wave.stop();
    b.classList.remove('sp-ab-on'); setAnim(b, null);
    l.classList.remove('sp-ab-hidden'); setAnim(l, 'sp-ab-out');
    later(function(){ setAnim(l, null); l.classList.add('sp-ab-hidden'); }, OUT_MS);
    later(function(){ b.classList.add('sp-ab-on'); setAnim(b, 'sp-ab-pop'); }, IN_AT);
    later(function(){ setAnim(b, null); wave.to(1, 700); }, IN_AT + POP_MS);
  }
  function aidaUndock(){
    if (aida.state !== 'docked') return;
    var l = launcherBtn(), b = aida.badge;
    cancelSteps();
    aida.state = 'home';
    if (aida.follow){ cancelAnimationFrame(aida.follow); aida.follow = 0; }
    document.documentElement.classList.remove('sp-aida-dock');
    var shown = !!(b && b.classList.contains('sp-ab-on'));
    if (reduceMotion() || !l){
      if (b){ setAnim(b, null); b.classList.remove('sp-ab-on'); }
      wave.stop();
      if (l){ setAnim(l, null); l.classList.remove('sp-ab-hidden'); }
      return;
    }
    if (shown){ wave.to(0, 130); setAnim(b, 'sp-ab-out'); }
    later(function(){
      if (b){ setAnim(b, null); b.classList.remove('sp-ab-on'); }
      wave.stop();
      l.classList.remove('sp-ab-hidden'); setAnim(l, 'sp-ab-pop');
    }, shown ? BACK_OUT_MS : 0);
    later(function(){ setAnim(l, null); }, (shown ? BACK_OUT_MS : 0) + POP_MS);
  }

  // Scroll the open row into view when it's partly off screen: its box cut by
  // every scrolling ancestor and by the window.
  function fullyVisible(el){
    var r = el.getBoundingClientRect();
    var x1 = r.left, y1 = r.top, x2 = r.right, y2 = r.bottom;
    for (var p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement){
      var cs = getComputedStyle(p);
      if (/(auto|scroll|hidden|clip)/.test(cs.overflow + cs.overflowX + cs.overflowY)){
        var pr = p.getBoundingClientRect();
        x1 = Math.max(x1, pr.left); y1 = Math.max(y1, pr.top); x2 = Math.min(x2, pr.right); y2 = Math.min(y2, pr.bottom);
      }
    }
    y1 = Math.max(y1, 0); y2 = Math.min(y2, window.innerHeight);
    return y1 <= r.top + 1 && y2 >= r.bottom - 1;
  }
  // The dim + blur layer behind the panel.
  function backdropOf(ov){
    var b = ov.querySelector(':scope > .sp-backdrop');
    if (!b){
      b = document.createElement('div'); b.className = 'sp-backdrop'; b.setAttribute('aria-hidden', 'true');
      ov.insertBefore(b, ov.firstChild);
      // Stacked panel: its backdrop covers the panel underneath; a click
      // there goes back (forms with changes ask first).
      b.addEventListener('click', function(){ if (ov.classList.contains('sp-nested')) requestClose(ov); });
    }
    return b;
  }
  function activeRow(){
    var app = document.getElementById('main-app') || document.getElementById('main-screen') || document.body;
    var rows = app.querySelectorAll('.sp-row-active');
    for (var i = 0; i < rows.length; i++){ var r = rows[i].getBoundingClientRect(); if (r.width && r.height) return rows[i]; }
    return null;
  }
  // If the open row isn't fully on screen, scroll it into view (once per record).
  function ensureRowVisible(){
    if (!needScroll) return;
    var row = activeRow();
    if (!row) return;
    needScroll = false;
    if (!fullyVisible(row)){ try { row.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (e) {} }
  }

  // ── Record, highlight, previous / next ────────────────────────────────────
  function recordSel(){ return '[data-sp-key="' + esc(record.key) + '"]'; }
  function rowsFor(){
    if (!record) return null;
    var sel = recordSel(), idSel = sel + '[data-sp-id="' + esc(record.id) + '"]';
    var cont = (listEl && listEl.isConnected && listEl.querySelector(':scope > ' + idSel)) ? listEl : null;
    if (!cont){
      var app = document.getElementById('main-app') || document.body;
      var r = app.querySelector(idSel);
      cont = r ? r.parentElement : null;
    }
    if (!cont) return null;
    return Array.prototype.filter.call(cont.children, function(c){ return c.matches(sel + '[data-sp-id]'); });
  }
  function rowIndex(rows){
    if (!rows) return -1;
    for (var i = 0; i < rows.length; i++) if (rows[i].getAttribute('data-sp-id') === record.id) return i;
    return -1;
  }
  function sync(){
    syncQueued = false;
    document.querySelectorAll('.sp-row-active').forEach(function(r){ r.classList.remove('sp-row-active'); });
    if (current && record){
      document.querySelectorAll(recordSel() + '[data-sp-id="' + esc(record.id) + '"]').forEach(function(r){
        if (!r.closest('.modal-overlay')) r.classList.add('sp-row-active');
      });
    }
    panels.forEach(function(ov){
      var prev = ov.querySelector('.sp-prev'), next = ov.querySelector('.sp-next'), sep = ov.querySelector('.sp-nav-sep');
      if (!prev || !next) return;
      var rows = (ov === current) ? rowsFor() : null, i = rowIndex(rows), show = i >= 0 && rows.length > 1;
      prev.style.display = next.style.display = show ? '' : 'none';
      if (sep) sep.style.display = show ? '' : 'none';
      prev.disabled = !show || i <= 0;
      next.disabled = !show || i >= rows.length - 1;
    });
    if (current) ensureRowVisible();
  }
  // Next frame, or 60ms if frames are paused (hidden tab) — whichever is first.
  function soon(fn){
    var done = false, run = function(){ if (!done){ done = true; fn(); } };
    requestAnimationFrame(run); setTimeout(run, 60);
  }
  function queueSync(){ if (!syncQueued){ syncQueued = true; soon(sync); } }
  function setRecord(key, id){
    var next = (key != null && id != null) ? { key: String(key), id: String(id) } : null;
    if (next && (!record || record.key !== next.key || record.id !== next.id)) needScroll = true;
    record = next;
    queueSync();
  }
  function nav(dir){
    var rows = rowsFor(), i = rowIndex(rows);
    if (i < 0) return;
    var r = rows[i + dir];
    if (!r) return;
    listEl = r.parentElement;
    navigating = true;
    try { r.click(); } finally { navigating = false; }
    try { r.scrollIntoView({ block: 'nearest' }); } catch (e) {}
  }

  // ── Open / close tracking ─────────────────────────────────────────────────
  // Panels form a stack. A panel opened while another is still open (a form
  // opened from inside a panel, e.g. "+ Add …" in a form) slides in on top of
  // it, a little narrower, with "← Back"; closing it returns to the one
  // underneath with its data kept. A panel opened as the previous one closes
  // (details → edit form) replaces it instead.
  var stack = [];
  function depth(ov){ var i = stack.indexOf(ov); return i < 0 ? 0 : i; }
  function paintDepth(ov){
    var d = depth(ov);
    ov.style.zIndex = d ? String(190 + d * 3) : '';
    ov.classList.toggle('sp-nested', d > 0);
    var head = ov.querySelector(HEAD), back = head && head.querySelector(':scope > .sp-back');
    if (d > 0 && head && !back){
      back = document.createElement('button');
      back.type = 'button'; back.className = 'sp-back';
      back.innerHTML = '<span aria-hidden="true">\u2190</span> Back';
      back.setAttribute('aria-label', 'Back');
      back.addEventListener('click', function(e){ e.stopPropagation(); requestClose(ov); });
      head.insertBefore(back, head.firstChild);
    }
    if (back) back.hidden = !(d > 0);
  }
  function onOpen(ov){
    var below = stack.filter(function(p){ return p !== ov && isOpen(p); });
    var replacing = panels.some(function(p){ return p !== ov && p._spOpen && !isOpen(p); });
    stack = below.concat([ov]);
    // Switching panel to panel (details → edit form): no second slide-in.
    ov.classList.toggle('sp-noanim', !below.length && (replacing || performance.now() - lastCloseAt < 80));
    current = ov;
    paintDepth(ov);
    backdropOf(ov);
    addTools(ov);
    paintExpand(ov);
    aidaDock();
    if (isForm(ov)){ markClean(ov); ov._spTouched = false; }
    if (!bodyObs){
      bodyObs = new MutationObserver(queueSync);
      bodyObs.observe(document.body, { childList: true, subtree: true });
    }
    queueSync();
  }
  function onClose(ov){
    lastCloseAt = performance.now();
    ov.classList.remove('sp-noanim');
    ov.classList.toggle('sp-wide', !!ov._spWideDefault);
    paintExpand(ov);
    ov._spSnap = null;
    var i = stack.indexOf(ov);
    if (i >= 0){
      var above = stack.slice(i + 1);
      stack = stack.slice(0, i);
      above.forEach(closeEl);            // a form opened from this panel goes with it
    }
    paintDepth(ov);
    if (current === ov){
      current = stack.length ? stack[stack.length - 1] : null;
      if (current) aidaDock();           // back to the panel underneath
    }
    (hooks[ov.id] || []).forEach(function(fn){ try { fn(); } catch (e) { console.error(e); } });
    // If no other panel took over, forget the record and stop watching the page.
    setTimeout(function(){
      if (current) return;
      aidaUndock();   // no other panel took over (details → edit form keeps the badge)
      record = null; listEl = null; needScroll = false;
      if (bodyObs){ bodyObs.disconnect(); bodyObs = null; }
      sync();
    }, 0);
  }
  var classObs = new MutationObserver(function(recs){
    recs.forEach(function(r){
      var ov = r.target, open = isOpen(ov);
      if (open && !ov._spOpen){ ov._spOpen = true; onOpen(ov); }
      else if (!open && ov._spOpen){ ov._spOpen = false; onClose(ov); }
    });
  });

  function register(x){
    var ov = byId(x);
    if (!ov || ov._spReg) return;
    ov._spReg = true;
    ov._spWideDefault = ov.classList.contains('sp-wide');
    if (!ov.classList.contains('sp')) ov.classList.add('sp');
    panels.push(ov);
    classObs.observe(ov, { attributes: true, attributeFilter: ['class'] });
    backdropOf(ov);
    // Values a form fills in after it opens (lists loaded from the server, an
    // edit's saved values) are not changes: the snapshot is retaken at the
    // person's first click or key press in the panel.
    function touch(e){
      if (!e.isTrusted || ov._spTouched || !isForm(ov) || !isOpen(ov)) return;
      if (e.target.closest && e.target.closest(HEAD_CLOSE + ',.sp-back')) return;
      ov._spSnap = formState(ov); ov._spTouched = true;
    }
    ov.addEventListener('pointerdown', touch, true);
    ov.addEventListener('keydown', touch, true);
    var hx = ov.querySelector(HEAD_CLOSE), h = hx && (hx.getAttribute('onclick') || '').replace(/\s|;$/g, '');
    if (h && h !== "closeModal('" + ov.id + "')" && h !== 'closeModal("' + ov.id + '")' && typeof hx.onclick === 'function')
      ov._spCancel = function(){ hx.onclick.call(hx); };
    // × goes through requestClose, so forms with changes ask first.
    ov.addEventListener('click', function(e){
      var x = e.target.closest && e.target.closest(HEAD_CLOSE);
      if (x && x.closest('.modal-overlay') === ov){ e.preventDefault(); e.stopPropagation(); requestClose(ov); }
    }, true);
    if (isOpen(ov)){ ov._spOpen = true; onOpen(ov); }
  }
  function onClose_(id, fn){ (hooks[id] = hooks[id] || []).push(fn); }

  // ── openPanel(): the ONE way a form or details view opens ─────────────────
  //   openPanel('crm-lead-modal')                 details / form already marked up
  //   openPanel(el, {form:true, wide:true})       form with line items (~960px)
  // It turns the .modal-overlay into a right-side panel (if it isn't one yet)
  // and opens it. Closing: × / Esc / Cancel → ogPanel.requestClose(id);
  // after a save → closeModal(id) as before.
  function openPanel(x, opts){
    var ov = byId(x);
    if (!ov){ console.warn('[openPanel] no element', x); return null; }
    opts = opts || {};
    if (opts.form) ov.setAttribute('data-sp-form', '');
    if (opts.wide && !ov._spReg) ov.classList.add('sp-wide');
    register(ov);
    if (ov.style.display === 'none') ov.style.display = '';
    ov.classList.add('open');
    return ov;
  }
  // Anything else that opens as a centred pop-up gets a warning. Allowed:
  // confirmations / alerts / viewers marked data-sp-centred, and "Discard changes?".
  var warnObs = new MutationObserver(function(recs){
    recs.forEach(function(r){
      var el = r.target;
      if (!el.classList || !el.classList.contains('modal-overlay') || !el.classList.contains('open')) return;
      if (el.classList.contains('sp') || el.id === 'sp-discard-modal' || el.hasAttribute('data-sp-centred') || el._spWarned) return;
      el._spWarned = true;
      console.warn('[panel] "#' + (el.id || el.className) + '" opened as a centred pop-up. Forms open with openPanel(); only confirmations, alerts and viewers stay centred (mark them data-sp-centred="why").');
    });
  });
  warnObs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'], subtree: true });

  // ── Page-wide listeners ───────────────────────────────────────────────────
  // While a panel is open the app behind it (list, sidebar, top bar) is
  // blurred: a click there closes the panel (forms with changes ask first) and
  // never reaches what's underneath.
  // Pop-ups, toasts, dropdown lists, help and AIDA live outside #main-app and
  // are not affected.
  function inApp(t){
    if (!t || !t.closest || !t.isConnected) return false;
    if (t.closest('.modal-overlay')) return false;
    var app = document.getElementById('main-app') || document.getElementById('main-screen');
    return app ? app.contains(t) : false;
  }
  function blocked(e){
    if (!current || navigating) return false;
    var t = e.target;
    if (!inApp(t)) return false;
    if (document.querySelector('.modal-overlay.open:not(.sp)')) return false;
    return true;
  }
  document.addEventListener('click', function(e){
    // Remember which list a row was opened from (its order = ↑/↓ order).
    var row = !current && e.target.closest && e.target.closest('[data-sp-id]');
    if (row) listEl = row.parentElement;
    if (!blocked(e)) return;
    e.preventDefault(); e.stopPropagation();
    requestClose(current);
  }, true);
  // Stop the press too, so nothing behind gets focus or opens (selects, menus).
  document.addEventListener('mousedown', function(e){
    if (blocked(e)){ e.preventDefault(); e.stopPropagation(); }
  }, true);
  window.addEventListener('resize', function(){ if (current) placeBadge(false); });

  document.addEventListener('keydown', function(e){
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    if (discardOpen()){ e.preventDefault(); hideDiscard(); return; }
    if (!current) return;
    if (document.querySelector('.modal-overlay.open:not(.sp)')) return;   // a pop-up is on top
    e.preventDefault();
    requestClose(current);
  });

  function init(){ document.querySelectorAll('.modal-overlay.sp').forEach(register); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();

  window.openPanel = openPanel;
  window.ogPanel = {
    register: register,
    requestClose: requestClose,
    setRecord: setRecord,
    open: openPanel,
    markClean: markClean,
    isDirty: isDirty,
    onClose: onClose_,
    current: function(){ return current; }
  };
})();
