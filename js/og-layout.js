/* ── Layout helpers for the size scale in css/og-scale.css ─────────────────
   Look only: nothing here changes what a button does.
   1. Phones (<768px): the top bar keeps the menu button, the title, the theme
      switch and the "+" button; the other top-bar items move into a "⋯" menu
      (the same elements, moved, so their ids and clicks are unchanged) and
      move back when the screen is wider again.
   2. Tablets and phones (<1024px): the sidebar is a drawer, so its
      "collapsed" (icons only) state is set aside there and put back on
      wider screens. The saved choice in localStorage is not touched.
   3. Table cells cut off with "…" get their full text as a hover tooltip. */
(function(){
  if(window.__ogLayout) return; window.__ogLayout=true;
  var phoneMq=window.matchMedia('(max-width:767px)');
  var drawerMq=window.matchMedia('(max-width:1023px)');

  // ── 1. "⋯" menu ──
  var KEEP={'theme-toggle':1,'new-bug-btn':1,'excel-import-input':1};
  var more=null, menu=null, moved=[];
  function build(){
    var right=document.querySelector('.topbar .topbar-right');
    if(!right||more) return right;
    more=document.createElement('div'); more.className='tb-more';
    more.innerHTML='<button type="button" class="tb-more-btn" aria-label="More" aria-haspopup="true" aria-expanded="false" title="More">⋯</button><div class="tb-more-menu" role="menu"></div>';
    menu=more.querySelector('.tb-more-menu');
    var btn=more.querySelector('.tb-more-btn');
    btn.addEventListener('click',function(e){ e.stopPropagation(); setOpen(!more.classList.contains('open')); });
    // A choice inside the menu closes it (selects close on change).
    menu.addEventListener('click',function(e){ if(e.target.closest('button')) setOpen(false); });
    menu.addEventListener('change',function(){ setOpen(false); });
    document.addEventListener('click',function(e){ if(more.classList.contains('open')&&!more.contains(e.target)) setOpen(false); });
    document.addEventListener('keydown',function(e){ if(e.key==='Escape') setOpen(false); });
    right.insertBefore(more,document.getElementById('theme-toggle')||right.firstChild);
    // Show "⋯" only while something in it is visible (roles hide some items).
    new MutationObserver(refresh).observe(right,{subtree:true,attributes:true,attributeFilter:['style','class']});
    return right;
  }
  function setOpen(o){ if(!more) return; more.classList.toggle('open',o); more.querySelector('.tb-more-btn').setAttribute('aria-expanded',o?'true':'false'); }
  function visible(el){ return el.style.display!=='none'&&!el.hidden; }
  function refresh(){
    if(!more) return;
    var any=moved.some(function(m){ return visible(m.el); });
    if(more.classList.contains('has-items')!==any) more.classList.toggle('has-items',any);
  }
  function placeTopbar(){
    var right=build(); if(!right) return;
    if(phoneMq.matches){
      if(moved.length) return;
      Array.prototype.slice.call(right.children).forEach(function(el){
        if(el===more||KEEP[el.id]) return;
        var ph=document.createComment('tb-slot'); right.insertBefore(ph,el);
        moved.push({el:el,ph:ph}); menu.appendChild(el);
      });
    } else {
      moved.forEach(function(m){ m.ph.parentNode.insertBefore(m.el,m.ph); m.ph.remove(); });
      moved=[]; setOpen(false);
    }
    refresh();
  }

  // ── 2. No icons-only sidebar inside the drawer ──
  var sb=null, setting=false;
  function placeSidebar(){
    sb=sb||document.getElementById('sidebar'); if(!sb) return;
    setting=true;
    if(drawerMq.matches){ if(sb.classList.contains('collapsed')){ sb.classList.remove('collapsed'); sb.dataset.ogCollapsed='1'; } }
    else if(sb.dataset.ogCollapsed==='1'){ delete sb.dataset.ogCollapsed; sb.classList.add('collapsed'); }
    setting=false;
  }
  function watchSidebar(){
    sb=document.getElementById('sidebar'); if(!sb) return;
    new MutationObserver(function(){ if(!setting&&drawerMq.matches&&sb.classList.contains('collapsed')) placeSidebar(); })
      .observe(sb,{attributes:true,attributeFilter:['class']});
  }

  // ── 3. Full text for cells cut off with "…" ──
  document.addEventListener('mouseover',function(e){
    var t=e.target; if(!t||!t.closest) return;
    var cell=t.closest('td,th,.stat-card .label,.stat-card .value'); if(!cell||cell.hasAttribute('title')) return;
    var el=t.closest('td>div')||cell;
    if(el.scrollWidth>el.clientWidth+1){ var txt=(el.innerText||el.textContent||'').trim(); if(txt) el.setAttribute('title',txt); }
  },true);

  function init(){ placeTopbar(); placeSidebar(); watchSidebar(); }
  function on(mq,fn){ mq.addEventListener?mq.addEventListener('change',fn):mq.addListener(fn); }
  on(phoneMq,placeTopbar); on(drawerMq,placeSidebar);
  if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',init); else init();
})();
