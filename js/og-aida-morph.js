/* ============================================================================
   AidaMorph — the AIDA screen around the orb (styles: css/og-aida-morph.css)
   ----------------------------------------------------------------------------
   Reuses the existing AidaOrb and company colours; adds:
     • the morph container: round (rest) → pill → capsule → card, per state;
     • reply cards (text mode): open from the orb, glide to the next free slot,
       draggable (pointer + keyboard), max 4, Copy / Close, session-only;
     • the top-left "AIDA" wordmark + status pill;
     • the top-centre "Show text / Voice only" switch (persisted per user).

     var m = AidaMorph.create({
       overlay,        // the AIDA screen root (#aida-overlay)
       anchor,         // element whose centre is the orb's centre (#orbitWrap)
       orbHost,        // element wrapping the orb button — scaled/moved (#logoContainer)
       orbSizeEl,      // the orb button — its width is the orb's rest size (#logoBtn)
       userKey(),      // → string, for the per-user reply-mode setting
       getVoiceLevel(),// optional → 0…1 level of AIDA's playing voice
       announce(text), // optional → aria-live announcement of a reply
       topReserve,     // px kept free at the top (the top-right buttons), default 68
       showChrome      // false → no wordmark/status pill and no reply-mode switch
                       //         (replies are then always shown as text cards)
     });
     m.setState('talking');            // disconnected|connecting|idle|talking|thinking|responding|error
     m.setState('error',{message});     // error text (default "Didn't catch that. Hold Space and try again.")
     m.setLevel(0.4);                   // live mic level while talking (null = off)
     m.getReplyMode();                  // 'text' | 'voice'
     var card = m.showReply(text);      // text card: {el, setText, appendText, close}
     m.flush();                         // a card waiting in the centre glides away now
     m.clearCards();                    // logout / disconnect
     m.setBrandColor(hex);              // company colour (null = AIDA beige)
   ============================================================================ */
