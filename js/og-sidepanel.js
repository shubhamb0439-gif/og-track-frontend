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
    return !!(ov && isForm(ov) && isOpen(ov) && ov._spSnap != null && formState(ov) !== ov._spSnap);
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
        '<div class="modal-body"><p style="margin:0;font-size:13.5px;line-height:1.55;color:var(--g2)">You have unsaved changes. If you close now, they\u2019ll be lost.</p></div>' +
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
  function toggleWide(ov){ ov.classList.toggle('sp-wide'); paintExpand(ov); placeAida(); }

  // ── AIDA button: a badge in the centre of the panel header ────────────────
  // The floating AIDA button stays where it is in the page (so its click,
  // tooltip and chat keep working); while a panel is open it is moved onto
  // the middle of the panel header with the CSS `translate` and `scale`
  // properties and restyled as a round badge (og-sidepanel.css). The header
  // keeps that middle clear: the title stops short of it with "…" and the
  // header buttons stay right.
  var AIDA_BADGE = 40;
  function panelWidth(ov){
    var vw = window.innerWidth;
    if (vw <= 768) return vw;
    return Math.round(ov.classList.contains('sp-wide') ? Math.min(960, vw * 0.9) : Math.min(640, vw));
  }
  function placeAida(){
    var root = document.documentElement;
    var modal = current && current.querySelector(':scope > .modal');
    var hd = modal && (modal.querySelector(':scope > .modal-header') || modal.querySelector(':scope > .modal-hdr'));
    if (!hd){ root.classList.remove('sp-aida-dock'); return; }
    // Measured like position:fixed does (without scrollbars).
    var vw = root.clientWidth || window.innerWidth, vh = root.clientHeight || window.innerHeight;
    // Where the header's centre will be once the panel has finished sliding
    // in / changing width: the panel is right-aligned at its target width.
    var pw = Math.min(panelWidth(current), vw);
    var bl = parseFloat(getComputedStyle(modal).borderLeftWidth) || 0;
    var hr = hd.getBoundingClientRect();
    var cx = vw - (pw - bl) / 2, cy = hr.top + hr.height / 2;
    var btn = document.getElementById('aida-launcher-btn');
    if (btn && btn.offsetWidth){
      var cs = getComputedStyle(btn), w = btn.offsetWidth, h = btn.offsetHeight;
      var homeX = vw - (parseFloat(cs.right) || 0) - w / 2;
      var homeY = vh - (parseFloat(cs.bottom) || 0) - h / 2;
      root.style.setProperty('--sp-aida-x', Math.round(cx - homeX) + 'px');
      root.style.setProperty('--sp-aida-y', Math.round(cy - homeY) + 'px');
      root.style.setProperty('--sp-aida-s', (AIDA_BADGE / w).toFixed(4));
    }
    root.classList.add('sp-aida-dock');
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
  function onOpen(ov){
    var others = panels.filter(function(p){ return p !== ov && p._spOpen; });
    // Switching panel to panel (details → edit form): no second slide-in.
    ov.classList.toggle('sp-noanim', others.length > 0 || performance.now() - lastCloseAt < 80);
    others.forEach(closeEl);
    current = ov;
    backdropOf(ov);
    addTools(ov);
    paintExpand(ov);
    placeAida();
    if (isForm(ov)) markClean(ov);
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
    if (current === ov) current = null;
    placeAida();
    (hooks[ov.id] || []).forEach(function(fn){ try { fn(); } catch (e) { console.error(e); } });
    // If no other panel took over, forget the record and stop watching the page.
    setTimeout(function(){
      if (current) return;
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
    // × goes through requestClose, so forms with changes ask first.
    ov.addEventListener('click', function(e){
      var x = e.target.closest && e.target.closest(HEAD_CLOSE);
      if (x && x.closest('.modal-overlay') === ov){ e.preventDefault(); e.stopPropagation(); requestClose(ov); }
    }, true);
    if (isOpen(ov)){ ov._spOpen = true; onOpen(ov); }
  }
  function onClose_(id, fn){ (hooks[id] = hooks[id] || []).push(fn); }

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
  window.addEventListener('resize', function(){ if (current) placeAida(); });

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

  window.ogPanel = {
    register: register,
    requestClose: requestClose,
    setRecord: setRecord,
    markClean: markClean,
    isDirty: isDirty,
    onClose: onClose_,
    current: function(){ return current; }
  };
})();
