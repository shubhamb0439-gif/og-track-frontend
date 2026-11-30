/* ============================================================================
   AidaMorph — the AIDA screen around the orb (styles: css/og-aida-morph.css)
   ----------------------------------------------------------------------------
   The orb itself shows listening / thinking / replying (js/og-aida-orb.js).
   This adds the reply cards ("quick drop-off"):
     • when AIDA starts replying the logo shrinks (~36 %) to the left edge of
       a card that opens around it in the centre, with the full reply text;
     • after ~1.5 s the card detaches and glides by itself to the next free
       side slot (right column, then top-left), 600 → 400 px, and the logo
       grows back in the centre — AIDA keeps speaking there;
     • Esc (wired by the page) stops her while she speaks;
     • pinned cards: drag (pointer) / arrow keys, Copy / Close, Escape or
       Delete closes; when every slot is taken new cards stack (12 px offset,
       max 4 levels) and covered cards blur; max 10, session only;
     • under 640 px: no dragging, the reply card is a bottom sheet.
   Also keeps the (optional) top-left wordmark + status pill and the
   "Show text / Voice only" switch.

     var m = AidaMorph.create({
       overlay,        // the AIDA screen root (#aida-overlay)
       anchor,         // element whose centre is the orb's centre (#orbitWrap);
                       //   the centre card opens inside it, behind the orb
       orbHost,        // element wrapping the orb button — shrunk / moved (#logoContainer)
       orbSizeEl,      // the orb button
       userKey(),      // → string, for the per-user reply-mode setting
       announce(text), // optional → aria-live announcement of a reply
       onStop(),       // m.stop() (Esc) → stop AIDA's audio
       topReserve,     // px kept free at the top (the top-right buttons), default 68
       showChrome      // false → no wordmark/status pill and no reply-mode switch
                       //         (replies are then always shown as text cards)
     });
     m.setState('responding');          // disconnected|connecting|idle|talking|thinking|responding|error
                                        // ('responding' = AIDA's audio is playing)
     var card = m.showReply(text,{audio:true}); // {el, setText, appendText, close}
                                        // audio:true → the card waits for her voice (≤ 8 s)
     m.stop();                          // Esc: onStop() while she speaks
     m.flush();                         // the centre card leaves now (Space pressed)
     m.clearCards();                    // logout / disconnect
     m.count(); m.clearAll();           // cards showing / fade them all out (the clear button)
                                        // + option onCardsChange(n): the count changed
     m.getReplyMode();                  // 'text' | 'voice'
     m.setBrandColor(hex);              // company colour (null = AIDA beige)
   ============================================================================ */
