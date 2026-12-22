/* ============================================================================
   Master Admin — reusable UI pieces (only masteradmin.html loads this file)
   ----------------------------------------------------------------------------
   MaTable    search, sort and pagination for a table the page already renders.
              The page keeps writing rows into the <tbody> exactly as before;
              this watches the <tbody> and re-applies search / sort / page
              whenever the rows change. Nothing is fetched.
                MaTable.register('companies-tbody', {search:'ma-project-search', pageSize:10, onCount:fn})
                MaTable.refresh(id) · MaTable.setQuery(id, text)
              Sortable columns: <th data-sort="text|num|date">. A cell can give
              its own sort value with data-sort="…"; a row its own search text
              with data-search="…".
   maConfirm  centred "Are you sure?" dialog → Promise<boolean>.
                maConfirm({title, message, confirmText, danger:true})
   MaMenu     a button that opens a popover (profile menu): Esc / outside
              click closes, focus returns to the button.
   ============================================================================ */
(function(){
  'use strict';

  var SORT_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 15 6-6 6 6"/></svg>';
  function $(id){ return typeof id === 'string' ? document.getElementById(id) : id; }
  function emptyHtml(icon, title, text){
    if (typeof window.maEmpty === 'function') return window.maEmpty(icon, title, text);
    return '<div class="ma-empty"><div class="ma-empty-title">' + title + '</div><div class="ma-empty-text">' + text + '</div></div>';
  }
  function escHtml(s){ return String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }

  // ── MaTable ──────────────────────────────────────────────────────────────
  var tables = {};
  function dataRows(tb){
    return Array.prototype.filter.call(tb.rows, function(r){ return !r.classList.contains('ma-state-row'); });
  }
  function cellValue(row, col, type){
    var c = row.cells[col];
    if (!c) return type === 'text' ? '' : 0;
    var v = c.hasAttribute('data-sort') ? c.getAttribute('data-sort') : c.textContent.trim();
    if (type === 'num'){ var n = parseFloat(v); return isNaN(n) ? -Infinity : n; }
    if (type === 'date'){ var d = Date.parse(v); return isNaN(d) ? -Infinity : d; }
    return String(v).toLowerCase();
  }
  function colCount(t){
    var head = t.table.tHead && t.table.tHead.rows[0];
    return head ? head.cells.length : 1;
  }

  function apply(t){
    var tb = t.tb;
    t.obs.disconnect();
    try {
      var rows = dataRows(tb);
      // Fresh rows from a re-render: remember their original order.
      if (rows.some(function(r){ return r._maIdx == null; })) rows.forEach(function(r, i){ r._maIdx = i; });

      // sort
      var ordered = rows.slice();
      if (t.sortCol != null && t.dir){
        var type = t.sortType, col = t.sortCol, dir = t.dir;
        ordered.sort(function(a, b){
          var x = cellValue(a, col, type), y = cellValue(b, col, type);
          if (x < y) return -dir; if (x > y) return dir;
          return a._maIdx - b._maIdx;
        });
      } else {
        ordered.sort(function(a, b){ return a._maIdx - b._maIdx; });
      }
      var moved = ordered.some(function(r, i){ return rows[i] !== r; });
      if (moved) ordered.forEach(function(r){ tb.appendChild(r); });

      // search
      var q = t.q.trim().toLowerCase();
      var matched = ordered.filter(function(r){
        if (!q) return true;
        return (r.getAttribute('data-search') || r.textContent).toLowerCase().indexOf(q) !== -1;
      });

      // paginate
      var size = t.pageSize, pages = Math.max(1, Math.ceil(matched.length / size));
      if (t.page > pages - 1) t.page = pages - 1;
      if (t.page < 0) t.page = 0;
      var from = t.page * size, to = from + size;
      var onPage = new Set(matched.slice(from, to));
      ordered.forEach(function(r){ r.classList.toggle('ma-row-hidden', !onPage.has(r)); });

      // "no matches" row
      var none = tb.querySelector('tr.ma-nomatch');
      if (rows.length && q && !matched.length){
        if (!none){ none = document.createElement('tr'); none.className = 'ma-state-row ma-nomatch'; tb.appendChild(none); }
        none.innerHTML = '<td colspan="' + colCount(t) + '">' + emptyHtml('search', 'No matches', 'Nothing matches “' + escHtml(t.q.trim()) + '”.') + '</td>';
      } else if (none){ none.remove(); }

      // pager
      if (t.pager){
        var show = matched.length > size;
        t.pager.hidden = !show;
        if (show){
          t.pager.querySelector('.ma-pager-info').textContent = 'Showing ' + (from + 1) + '–' + Math.min(to, matched.length) + ' of ' + matched.length;
          t.pager.querySelector('.ma-pager-page').textContent = 'Page ' + (t.page + 1) + ' of ' + pages;
          t.pager.querySelector('[data-pg="prev"]').disabled = t.page === 0;
          t.pager.querySelector('[data-pg="next"]').disabled = t.page >= pages - 1;
        }
      }
      if (typeof t.onCount === 'function') t.onCount(rows.length, matched.length, q);
    } finally {
      t.obs.observe(tb, { childList: true });
    }
  }

  function paintSort(t){
    t.heads.forEach(function(th){
      var on = t.sortCol === th.cellIndex && t.dir;
      th.setAttribute('aria-sort', on ? (t.dir > 0 ? 'ascending' : 'descending') : 'none');
    });
  }

  function register(id, opts){
    var tb = $(id);
    if (!tb || tables[id]) return tables[id];
    opts = opts || {};
    var t = tables[id] = {
      tb: tb, table: tb.closest('table'), q: '', page: 0, sortCol: null, sortType: 'text', dir: 0,
      pageSize: opts.pageSize || 10, onCount: opts.onCount, heads: [], pager: null
    };
    // sortable headers
    t.table.querySelectorAll('thead th[data-sort]').forEach(function(th){
      var label = th.innerHTML;
      th.innerHTML = '<button type="button">' + label + '<span class="ma-sort-ic">' + SORT_ICON + '</span></button>';
      th.setAttribute('aria-sort', 'none');
      th.firstChild.addEventListener('click', function(){
        var col = th.cellIndex;
        if (t.sortCol !== col){ t.sortCol = col; t.sortType = th.getAttribute('data-sort') || 'text'; t.dir = 1; }
        else t.dir = t.dir === 1 ? -1 : t.dir === -1 ? 0 : 1;   // asc → desc → original order
        t.page = 0; paintSort(t); apply(t);
      });
      t.heads.push(th);
    });
    // search box
    if (opts.search){
      var input = $(opts.search);
      if (input){
        t.input = input;
        input.addEventListener('input', function(){ t.q = input.value; t.page = 0; apply(t); });
      }
    }
    // pager, right after the table's scroll box
    var wrap = t.table.closest('.ma-table-wrap') || t.table;
    var pg = document.createElement('div');
    pg.className = 'ma-pager'; pg.hidden = true;
    pg.innerHTML = '<span class="ma-pager-info" aria-live="polite"></span><div class="ma-pager-btns">' +
      '<button type="button" class="ma-btn ma-btn-secondary ma-btn-xs" data-pg="prev" aria-label="Previous page">Previous</button>' +
      '<span class="ma-pager-page"></span>' +
      '<button type="button" class="ma-btn ma-btn-secondary ma-btn-xs" data-pg="next" aria-label="Next page">Next</button></div>';
    pg.addEventListener('click', function(e){
      var b = e.target.closest('[data-pg]'); if (!b || b.disabled) return;
      t.page += b.getAttribute('data-pg') === 'next' ? 1 : -1; apply(t);
      try { t.table.closest('.ma-table-card').scrollIntoView({ block: 'nearest' }); } catch (err) {}
    });
    wrap.parentNode.insertBefore(pg, wrap.nextSibling);
    t.pager = pg;
    t.obs = new MutationObserver(function(){ apply(t); });
    apply(t);
    return t;
  }

  window.MaTable = {
    register: register,
    refresh: function(id){ var t = tables[id]; if (t) apply(t); },
    setQuery: function(id, text){
      var t = tables[id]; if (!t) return;
      t.q = text || ''; t.page = 0;
      if (t.input) t.input.value = t.q;
      apply(t);
    },
    query: function(id){ var t = tables[id]; return t ? t.q : ''; }
  };

  // ── maConfirm ────────────────────────────────────────────────────────────
  var cf = null, cfDone = null, cfReturn = null;
  function confirmEl(){
    if (cf) return cf;
    cf = document.createElement('div');
    cf.className = 'modal-overlay'; cf.id = 'ma-confirm'; cf.setAttribute('data-sp-centred', 'confirmation');
    cf.setAttribute('role', 'alertdialog'); cf.setAttribute('aria-modal', 'true');
    cf.setAttribute('aria-labelledby', 'ma-confirm-title'); cf.setAttribute('aria-describedby', 'ma-confirm-msg');
    cf.innerHTML = '<div class="modal">' +
      '<div class="modal-header"><h2 id="ma-confirm-title"></h2></div>' +
      '<div class="modal-body"><p id="ma-confirm-msg"></p></div>' +
      '<div class="modal-footer"><button type="button" class="ma-btn ma-btn-secondary" data-cf="no"></button>' +
      '<button type="button" class="ma-btn" data-cf="yes"></button></div></div>';
    cf.addEventListener('click', function(e){
      var b = e.target.closest('[data-cf]');
      if (b) finish(b.getAttribute('data-cf') === 'yes');
      else if (e.target === cf) finish(false);
    });
    cf.addEventListener('keydown', function(e){
      if (e.key === 'Escape'){ e.preventDefault(); e.stopPropagation(); finish(false); return; }
      if (e.key === 'Tab'){   // keep focus on the two buttons
        var bs = cf.querySelectorAll('[data-cf]'), first = bs[0], last = bs[bs.length - 1];
        if (e.shiftKey && document.activeElement === first){ e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last){ e.preventDefault(); first.focus(); }
      }
    });
    document.body.appendChild(cf);
    return cf;
  }
  function finish(ok){
    if (!cf || !cf.classList.contains('open')) return;
    cf.classList.remove('open');
    var done = cfDone; cfDone = null;
    if (cfReturn && cfReturn.isConnected) try { cfReturn.focus(); } catch (e) {}
    cfReturn = null;
    if (done) done(!!ok);
  }
  window.maConfirm = function(o){
    o = o || {};
    var el = confirmEl();
    if (cfDone) finish(false);
    el.querySelector('#ma-confirm-title').textContent = o.title || 'Are you sure?';
    var msg = el.querySelector('#ma-confirm-msg');
    msg.textContent = o.message || '';
    msg.style.whiteSpace = 'pre-line';
    var yes = el.querySelector('[data-cf="yes"]'), no = el.querySelector('[data-cf="no"]');
    yes.textContent = o.confirmText || 'Confirm';
    no.textContent = o.cancelText || 'Cancel';
    yes.className = 'ma-btn ' + (o.danger === false ? 'ma-btn-primary' : 'ma-btn-danger-solid');
    cfReturn = document.activeElement;
    el.classList.add('open');
    setTimeout(function(){ (o.danger === false ? yes : no).focus(); }, 0);
    return new Promise(function(res){ cfDone = res; });
  };

  // ── MaMenu (popover) ─────────────────────────────────────────────────────
  var openMenu = null;
  function closeMenu(focusBtn){
    if (!openMenu) return;
    var m = openMenu; openMenu = null;
    m.menu.hidden = true;
    m.btn.setAttribute('aria-expanded', 'false');
    if (focusBtn) m.btn.focus();
  }
  window.MaMenu = {
    bind: function(btnId, menuId){
      var btn = $(btnId), menu = $(menuId);
      if (!btn || !menu) return;
      btn.setAttribute('aria-haspopup', 'true'); btn.setAttribute('aria-expanded', 'false');
      btn.addEventListener('click', function(e){
        e.stopPropagation();
        if (openMenu && openMenu.menu === menu){ closeMenu(false); return; }
        closeMenu(false);
        menu.hidden = false; btn.setAttribute('aria-expanded', 'true');
        openMenu = { btn: btn, menu: menu };
        var first = menu.querySelector('button,a'); if (first) first.focus();
      });
      menu.addEventListener('keydown', function(e){
        var items = Array.prototype.slice.call(menu.querySelectorAll('button,a'));
        var i = items.indexOf(document.activeElement);
        if (e.key === 'ArrowDown'){ e.preventDefault(); items[(i + 1) % items.length].focus(); }
        else if (e.key === 'ArrowUp'){ e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
      });
      menu.addEventListener('click', function(e){ if (e.target.closest('button,a')) closeMenu(false); });
    },
    close: closeMenu
  };
  document.addEventListener('click', function(e){ if (openMenu && !openMenu.menu.contains(e.target)) closeMenu(false); });
  document.addEventListener('keydown', function(e){
    if (e.key === 'Escape' && openMenu){ e.preventDefault(); closeMenu(true); }
  });
})();