(function(){
  'use strict';

  var EASE='cubic-bezier(.65,0,.35,1)';
  var ORB_MINI=72, ORB_INSET=24, GUTTER=ORB_INSET+ORB_MINI+16; // content starts right of the mini orb
  var SHAPES={            // [width, height, radius]; null = rest (the orb itself)
    disconnected:null, connecting:null, idle:null,
    talking:[560,96,48], thinking:[220,96,48], voice:[560,96,48], error:[560,96,48]
  };
  var CARD={ dockW:600, dockMinH:200, radius:28, floatW:380, margin:16, gap:16, right:24,
             holdMs:1000, glideMs:750, max:4, smallMax:640 };
  var STATUS={ disconnected:'Offline', connecting:'Connecting…', idle:'Ready', talking:'Listening',
               thinking:'Thinking', responding:'Speaking', error:"Didn't catch that" };
  var ERROR_TEXT="Didn't catch that. Hold Space and try again.";
  var BARS=30;

  function el(tag,cls,html){ var e=document.createElement(tag); if(cls) e.className=cls; if(html!=null) e.innerHTML=html; return e; }
  function reduced(){ return !!(window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches); }
  function clamp(v,a,b){ return Math.max(a,Math.min(b,v)); }
  function timeLabel(d){ try{ return d.toLocaleTimeString([], {hour:'numeric',minute:'2-digit'}).toLowerCase(); }catch(e){ return ''; } }
  var ICON={
    copy:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>',
    check:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"/></svg>',
    close:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    grip:'<svg viewBox="0 0 24 8" aria-hidden="true"><circle cx="6" cy="4" r="1.6"/><circle cx="12" cy="4" r="1.6"/><circle cx="18" cy="4" r="1.6"/></svg>'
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
    // Cards live in their own layer: above the stage, under the top-right
    // buttons and under the Messages screen.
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

    // ── Morph container ───────────────────────────────────────────────────
    var morph=el('div','aida-morph is-rest');
    morph.setAttribute('aria-hidden','true');
    var you='', wave='';
    for(var i=0;i<BARS;i++){
      var dur=(.32+Math.random()*.38).toFixed(2), del=(-Math.random()*.7).toFixed(2), w=(.55+Math.random()*.45).toFixed(2);
      you+='<i style="animation-duration:'+dur+'s;animation-delay:'+del+'s;--bar-weight:'+w+'"></i>';
      var hgt=(30+70*Math.sin(Math.PI*(i+.5)/BARS)).toFixed(1);
      wave+='<i style="height:'+hgt+'%;animation-delay:'+(-(i*0.055)).toFixed(3)+'s"></i>';
    }
    morph.innerHTML=
      '<span class="ring"></span><span class="ring"></span>'+
      '<div class="amx-pane" data-pane="talking"><div class="you-bars">'+you+'</div></div>'+
      '<div class="amx-pane" data-pane="thinking"><div class="dots"><i></i><i></i><i></i></div></div>'+
      '<div class="amx-pane" data-pane="voice"><div class="aida-wave">'+wave+'</div><span class="amx-voice-label">Speaking</span></div>'+
      '<div class="amx-pane" data-pane="error"><span class="amx-err-line"></span><span class="amx-err-text"></span></div>';
    morph.style.setProperty('--amx-gutter',GUTTER+'px');
    anchor.insertBefore(morph,anchor.firstChild);
    var errText=morph.querySelector('.amx-err-text');
    orbHost.classList.add('amx-orb-host');

    function orbSize(){ return (orbSizeEl&&orbSizeEl.offsetWidth)||200; }
    function vw(){ return ov.clientWidth||window.innerWidth; }
    function vh(){ return ov.clientHeight||window.innerHeight; }

    var state='disconnected', shape='rest', pane=null, shapeTimer=null, paneTimer=null;
    var docked=null; // the reply card currently sitting in the centre

    // The shape the container should have right now.
    function wantedShape(){
      if(docked) return 'card';
      if(state==='responding') return replyMode==='voice'&&!replyIsText?'voice':'rest';
      return SHAPES[state]?state:'rest';
    }
    var replyIsText=false; // the current reply is shown as a card (text mode / no audio)
    var replyMode=mode;    // mode locked when a reply starts — a switch mid-reply applies to the next one
    function dims(sh){
      var maxW=vw()-32;
      if(sh==='card'){ return [Math.min(CARD.dockW,maxW), docked?docked.dockH:CARD.dockMinH, CARD.radius]; }
      var d=SHAPES[sh];
      return [Math.min(d[0],maxW),d[1],d[2]];
    }
    function applyShape(sh){
      shape=sh;
      var rest=sh==='rest', s=orbSize();
      morph.classList.toggle('is-rest',rest);
      morph.classList.toggle('is-voice-reply',sh==='voice');
      morph.setAttribute('data-shape',sh);
      if(rest){
        morph.style.width=s+'px'; morph.style.height=s+'px'; morph.style.borderRadius=(s/2)+'px';
        orbHost.style.transform='';
      }else{
        var d=dims(sh);
        morph.style.width=d[0]+'px'; morph.style.height=d[1]+'px'; morph.style.borderRadius=d[2]+'px';
        var k=ORB_MINI/s, dx=-d[0]/2+ORB_INSET+ORB_MINI/2;
        orbHost.style.transform='translate('+dx.toFixed(1)+'px,0) scale('+k.toFixed(4)+')';
      }
    }
    function showPane(name){
      morph.querySelectorAll('.amx-pane').forEach(function(p){ p.classList.toggle('is-shown',p.getAttribute('data-pane')===name); });
      pane=name;
    }
    // Content fades out → shape changes → new content fades in, so text
    // never squashes mid-morph.
    function render(){
      var sh=wantedShape();
      var nextPane=(sh==='talking'||sh==='thinking'||sh==='voice'||sh==='error')?sh:null;
      if(sh===shape&&nextPane===pane) return;
      clearTimeout(shapeTimer); clearTimeout(paneTimer);
      var hadPane=!!pane&&pane!==nextPane;
      if(hadPane) showPane(null);
      var wait=hadPane&&!reduced()?150:0;
      shapeTimer=setTimeout(function(){
        applyShape(sh);
        if(nextPane) paneTimer=setTimeout(function(){ showPane(nextPane); },reduced()?0:20);
      },wait);
      syncLevelLoop();
    }
    function setStatus(s){
      var key=s==='responding'?'responding':s;
      statusEl.setAttribute('data-s',key);
      statusText.textContent=STATUS[key]||'';
    }

    // ── Live levels ───────────────────────────────────────────────────────
    var levelRaf=0;
    function setLevel(v){
      if(v==null){ morph.classList.remove('has-level'); morph.style.removeProperty('--level'); return; }
      morph.classList.add('has-level');
      morph.style.setProperty('--level',clamp(+v||0,0,1).toFixed(3));
    }
    function syncLevelLoop(){
      var want=o.getVoiceLevel&&wantedShape()==='voice'&&!reduced();
      if(want&&!levelRaf){
        (function tick(){
          var lv=null; try{ lv=o.getVoiceLevel(); }catch(e){}
          if(lv!=null) morph.style.setProperty('--voice-level',clamp(lv*4,0,1).toFixed(3));
          levelRaf=requestAnimationFrame(tick);
        })();
      }else if(!want&&levelRaf){ cancelAnimationFrame(levelRaf); levelRaf=0; morph.style.removeProperty('--voice-level'); }
    }

    function setState(s,opts){
      if(!STATUS[s]) return;
      if(s==='responding'&&state!=='responding') replyMode=mode;
      state=s;
      if(s==='error') errText.textContent=(opts&&opts.message)||ERROR_TEXT;
      if(s!=='responding') replyIsText=false;
      setStatus(s);
      render();
    }

    // ── Reply cards ───────────────────────────────────────────────────────
    var cards=[];       // floating cards, oldest first
    var zTop=10;
    function small(){ return vw()<CARD.smallMax; }
    function anchorCentre(){
      var a=anchor.getBoundingClientRect(), r=ov.getBoundingClientRect();
      return { x:a.left-r.left+a.width/2, y:a.top-r.top+a.height/2 };
    }
    function buildCard(text){
      var c={ text:text||'', ts:new Date(), x:0, y:0, w:0, h:0, px:null, py:null, floating:false, closed:false };
      var root=el('div','amx-card');
      root.setAttribute('role','region'); root.setAttribute('aria-label','AIDA reply'); root.tabIndex=0;
      root.innerHTML=
        '<div class="amx-card-grip" aria-hidden="true">'+ICON.grip+'</div>'+
        '<div class="amx-card-head"><span class="amx-card-label">AIDA <span class="amx-card-time">· '+timeLabel(c.ts)+'</span></span>'+
        '<span class="amx-card-actions"><button type="button" class="amx-card-btn" data-act="copy" aria-label="Copy reply">'+ICON.copy+'</button>'+
        '<button type="button" class="amx-card-btn" data-act="close" aria-label="Close reply">'+ICON.close+'</button></span></div>'+
        '<div class="amx-text"></div>';
      c.el=root; c.textEl=root.querySelector('.amx-text');
      c.textEl.textContent=c.text;
      root.addEventListener('click',function(e){
        var b=e.target.closest('[data-act]'); if(!b) return;
        if(b.getAttribute('data-act')==='close') closeCard(c);
        else copyCard(c,b);
      });
      root.addEventListener('pointerdown',function(e){ onPointerDown(c,e); });
      root.addEventListener('keydown',function(e){ onCardKey(c,e); });
      return c;
    }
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
      clone.className='amx-card amx-measure '+(cls||'');
      clone.style.width=width+'px'; clone.style.transform='none'; clone.style.height='';
      layer.appendChild(clone);
      var h=clone.offsetHeight; clone.remove(); return h;
    }
    function place(c){ c.el.style.transform='translate('+Math.round(c.x)+'px,'+Math.round(c.y)+'px)'; }
    function savePct(c){ c.px=c.x/vw(); c.py=c.y/vh(); }

    // Docked: the card sits in the morph's content area (right of the mini orb).
    function dockRect(c){
      var ctr=anchorCentre(), W=Math.min(CARD.dockW,vw()-32), H=c.dockH;
      return { x:ctr.x-W/2+GUTTER-12, y:ctr.y-H/2, w:W-GUTTER+12, h:H };
    }
    function layoutDocked(){
      if(!docked) return;
      var c=docked;
      var innerW=Math.min(CARD.dockW,vw()-32)-GUTTER+12;
      c.dockH=clamp(measure(c,innerW,'is-docked'),CARD.dockMinH,Math.round(vh()*.5));
      var r=dockRect(c);
      c.x=r.x; c.y=r.y; c.w=r.w;
      c.el.style.width=r.w+'px'; c.el.style.height=r.h+'px';
      place(c);
      if(shape==='card') applyShape('card');
    }

    function showReply(text){
      replyIsText=true;
      if(docked) detach(docked,true); // a previous centre card leaves first
      var c=buildCard(text);
      c.el.classList.add('is-docked');
      c.el.style.zIndex=++zTop;
      layer.appendChild(c.el);
      docked=c;
      c.el.style.transition='none';
      layoutDocked();
      void c.el.offsetWidth;
      c.el.style.transition='';
      render();
      requestAnimationFrame(function(){ c.el.classList.add('is-in'); });
      if(o.announce) try{ o.announce(text); }catch(e){}
      c.holdTimer=setTimeout(function(){ if(docked===c) detach(c,true); },(reduced()?0:600)+CARD.holdMs+250);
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
      if(c===docked) layoutDocked();
      else if(c.floating){ c.h=c.el.offsetHeight; clampCard(c); place(c); }
    }

    // Glide (or jump, when dragged) from the centre to a floating spot.
    function detach(c,glide){
      if(c!==docked) return;
      clearTimeout(c.holdTimer);
      docked=null;
      c.floating=true;
      var floatW=small()?vw()-16:Math.min(CARD.floatW,vw()-2*CARD.margin);
      c.h=measure(c,floatW,'is-floating');
      c.w=floatW;
      if(glide){
        var spot=findSpot(c);
        c.x=spot.x; c.y=spot.y;
      }
      c.el.classList.remove('is-docked');
      c.el.classList.add('is-floating');
      c.el.classList.toggle('is-sheet',small());
      c.el.style.height='';
      c.el.style.width=floatW+'px';
      if(!glide) c.el.classList.add('no-glide');
      place(c);
      if(!glide) requestAnimationFrame(function(){ c.el.classList.remove('no-glide'); });
      cards.push(c);
      syncSheets();
      while(cards.filter(function(k){ return !k.closed; }).length>CARD.max) closeCard(cards.find(function(k){ return !k.closed&&k!==c; }));
      savePct(c);
      render(); // the morph returns to rest; the orb grows back
    }
    function flush(){ if(docked) detach(docked,true); }

    function rectsOverlap(a,b,pad){ return a.x<b.x+b.w+pad&&a.x+a.w+pad>b.x&&a.y<b.y+b.h+pad&&a.y+a.h+pad>b.y; }
    function findSpot(c){
      var W=vw(), H=vh(), m=CARD.margin;
      if(small()) return { x:8, y:Math.max(m,H-c.h-8) };
      var others=cards.filter(function(k){ return !k.closed&&k!==c; }).map(function(k){ return {x:k.x,y:k.y,w:k.w,h:k.h||k.el.offsetHeight}; });
      var cols=[{ x:W-CARD.right-c.w, y0:topReserve }, { x:CARD.right, y0:topReserve }];
      for(var ci=0;ci<cols.length;ci++){
        var y=cols[ci].y0, guard=0;
        while(y+c.h<=H-m&&guard++<50){
          var cand={x:cols[ci].x,y:y,w:c.w,h:c.h};
          var hit=others.filter(function(r){ return rectsOverlap(cand,r,CARD.gap-1); });
          if(!hit.length) return {x:cand.x,y:cand.y};
          y=Math.max.apply(null,hit.map(function(r){ return r.y+r.h; }))+CARD.gap;
        }
      }
      // Everything is taken: close the oldest card and use its spot.
      var oldest=cards.find(function(k){ return !k.closed&&k!==c; });
      if(oldest){ var spot={x:oldest.x,y:oldest.y}; closeCard(oldest); return spot; }
      return { x:W-CARD.right-c.w, y:topReserve };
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

    function closeCard(c){
      if(!c||c.closed) return;
      c.closed=true;
      clearTimeout(c.holdTimer);
      if(c===docked){ docked=null; render(); }
      var i=cards.indexOf(c); if(i>=0) cards.splice(i,1);
      syncSheets();
      var wasFocused=c.el.contains(document.activeElement);
      c.el.classList.add('is-closing');
      setTimeout(function(){ c.el.remove(); },reduced()?0:200);
      if(wasFocused){ var next=cards[cards.length-1]; if(next) next.el.focus(); }
    }
    // Small screens: cards dock as bottom sheets — only the newest shows;
    // closing it brings back the one before.
    function syncSheets(){
      var sm=small();
      cards.forEach(function(k,idx){ k.el.classList.toggle('is-behind',sm&&!k.closed&&idx<cards.length-1); });
    }
    function clearCards(){
      if(docked) closeCard(docked);
      cards.slice().forEach(closeCard);
    }

    // ── Dragging (pointer) ────────────────────────────────────────────────
    var drag=null;
    function onPointerDown(c,e){
      if(c.closed||small()) return;
      if(e.button!=null&&e.button!==0) return;
      if(e.target.closest('button,a,input,textarea,select,iframe,canvas,.aida-url-preview')) return;
      if(c===docked) detach(c,false);       // pull it straight out of the morph
      e.preventDefault();
      c.el.focus({preventScroll:true});
      c.el.style.zIndex=++zTop;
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
        var c=drag.c; c.x=drag.nx; c.y=drag.ny;
        var m=CARD.margin, h=c.el.offsetHeight;
        c.x=clamp(c.x,m,Math.max(m,vw()-c.w-m)); c.y=clamp(c.y,m,Math.max(m,vh()-h-m));
        place(c);
      });
    }
    function onPointerUp(e){
      if(!drag||e.pointerId!==drag.id) return;
      var c=drag.c;
      cancelAnimationFrame(drag.raf);
      c.x=drag.nx; c.y=drag.ny; c.h=c.el.offsetHeight;
      clampCard(c); place(c); savePct(c);
      c.el.classList.remove('is-dragging');
      try{ c.el.releasePointerCapture(e.pointerId); }catch(err){}
      c.el.removeEventListener('pointermove',onPointerMove);
      c.el.removeEventListener('pointerup',onPointerUp);
      c.el.removeEventListener('pointercancel',onPointerUp);
      drag=null;
    }

    // ── Keyboard: arrows move, Escape/Delete close (Space is push-to-talk) ─
    function onCardKey(c,e){
      if(e.target!==c.el) return; // keys on the card's own buttons behave normally
      var step=e.shiftKey?64:16, dx=0, dy=0;
      if(e.key==='ArrowLeft') dx=-step; else if(e.key==='ArrowRight') dx=step;
      else if(e.key==='ArrowUp') dy=-step; else if(e.key==='ArrowDown') dy=step;
      else if(e.key==='Escape'||e.key==='Delete'){ e.preventDefault(); e.stopPropagation(); closeCard(c); return; }
      else return;
      e.preventDefault();
      if(small()) return;
      if(c===docked) detach(c,false);
      c.x+=dx; c.y+=dy; c.h=c.el.offsetHeight;
      clampCard(c); place(c); savePct(c);
    }

    // ── Resize: re-centre the docked card, re-clamp the floating ones ─────
    var resizeRaf=0;
    window.addEventListener('resize',function(){
      cancelAnimationFrame(resizeRaf);
      resizeRaf=requestAnimationFrame(function(){
        applyShape(shape);
        layoutDocked();
        cards.forEach(function(c){
          if(c.px!=null){ c.x=c.px*vw(); c.y=c.py*vh(); }
          c.el.classList.toggle('is-sheet',small());
          if(!small()){ var fw=Math.min(CARD.floatW,vw()-2*CARD.margin); c.w=fw; c.el.style.width=fw+'px'; }
          c.h=c.el.offsetHeight;
          clampCard(c); place(c);
        });
        syncSheets();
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

    applyShape('rest');
    setStatus(state);

    return {
      setState:setState,
      getState:function(){ return state; },
      setLevel:setLevel,
      getReplyMode:function(){ return mode; },
      setReplyMode:function(m){ setMode(m); },
      showReply:showReply,
      hasDockedCard:function(){ return !!docked; },
      flush:flush,
      clearCards:clearCards,
      setBrandColor:setBrandColor,
      refreshUser:function(){ mode=readMode(); syncMode(); }
    };
  }

  window.AidaMorph={ create:create };
})();
