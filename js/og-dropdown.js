/* ── Dropdowns: shared open-state helper (see css/og-dropdown.css) ──────────
   1. Native <select>: adds .og-dd-open while its list is open (mouse or
      keyboard), so the chevron can point up; removed when a value is chosen,
      on Escape/Enter/Tab, or when the select loses focus.
   2. Custom pickers: any element with class "og-dd-panel" is an options
      panel. Its field is the element named by data-dd-field (an id), or else
      the input/button just before it. Whenever the panel has visible
      ".og-dd-opt" options it gets .open, and so does its field (which also
      gets .og-dd-field). The option whose data-id matches the picker's hidden
      input (the hidden input just before the field) gets .selected.
      This runs automatically for every panel, now and in the future. */
(function(){
  if(window.__ogDropdown) return;
  window.__ogDropdown=true;

  // ── 1. Native selects ──
  function isSelect(el){ return !!el&&el.tagName==='SELECT'&&!el.multiple; }
  document.addEventListener('mousedown',function(e){
    var s=e.target&&e.target.closest?e.target.closest('select'):null;
    if(isSelect(s)&&!s.disabled) s.classList.toggle('og-dd-open');
  },true);
  function closeSelect(e){ if(isSelect(e.target)) e.target.classList.remove('og-dd-open'); }
  document.addEventListener('change',closeSelect,true);
  document.addEventListener('focusout',closeSelect,true);
  document.addEventListener('keydown',function(e){
    var s=e.target; if(!isSelect(s)) return;
    if(e.key==='Escape'||e.key==='Enter'||e.key==='Tab') s.classList.remove('og-dd-open');
    else if(e.key==='F4'||(e.altKey&&(e.key==='ArrowDown'||e.key==='ArrowUp'))) s.classList.toggle('og-dd-open');
    else if(e.key===' ') s.classList.add('og-dd-open');
  },true);

  // ── 2. Custom pickers ──
  function fieldOf(panel){
    var id=panel.getAttribute('data-dd-field');
    if(id) return document.getElementById(id);
    var prev=panel.previousElementSibling;
    while(prev&&prev.tagName==='INPUT'&&prev.type==='hidden') prev=prev.previousElementSibling;
    return prev&&(prev.tagName==='INPUT'||prev.tagName==='BUTTON')?prev:null;
  }
  function hiddenOf(field){
    var p=field&&field.previousElementSibling;
    return p&&p.tagName==='INPUT'&&p.type==='hidden'?p:null;
  }
  function isVisible(el){
    if(el.hidden) return false;
    var cs=window.getComputedStyle(el);
    return cs.display!=='none'&&cs.visibility!=='hidden';
  }
  function sync(panel){
    if(!panel||!panel.isConnected) return;
    var field=fieldOf(panel);
    var open=isVisible(panel)&&!!panel.querySelector('.og-dd-opt');
    panel.classList.toggle('open',open);
    if(field){
      field.classList.add('og-dd-field');
      field.classList.toggle('open',open);
      if(field.tagName==='INPUT') field.setAttribute('aria-expanded',open?'true':'false');
      var hid=hiddenOf(field), val=hid?hid.value:'';
      if(open&&val){
        var opts=panel.querySelectorAll('.og-dd-opt[data-id]');
        for(var i=0;i<opts.length;i++) opts[i].classList.toggle('selected',opts[i].getAttribute('data-id')===val);
      }
    }
  }
  var pending=new Set(), scheduled=false;
  function queue(panel){
    pending.add(panel);
    if(scheduled) return;
    scheduled=true;
    Promise.resolve().then(function(){
      scheduled=false;
      var list=Array.from(pending); pending.clear();
      list.forEach(sync);
    });
  }
  function panelFor(node){
    var el=node&&(node.nodeType===1?node:node.parentElement);
    return el&&el.closest?el.closest('.og-dd-panel'):null;
  }
  function start(){
    new MutationObserver(function(muts){
      for(var i=0;i<muts.length;i++){
        var m=muts[i], p=panelFor(m.target);
        if(p) queue(p);
        // A panel removed from a field (e.g. closed by clearing) is handled
        // above via its own childList change; a newly added panel syncs here.
        if(m.addedNodes) for(var j=0;j<m.addedNodes.length;j++){
          var n=m.addedNodes[j];
          if(n.nodeType===1){
            if(n.classList.contains('og-dd-panel')) queue(n);
            else if(n.querySelectorAll){ var inner=n.querySelectorAll('.og-dd-panel'); for(var k=0;k<inner.length;k++) queue(inner[k]); }
          }
        }
      }
    }).observe(document.documentElement,{subtree:true,childList:true,attributes:true,attributeFilter:['style','hidden']});
    document.querySelectorAll('.og-dd-panel').forEach(queue);
  }
  // Re-sync when focus leaves a picker field (the panel may stay rendered).
  document.addEventListener('focusin',function(e){
    var t=e.target; if(t&&t.classList&&t.classList.contains('og-dd-field')){
      var panels=document.querySelectorAll('.og-dd-panel'); for(var i=0;i<panels.length;i++) if(fieldOf(panels[i])===t) queue(panels[i]);
    }
  },true);
  window.ogDdSync=sync; // manual hook, e.g. after changing a panel without DOM mutations
  if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',start); else start();
})();