(function(){
  'use strict';

  var CARD={
    openW:600, pinW:400,
    logoX:-240, logoY:-6, logoScale:.36, // the logo inside the open card
    openMs:1500,      // the open card leaves after this
    margin:16, gap:16, right:24,
    stackStep:12, stackLevels:4, max:10, smallMax:640,
    audioWait:8000    // a card waiting for audio shows anyway after this
  };
  var STATUS={ disconnected:'Offline', connecting:'Connecting…', idle:'Ready', talking:'Listening',
               thinking:'Thinking', responding:'Speaking', error:"Didn't catch that" };

  function el(tag,cls,html){ var e=document.createElement(tag); if(cls) e.className=cls; if(html!=null) e.innerHTML=html; return e; }
  function reduced(){ return !!(window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches); }
  function clamp(v,a,b){ return Math.max(a,Math.min(b,v)); }
  function timeLabel(d){ try{ return d.toLocaleTimeString([], {hour:'numeric',minute:'2-digit'}).toLowerCase(); }catch(e){ return ''; } }
  var ICON={
    copy:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>',
    check:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"/></svg>',
    close:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    newtab:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>',
    expand:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 4h5v5"/><path d="M9 20H4v-5"/><path d="M20 4l-6 6"/><path d="M4 20l6-6"/></svg>',
    collapse:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 10h5"/><path d="M14 10V5"/><path d="M10 14H5"/><path d="M10 14v5"/><path d="M14 10l6-6"/><path d="M10 14l-6 6"/></svg>'
  };

  function create(o){
    var ov=o.overlay, anchor=o.anchor, orbHost=o.orbHost, orbSizeEl=o.orbSizeEl;
    var topReserve=o.topReserve||68;
    ov.classList.add('aida-morph-scope');

    // ── Chrome: wordmark + status, reply-mode switch ──────────────────────
    var brand=el('div','amx-brand');
    brand.innerHTML='<span class="amx-word">AIDA</span><span class="amx-status" data-s="disconnected"><i aria-hidden="true"></i><span class="amx-status-text">Offline</span></span>';
    var statusEl=brand.querySelector('.amx-status'), statusText=brand.querySelector('.amx-status-text');
    var modeSw=el('div','amx-mode');
    modeSw.setAttribute('role','radiogroup'); modeSw.setAttribute('aria-label','How AIDA replies');
    modeSw.innerHTML='<button type="button" role="radio" data-mode="text"><span aria-hidden="true">Aa</span> Show text</button>'+
                     '<button type="button" role="radio" data-mode="voice"><span aria-hidden="true">🔈</span> Voice only</button>';
    // Pinned cards live in their own layer: above the stage, under the
    // top-right buttons and under the Messages screen.
    var layer=el('div','amx-layer');
    ov.appendChild(layer);
    var chrome=o.showChrome!==false;
    if(chrome){ ov.appendChild(brand); ov.appendChild(modeSw); }

    function modeKey(){ var k=''; try{ k=o.userKey?String(o.userKey()||''):''; }catch(e){} return 'aida_reply_mode:'+(k||'anon'); }
    function readMode(){ if(!chrome) return 'text'; try{ return localStorage.getItem(modeKey())==='voice'?'voice':'text'; }catch(e){ return 'text'; } }
    var mode=readMode();
    function syncMode(){
      modeSw.querySelectorAll('button').forEach(function(b){
        var on=b.getAttribute('data-mode')===mode;
        b.setAttribute('aria-checked',on?'true':'false');
        b.tabIndex=on?0:-1;
        b.classList.toggle('is-on',on);
      });
    }
    function setMode(m,focus){
      mode=m==='voice'?'voice':'text';
      try{ localStorage.setItem(modeKey(),mode); }catch(e){}
      syncMode();
      if(focus) modeSw.querySelector('[data-mode="'+mode+'"]').focus();
    }
    modeSw.addEventListener('click',function(e){ var b=e.target.closest('button[data-mode]'); if(b) setMode(b.getAttribute('data-mode')); });
    modeSw.addEventListener('keydown',function(e){
      if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].indexOf(e.key)<0) return;
      e.preventDefault();
      setMode(mode==='text'?'voice':'text',true);
    });
    syncMode();

    orbHost.classList.add('amx-orb-host');
    function vw(){ return ov.clientWidth||window.innerWidth; }
    function vh(){ return ov.clientHeight||window.innerHeight; }
    function small(){ return vw()<CARD.smallMax; }
    function anchorCentre(){
      // The logo's resting centre (its shrink is a transform on orbHost,
      // inside the anchor, so this never moves with it).
      var a=anchor.getBoundingClientRect(), r=ov.getBoundingClientRect();
      return { x:a.left-r.left+a.width/2, y:a.top-r.top+a.height/2 };
    }

    var state='disconnected';
    function setStatus(s){
      statusEl.setAttribute('data-s',s);
      statusText.textContent=STATUS[s]||'';
    }

    // ── Reply cards ───────────────────────────────────────────────────────
    var active=null;   // the reply card in the centre (pending / open)
    var cards=[];      // pinned cards, oldest first
    var zTop=10;

    function buildCard(text){
      var c={ text:text||'', ts:new Date(), x:0, y:0, w:0, h:0, px:null, py:null,
              phase:'new', closed:false, slot:null, timers:[] };
      var root=el('div','amx-card');
      root.setAttribute('role','region'); root.setAttribute('aria-label','AIDA reply'); root.tabIndex=0;
      root.innerHTML=
        '<div class="amx-card-head"><span class="amx-card-label"><i class="amx-dot" aria-hidden="true"></i>AIDA<span class="amx-card-time"> · '+timeLabel(c.ts)+'</span></span>'+
        '<span class="amx-card-actions"><button type="button" class="amx-card-btn" data-act="copy" aria-label="Copy reply">'+ICON.copy+'</button>'+
        // Website replies only (.has-url-preview): open it in a new tab /
        // expand the card to use the site right here.
        '<button type="button" class="amx-card-btn amx-web-btn" data-act="newtab" aria-label="Open website in a new tab" title="Open in a new tab">'+ICON.newtab+'</button>'+
        '<button type="button" class="amx-card-btn amx-web-btn" data-act="expand" aria-label="Expand website" title="Expand">'+ICON.expand+'</button>'+
        '<button type="button" class="amx-card-btn" data-act="close" aria-label="Close reply">'+ICON.close+'</button></span></div>'+
        '<div class="amx-text"></div>'+
        '<div class="amx-media"></div>'+ // a website preview goes here (the page's appendAidaUrlPreview)
        // Resize handles on all four corners (shown on website cards).
        '<span class="amx-rz" data-corner="nw" aria-hidden="true"></span><span class="amx-rz" data-corner="ne" aria-hidden="true"></span>'+
        '<span class="amx-rz" data-corner="sw" aria-hidden="true"></span><span class="amx-rz" data-corner="se" aria-hidden="true"></span>';
      c.el=root; c.textEl=root.querySelector('.amx-text');
      [].forEach.call(root.querySelectorAll('.amx-rz'),function(h){
        h.addEventListener('pointerdown',function(e){ startResize(c,h.getAttribute('data-corner'),e); });
      });
      c.textEl.textContent=c.text;
      root.addEventListener('click',function(e){
        var b=e.target.closest('[data-act]'); if(!b) return;
        var act=b.getAttribute('data-act');
        if(act==='close') closeCard(c);
        else if(act==='newtab'){ var u=previewUrl(c); if(u) window.open(u,'_blank','noopener'); }
        else if(act==='expand') toggleExpand(c);
        else copyCard(c,b);
      });
      root.addEventListener('pointerdown',function(e){ onPointerDown(c,e); });
      root.addEventListener('keydown',function(e){ onCardKey(c,e); });
      return c;
    }
    function later(c,fn,ms){ var t=setTimeout(fn,ms); c.timers.push(t); return t; }
    function clearTimers(c){ c.timers.forEach(clearTimeout); c.timers=[]; }
    function copyCard(c,btn){
      var txt=c.textEl.innerText||c.text;
      var done=function(){ btn.innerHTML=ICON.check; btn.setAttribute('aria-label','Copied'); setTimeout(function(){ btn.innerHTML=ICON.copy; btn.setAttribute('aria-label','Copy reply'); },1400); };
      try{
        if(navigator.clipboard&&navigator.clipboard.writeText){ navigator.clipboard.writeText(txt).then(done,fallback); }
        else fallback();
      }catch(e){ fallback(); }
      function fallback(){
        var ta=document.createElement('textarea'); ta.value=txt; ta.style.position='fixed'; ta.style.opacity='0';
        document.body.appendChild(ta); ta.select();
        try{ document.execCommand('copy'); done(); }catch(e){}
        ta.remove();
      }
    }
    function measure(c,width,cls){
      var clone=c.el.cloneNode(true);
      // Never load a website a second time just to measure the card.
      [].forEach.call(clone.querySelectorAll('iframe'),function(f){ f.removeAttribute('src'); });
      clone.className='amx-card amx-measure '+(cls||'');
      clone.style.width=width+'px'; clone.style.transform='none'; clone.style.height='';
      layer.appendChild(clone);
      var h=clone.offsetHeight; clone.remove(); return h;
    }
    function place(c){
      c.el.style.setProperty('--tx',Math.round(c.x)+'px');
      c.el.style.setProperty('--ty',Math.round(c.y)+'px');
    }
    function savePct(c){ c.px=c.x/vw(); c.py=c.y/vh(); }
    // Sets classes/position with no transition, for one frame.
    function jump(c,fn){
      c.el.classList.add('no-glide'); fn(); void c.el.offsetWidth;
      requestAnimationFrame(function(){ c.el.classList.remove('no-glide'); });
    }

    // ── The reply card in the centre ──────────────────────────────────────
    function showReply(text,opts){
      opts=opts||{};
      if(active) pin(active); // a previous card leaves first
      var c=buildCard(text);
      c.phase='pending';
      c.el.classList.add('is-pending');
      layer.appendChild(c.el);
      active=c;
      if(o.announce) try{ o.announce(text); }catch(e){}
      if(!opts.audio||state==='responding') present(c);
      else later(c,function(){ if(active===c&&c.phase==='pending') present(c); },CARD.audioWait);
      return handle(c);
    }
    function handle(c){
      return {
        el:c.el,
        setText:function(t){ c.text=t||''; c.textEl.textContent=c.text; reflow(c); },
        appendText:function(t){ c.text+=t||''; c.textEl.textContent=c.text; reflow(c); },
        close:function(){ closeCard(c); }
      };
    }
    function reflow(c){
      if(c===active&&c.phase==='open') updateCovered();
      else if(c.phase==='pinned'){ c.h=c.el.offsetHeight; clampCard(c); place(c); updateCovered(); }
    }
    function openWidth(){ return Math.min(CARD.openW,vw()-32); }
    // The logo shrinks to the left edge of a card that opens around it.
    function present(c){
      if(c.closed||c.phase!=='pending') return;
      c.phase='open';
      clearTimers(c);
      c.el.classList.remove('is-pending');
      if(small()){
        // Phones: a bottom sheet; the logo stays as it is.
        var W=vw(), H=vh();
        c.w=W-16; c.el.style.width=c.w+'px';
        c.el.classList.add('is-sheet','is-open');
        c.h=Math.min(c.el.offsetHeight,Math.round(H*.5));
        c.x=8; c.y=Math.max(CARD.margin,H-c.h-8);
        jump(c,function(){ place(c); });
      }else{
        anchor.insertBefore(c.el,anchor.firstChild); // behind the logo
        c.el.classList.add('is-open');
        c.el.style.width=openWidth()+'px';
        ov.classList.add('amx-card-open');
        // Logo + open card above the pinned cards' layer (inline: the pages'
        // own #aida-overlay .orbit-wrap rule would win over a class rule).
        anchor.style.zIndex='45';
        orbHost.classList.add('amx-mini');
        orbHost.style.transform='translate('+CARD.logoX+'px,'+CARD.logoY+'px) scale('+CARD.logoScale+')';
      }
      // In the centre the card stays behind the logo (CSS z-index 0); only
      // the phone sheet stacks in the card layer.
      if(c.el.parentNode===layer) c.el.style.zIndex=++zTop;
      syncSheets();
      requestAnimationFrame(function(){ requestAnimationFrame(function(){ if(!c.closed) c.el.classList.add('is-in'); updateCovered(); }); });
      later(c,function(){ pin(c); },CARD.openMs+(reduced()?0:600));
    }
    // Where the open card is, in screen (overlay) coordinates.
    function openRect(c){
      if(c.el.parentNode===layer) return rectOf(c);
      var ctr=anchorCentre(), w=c.el.offsetWidth||openWidth(), h=c.el.offsetHeight;
      return { x:ctr.x-w/2, y:ctr.y-h/2, w:w, h:h };
    }

    // Card → pinned slot (it glides there by itself; the logo grows back).
    function pin(c){
      if(c.closed||c.phase==='pinned') return;
      var wasPending=c.phase==='pending', fromCentre=c.el.parentNode!==layer;
      clearTimers(c);
      var from=fromCentre?openRect(c):null;
      if(active===c){ active=null; releaseLogo(); }
      c.phase='pinned';
      var sm=small();
      c.w=sm?vw()-16:Math.min(CARD.pinW,vw()-2*CARD.margin);
      c.h=measure(c,c.w,'is-pinned'+(sm?' is-sheet':''));
      var spot=findSlot(c);
      c.el.style.zIndex=++zTop;
      if(fromCentre){
        // Same spot on screen, now in the card layer (no transition)…
        layer.appendChild(c.el);
        c.el.classList.add('no-glide');
        c.el.classList.remove('is-open');
        c.el.classList.add('is-pinned','is-in','is-from-centre');
        c.el.style.width=from.w+'px';
        c.x=from.x; c.y=from.y; place(c);
        void c.el.offsetWidth;
        c.el.classList.remove('no-glide','is-from-centre');
      }
      var apply=function(){
        c.el.classList.remove('is-open','is-pending');
        c.el.classList.add('is-pinned','is-in');
        c.el.classList.toggle('is-sheet',sm);
        c.el.style.width=c.w+'px';
        c.x=spot.x; c.y=spot.y; place(c);
      };
      // …then the glide (600 → 400 px) to its slot.
      if(wasPending) jump(c,apply); else apply();
      cards.push(c);
      savePct(c);
      // Keep at most 10 (the oldest goes, silently).
      while(cards.length>CARD.max) closeCard(cards[0],true);
      syncSheets();
      updateCovered();
    }
    function releaseLogo(){
      ov.classList.remove('amx-card-open');
      anchor.style.zIndex='';
      orbHost.classList.remove('amx-mini');
      orbHost.style.transform='';
    }
    function flush(){ if(active) pin(active); }

    // ── Website replies: open in a new tab / expand in place ──────────────
    function previewUrl(c){
      var f=c.el.querySelector('.aida-url-preview iframe');
      return f?f.getAttribute('src'):null;
    }
    // Expanded: the card grows to almost the whole screen (a margin all
    // round, clear of the top-right buttons) and the site fills it — at its
    // real size on a normal desktop screen — usable right there. The same
    // icon (or Esc) shrinks it back to its earlier size and place.
    var EXPAND_MARGIN=40;
    function expandedRect(){
      var W=vw(), H=vh();
      if(small()){ var h0=Math.round(H*.9); return { x:8, y:H-h0-8, w:W-16, h:h0 }; }
      var w=Math.max(320,W-2*EXPAND_MARGIN), y=topReserve, h=Math.max(240,H-y-24);
      return { x:Math.round((W-w)/2), y:y, w:w, h:h };
    }
    function setExpandBtn(c){
      var b=c.el.querySelector('[data-act=expand]'); if(!b) return;
      b.innerHTML=c.expanded?ICON.collapse:ICON.expand;
      b.setAttribute('aria-label',c.expanded?'Collapse website':'Expand website');
      b.title=c.expanded?'Collapse':'Expand';
    }
    // A card with a set width + height (expanded, or resized by hand).
    function setSize(c,w,h){
      c.w=w; c.h=h; c.sized=true;
      c.el.classList.add('is-sized');
      c.el.style.width=Math.round(w)+'px'; c.el.style.height=Math.round(h)+'px';
    }
    function unsize(c){
      c.sized=false;
      c.el.classList.remove('is-sized');
      c.el.style.height='';
    }
    function layoutExpanded(c){
      var r=expandedRect();
      c.x=r.x; c.y=r.y;
      setSize(c,r.w,r.h);
      place(c);
    }
    function toggleExpand(c){
      if(c.closed) return;
      if(c.phase!=='pinned') pin(c); // a card still in the centre leaves first
      if(!c.expanded){
        c.restore={x:c.x,y:c.y,w:c.w,h:c.h,sized:!!c.sized,slot:c.slot};
        c.expanded=true;
        c.el.classList.add('is-expanded');
        toFront(c);
        layoutExpanded(c);
      }else{
        c.expanded=false;
        c.el.classList.remove('is-expanded');
        var r=c.restore||{x:c.x,y:c.y,w:Math.min(CARD.pinW,vw()-2*CARD.margin)};
        c.slot=r.slot||null; c.x=r.x; c.y=r.y;
        if(r.sized&&!small()) setSize(c,r.w,r.h);
        else{
          unsize(c);
          c.w=small()?vw()-16:r.w;
          c.el.style.width=c.w+'px';
          c.h=measure(c,c.w,'is-pinned has-url-preview'+(small()?' is-sheet':''));
        }
        clampCard(c); place(c);
      }
      setExpandBtn(c);
      savePct(c);
      updateCovered();
      // The page's preview re-fits itself to the new box (its ResizeObserver).
    }

    // ── Resize from any of the four corners (website cards) ───────────────
    var MIN_W=300, MIN_H=220;
    function startResize(c,corner,e){
      if(c.closed||c.phase!=='pinned'||small()) return;
      if(e.button!=null&&e.button!==0) return;
      e.preventDefault(); e.stopPropagation();
      toFront(c);
      var h0=c.sized?c.h:c.el.offsetHeight;
      var st={ sx:e.clientX, sy:e.clientY, x:c.x, y:c.y, w:c.w||c.el.offsetWidth, h:h0, raf:0, nx:0, ny:0 };
      setSize(c,st.w,st.h);
      c.el.classList.add('is-resizing');
      var handle=e.currentTarget||e.target;
      try{ handle.setPointerCapture(e.pointerId); }catch(err){}
      function apply(){
        st.raf=0;
        var W=vw(), H=vh(), m=CARD.margin;
        var dx=st.nx-st.sx, dy=st.ny-st.sy, x=st.x, y=st.y, w=st.w, h=st.h;
        if(corner==='se'||corner==='ne') w=st.w+dx;
        if(corner==='sw'||corner==='nw'){ w=st.w-dx; x=st.x+dx; }
        if(corner==='se'||corner==='sw') h=st.h+dy;
        if(corner==='ne'||corner==='nw'){ h=st.h-dy; y=st.y+dy; }
        // Minimum size: hold the opposite edge still.
        if(w<MIN_W){ if(corner==='sw'||corner==='nw') x-=MIN_W-w; w=MIN_W; }
        if(h<MIN_H){ if(corner==='ne'||corner==='nw') y-=MIN_H-h; h=MIN_H; }
        // Inside the screen (16 px margin), never over the top-right buttons.
        if(x<m){ w-=m-x; x=m; }
        if(y<m){ h-=m-y; y=m; }
        if(x+w>W-m) w=W-m-x;
        if(y+h>H-m) h=H-m-y;
        var btnZone={x:W-210,y:0,w:210,h:topReserve-4};
        if(rectsOverlap({x:x,y:y,w:w,h:h},btnZone,0)){ var ny=topReserve; h-=ny-y; y=ny; }
        c.x=x; c.y=y;
        setSize(c,Math.max(MIN_W,w),Math.max(MIN_H,h));
        place(c);
      }
      function move(ev){
        if(ev.pointerId!==e.pointerId) return;
        st.nx=ev.clientX; st.ny=ev.clientY;
        if(!st.raf) st.raf=requestAnimationFrame(apply);
      }
      function up(ev){
        if(ev.pointerId!==e.pointerId) return;
        cancelAnimationFrame(st.raf);
        if(st.nx||st.ny) apply();
        c.el.classList.remove('is-resizing');
        try{ handle.releasePointerCapture(e.pointerId); }catch(err){}
        handle.removeEventListener('pointermove',move);
        handle.removeEventListener('pointerup',up);
        handle.removeEventListener('pointercancel',up);
        c.slot=null; savePct(c); updateCovered();
      }
      handle.addEventListener('pointermove',move);
      handle.addEventListener('pointerup',up);
      handle.addEventListener('pointercancel',up);
    }

    // ── Slots: right column, then top-left; then stacks ───────────────────
    function rectsOverlap(a,b,pad){ return a.x<b.x+b.w+pad&&a.x+a.w+pad>b.x&&a.y<b.y+b.h+pad&&a.y+a.h+pad>b.y; }
    function rectOf(k){ return {x:k.x,y:k.y,w:k.w||k.el.offsetWidth,h:k.h||k.el.offsetHeight}; }
    function findSlot(c){
      var W=vw(), H=vh(), m=CARD.margin;
      if(small()) return { x:8, y:Math.max(m,H-c.h-8) };
      var others=cards.filter(function(k){ return !k.closed&&k!==c; });
      var rects=others.map(rectOf);
      var cols=[{ x:W-CARD.right-c.w, y0:topReserve }, { x:CARD.right, y0:topReserve }];
      for(var ci=0;ci<cols.length;ci++){
        var y=cols[ci].y0, guard=0;
        while(y+c.h<=H-m&&guard++<50){
          var cand={x:cols[ci].x,y:y,w:c.w,h:c.h};
          var hit=rects.filter(function(r){ return rectsOverlap(cand,r,CARD.gap-1); });
          if(!hit.length){ c.slot={x:cand.x,y:cand.y}; c.level=0; return {x:cand.x,y:cand.y}; }
          y=Math.max.apply(null,hit.map(function(r){ return r.y+r.h; }))+CARD.gap;
        }
      }
      // Every slot taken: nothing closes — land on the slot whose top card is
      // the oldest, 12 px left + down per card underneath (max 4 levels).
      var slots=[];
      others.forEach(function(k){
        if(!k.slot) return;
        var s=slots.find(function(q){ return q.x===k.slot.x&&q.y===k.slot.y; });
        if(!s){ s={x:k.slot.x,y:k.slot.y,n:0,top:null}; slots.push(s); }
        s.n++;
        if(!s.top||(+k.el.style.zIndex||0)>(+s.top.el.style.zIndex||0)) s.top=k;
      });
      if(!slots.length) return { x:W-CARD.right-c.w, y:topReserve };
      slots.sort(function(a,b){ return a.top.ts-b.top.ts; });
      var s=slots[0], lv=Math.min(s.n,CARD.stackLevels-1);
      c.slot={x:s.x,y:s.y}; c.level=lv;
      return { x:Math.max(m,s.x-CARD.stackStep*lv), y:Math.min(s.y+CARD.stackStep*lv,Math.max(m,H-c.h-m)) };
    }

    // Cards under a newer card (or under the open card) blur; hovering eases
    // it; a click brings it up.
    function updateCovered(){
      var live=cards.filter(function(k){ return !k.closed; });
      var openR=active&&active.phase==='open'&&!active.closed?openRect(active):null;
      live.forEach(function(k){
        var z=+k.el.style.zIndex||0, r=rectOf(k);
        var covered=(openR&&rectsOverlap(r,openR,0))||live.some(function(q){ return q!==k&&(+q.el.style.zIndex||0)>z&&rectsOverlap(r,rectOf(q),0); });
        k.el.classList.toggle('is-covered',!!covered&&!small());
      });
    }
    function toFront(c){
      if((+c.el.style.zIndex||0)===zTop) return;
      c.el.style.zIndex=++zTop;
      updateCovered();
    }

    function clampCard(c){
      var W=vw(), H=vh(), m=CARD.margin, h=c.h||c.el.offsetHeight;
      if(small()){ c.w=W-16; c.el.style.width=c.w+'px'; c.x=8; c.y=Math.max(m,H-h-8); return; }
      c.x=clamp(c.x,m,Math.max(m,W-c.w-m));
      c.y=clamp(c.y,m,Math.max(m,H-h-m));
      // Never over the top-right buttons: nudge below them.
      var btnZone={x:W-210,y:0,w:210,h:topReserve-4};
      if(rectsOverlap({x:c.x,y:c.y,w:c.w,h:h},btnZone,0)) c.y=topReserve;
    }

    function closeCard(c,silent){
      if(!c||c.closed) return;
      c.closed=true;
      clearTimers(c);
      if(c===active){ active=null; releaseLogo(); }
      var i=cards.indexOf(c); if(i>=0) cards.splice(i,1);
      syncSheets();
      updateCovered();
      var wasFocused=c.el.contains(document.activeElement);
      c.el.classList.add('is-closing');
      setTimeout(function(){ c.el.remove(); },(reduced()||silent)?0:200);
      if(wasFocused){ var next=cards[cards.length-1]; if(next) next.el.focus(); }
    }
    // Small screens: cards dock as bottom sheets — only the newest shows;
    // closing it brings back the one before.
    function syncSheets(){
      var sm=small(), list=cards.filter(function(k){ return !k.closed; });
      var openSheet=!!(active&&active.phase==='open');
      list.forEach(function(k,idx){ k.el.classList.toggle('is-behind',sm&&(idx<list.length-1||openSheet)); });
      notifyCards(); // runs whenever a card appears or goes
    }
    function clearCards(){
      if(active) closeCard(active,true);
      cards.slice().forEach(function(c){ closeCard(c,true); });
    }
    // How many reply cards are showing (the open one + the pinned ones).
    function countCards(){ return cards.filter(function(k){ return !k.closed; }).length+(active&&!active.closed&&active.phase!=='pending'?1:0); }
    // The page's "clear" button: every card fades out (visual only).
    function clearAllCards(){
      if(active) closeCard(active);
      cards.slice().forEach(function(c){ closeCard(c); });
    }
    var lastCount=-1;
    function notifyCards(){
      var n=countCards();
      if(n===lastCount) return;
      lastCount=n;
      if(o.onCardsChange) try{ o.onCardsChange(n); }catch(e){}
    }

    // ── Stop talking (Esc) ────────────────────────────────────────────────
    function stop(){
      if(state!=='responding') return false;
      if(o.onStop) try{ o.onStop(); }catch(e){}
      return true;
    }

    // ── Dragging (pointer) ────────────────────────────────────────────────
    var drag=null;
    function onPointerDown(c,e){
      if(c.closed) return;
      if(e.button!=null&&e.button!==0) return;
      if(c.phase==='pinned') toFront(c);
      if(c.phase!=='pinned'||small()) return; // the open card itself stays put
      if(e.target.closest('button,a,input,textarea,select,iframe,canvas,.aida-url-preview,.amx-rz')) return;
      e.preventDefault();
      c.el.focus({preventScroll:true});
      drag={ c:c, id:e.pointerId, sx:e.clientX, sy:e.clientY, ox:c.x, oy:c.y, nx:c.x, ny:c.y, raf:0 };
      try{ c.el.setPointerCapture(e.pointerId); }catch(err){}
      c.el.classList.add('is-dragging');
      c.el.addEventListener('pointermove',onPointerMove);
      c.el.addEventListener('pointerup',onPointerUp);
      c.el.addEventListener('pointercancel',onPointerUp);
    }
    function onPointerMove(e){
      if(!drag||e.pointerId!==drag.id) return;
      drag.nx=drag.ox+(e.clientX-drag.sx); drag.ny=drag.oy+(e.clientY-drag.sy);
      if(!drag.raf) drag.raf=requestAnimationFrame(function(){
        if(!drag) return;
        drag.raf=0;
        var c=drag.c; c.x=drag.nx; c.y=drag.ny; c.h=c.el.offsetHeight;
        clampCard(c);
        place(c);
      });
    }
    function onPointerUp(e){
      if(!drag||e.pointerId!==drag.id) return;
      var c=drag.c;
      cancelAnimationFrame(drag.raf);
      c.x=drag.nx; c.y=drag.ny; c.h=c.el.offsetHeight;
      clampCard(c); place(c); savePct(c);
      if(c.x!==drag.ox||c.y!==drag.oy) c.slot=null; // moved by hand: no longer in a slot
      c.el.classList.remove('is-dragging');
      try{ c.el.releasePointerCapture(e.pointerId); }catch(err){}
      c.el.removeEventListener('pointermove',onPointerMove);
      c.el.removeEventListener('pointerup',onPointerUp);
      c.el.removeEventListener('pointercancel',onPointerUp);
      drag=null;
      updateCovered();
    }

    // ── Keyboard: arrows move, Escape/Delete close (Space is push-to-talk) ─
    function onCardKey(c,e){
      if(e.target!==c.el) return; // keys on the card's own buttons behave normally
      var step=e.shiftKey?64:16, dx=0, dy=0;
      if(e.key==='ArrowLeft') dx=-step; else if(e.key==='ArrowRight') dx=step;
      else if(e.key==='ArrowUp') dy=-step; else if(e.key==='ArrowDown') dy=step;
      else if(e.key==='Escape'&&c.expanded){ e.preventDefault(); e.stopPropagation(); toggleExpand(c); return; }
      else if(e.key==='Escape'||e.key==='Delete'){ e.preventDefault(); e.stopPropagation(); closeCard(c); return; }
      else return;
      e.preventDefault();
      if(small()||c.phase!=='pinned') return;
      toFront(c);
      c.x+=dx; c.y+=dy; c.h=c.el.offsetHeight;
      clampCard(c); place(c); savePct(c);
      c.slot=null;
      updateCovered();
    }

    // ── State (from the page): AIDA's voice starts / stops ────────────────
    function setState(s){
      if(!STATUS[s]) return;
      var prev=state;
      state=s;
      setStatus(s);
      if(s==='responding'&&prev!=='responding'&&active&&active.phase==='pending') present(active);
    }

    // ── Resize: re-place the open card, re-clamp the pinned ones ──────────
    var resizeRaf=0;
    window.addEventListener('resize',function(){
      cancelAnimationFrame(resizeRaf);
      resizeRaf=requestAnimationFrame(function(){
        if(active&&active.phase==='open'&&active.el.parentNode!==layer) active.el.style.width=openWidth()+'px';
        cards.forEach(function(c){
          if(c.expanded){ c.el.classList.toggle('is-sheet',small()); jump(c,function(){ layoutExpanded(c); }); return; }
          if(c.sized&&!small()){
            if(c.px!=null){ c.x=c.px*vw(); c.y=c.py*vh(); }
            setSize(c,Math.min(c.w,vw()-2*CARD.margin),Math.min(c.h,vh()-2*CARD.margin));
            jump(c,function(){ clampCard(c); place(c); }); return;
          }
          if(c.px!=null){ c.x=c.px*vw(); c.y=c.py*vh(); }
          c.el.classList.toggle('is-sheet',small());
          var fw=small()?vw()-16:Math.min(CARD.pinW,vw()-2*CARD.margin); c.w=fw; c.el.style.width=fw+'px';
          c.h=c.el.offsetHeight;
          jump(c,function(){ clampCard(c); place(c); });
        });
        syncSheets();
        updateCovered();
        });
    });

    // ── Company colour (same tokens as the orb) ───────────────────────────
    function setBrandColor(hex){
      var t=window.AidaOrb&&AidaOrb.brandTokens?AidaOrb.brandTokens(hex):null;
      ['--aida-glow','--aida-highlight','--aida-ripple','--aida-ribbon','--aida-core'].forEach(function(k){
        if(t&&t[k]) ov.style.setProperty(k,t[k]); else ov.style.removeProperty(k);
      });
    }
    if(o.brandColor!==undefined) setBrandColor(o.brandColor);

    setStatus(state);

    return {
      setState:setState,
      getState:function(){ return state; },
      setLevel:function(){},            // levels drive the orb's waves (AidaOrb.setLevel)
      getReplyMode:function(){ return mode; },
      setReplyMode:function(m){ setMode(m); },
      showReply:showReply,
      hasDockedCard:function(){ return !!active; },
      hasActiveCard:function(){ return !!active; },
      stop:stop,
      flush:flush,
      clearCards:clearCards,
      count:countCards,
      clearAll:clearAllCards,
      setBrandColor:setBrandColor,
      refreshUser:function(){ mode=readMode(); syncMode(); }
    };
  }

  window.AidaMorph={ create:create };
})();
