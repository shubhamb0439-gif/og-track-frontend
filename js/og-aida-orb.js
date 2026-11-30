/* ============================================================================
   AidaOrb — the flat 2D AIDA logo (styles: css/og-aida-orb.css)
   ----------------------------------------------------------------------------
   One inline SVG; every bit of motion is CSS, driven by a single state class
   on the root <svg> (aida-orb s-idle, aida-orb s-talking talking, …). No JS
   animation loop — the only per-frame JS is the live audio level (setLevel),
   which the caller feeds once per animation frame.

     var orb = AidaOrb.create({
       container,            // element the <svg> (+ its live region) goes into
       state:'disconnected', // disconnected|connecting|idle|talking|thinking|responding|error
       theme:'light',        // light|dark — dark = company-coloured bubble, charcoal orb
       brandColor:'#RRGGBB', // company colour for the AIDA screen tokens; optional
       company:'ogplus',    // company slug → logo colours (AIDA_THEMES); optional
       companyName:'OG Plus',// fallback match by name; optional
       size:120,             // optional width in px (height = width*276/272);
                             // omit to size it from CSS instead
       animate:true,         // false → a still orb (launcher icon)
       hit:false             // true → adds a transparent .aida-orb-hit circle
                             // over the orb body for tap handling
     });
     orb.setState('talking');            orb.setState('error',{message:'…'});
     orb.setTheme('dark');               orb.setBrandColor('#1E6FD9');
     orb.setLevel(0.4);  orb.setLevel(null);   // live audio level (mic while
                                               // talking, AIDA's voice while
                                               // responding) on / off

   Every id inside the SVG is prefixed per instance (aida1-, aida2-, …), so
   two orbs on one page never share gradients/filters/clip paths.
   ============================================================================ */
(function(){
  'use strict';

  var STATES=['disconnected','connecting','idle','talking','thinking','responding','error'];
  // Plain state classes the CSS animates (spec names): listening = talking,
  // thinking = thinking, AIDA speaking = replying.
  var PLAIN={talking:'talking',thinking:'thinking',responding:'replying'};
  // States whose animation plays once: asking for them again restarts it.
  var RESTARTABLE={connecting:1,error:1};
  var LABELS={
    disconnected:'AIDA is not connected',
    connecting:'AIDA is connecting',
    idle:'AIDA is ready',
    talking:'AIDA is listening',
    thinking:'AIDA is thinking',
    responding:'AIDA is responding',
    error:"AIDA didn't catch that, try again"
  };
  var seq=0;

  // ── Colour maths (sRGB ⇄ OKLab/OKLCH) ─────────────────────────────────────
  function hexToRgb(hex){
    var m=/^#([0-9a-fA-F]{6})$/.exec(String(hex==null?'':hex).trim());
    if(!m) return null;
    var n=parseInt(m[1],16);
    return [(n>>16&255)/255,(n>>8&255)/255,(n&255)/255];
  }
  function toLin(c){ return c<=0.04045?c/12.92:Math.pow((c+0.055)/1.055,2.4); }
  function fromLin(c){ return c<=0.0031308?12.92*c:1.055*Math.pow(c,1/2.4)-0.055; }
  function rgbToOklch(rgb){
    var r=toLin(rgb[0]),g=toLin(rgb[1]),b=toLin(rgb[2]);
    var l=Math.cbrt(0.4122214708*r+0.5363325363*g+0.0514459929*b);
    var m=Math.cbrt(0.2119034982*r+0.6806995451*g+0.1073969566*b);
    var s=Math.cbrt(0.0883024619*r+0.2817188376*g+0.6299787005*b);
    var L=0.2104542553*l+0.7936177850*m-0.0040720468*s;
    var A=1.9779984951*l-2.4285922050*m+0.4505937099*s;
    var B=0.0259040371*l+0.7827717662*m-0.8086757660*s;
    var H=Math.atan2(B,A)*180/Math.PI; if(H<0) H+=360;
    return [L,Math.sqrt(A*A+B*B),H];
  }
  function oklchToRgb(L,C,H){
    var a=C*Math.cos(H*Math.PI/180), b=C*Math.sin(H*Math.PI/180);
    var l=L+0.3963377774*a+0.2158037573*b;
    var m=L-0.1055613458*a-0.0638541728*b;
    var s=L-0.0894841775*a-1.2914855480*b;
    l=l*l*l; m=m*m*m; s=s*s*s;
    return [
      fromLin( 4.0767416621*l-3.3077115913*m+0.2309699292*s),
      fromLin(-1.2684380046*l+2.6097574011*m-0.3413193965*s),
      fromLin(-0.0041960863*l-0.7034186147*m+1.7076147010*s)
    ];
  }
  function inGamut(rgb){ return rgb.every(function(c){ return c>=-0.0005&&c<=1.0005; }); }
  // Out-of-gamut colours keep their lightness and hue and lose chroma until
  // they fit in sRGB.
  function oklchToHex(L,C,H){
    var rgb=oklchToRgb(L,C,H);
    if(!inGamut(rgb)){
      var lo=0,hi=C;
      for(var i=0;i<24;i++){ var mid=(lo+hi)/2; if(inGamut(oklchToRgb(L,mid,H))) lo=mid; else hi=mid; }
      rgb=oklchToRgb(L,lo,H);
    }
    return '#'+rgb.map(function(c){
      var v=Math.round(Math.min(1,Math.max(0,c))*255).toString(16);
      return v.length<2?'0'+v:v;
    }).join('').toUpperCase();
  }

  // Every company colour → a soft glow that still reads on the charcoal orb:
  // lightness 0.62–0.82, chroma ≤ 0.15, hue kept. Invalid/missing → null.
  function normalizeBrandColor(hex){
    var rgb=hexToRgb(hex);
    if(!rgb) return null;
    var lch=rgbToOklch(rgb);
    var L=Math.min(0.82,Math.max(0.62,lch[0]));
    var C=Math.min(0.15,lch[1]);
    return oklchToHex(L,C,lch[2]);
  }

  // Same result as CSS color-mix(in oklch, a p%, b) — only used where the
  // browser has no color-mix().
  function mixOklch(aHex,bHex,p){
    var a=rgbToOklch(hexToRgb(aHex)), b=rgbToOklch(hexToRgb(bHex));
    // Below this chroma a colour counts as grey: its hue is ignored and the
    // other colour's is kept, so mixing a brand with a warm near-grey
    // (#2B2A28, #8E887F) never drifts the brand's hue.
    var ACH=0.02;
    var h1=a[1]<ACH?b[2]:a[2], h2=b[1]<ACH?a[2]:b[2];
    var d=h2-h1; if(d>180) d-=360; if(d<-180) d+=360;
    var H=h1+d*(1-p); if(H<0) H+=360; if(H>=360) H-=360;
    return oklchToHex(a[0]*p+b[0]*(1-p),a[1]*p+b[1]*(1-p),H);
  }
  // The five derived tokens — must match .aida-orb--branded in the CSS.
  var BRAND_MIX={
    '--aida-glow':[0.75,'#FFFFFF'],
    '--aida-highlight':[0.35,'#FFFFFF'],
    '--aida-ripple':[0.85,'#8E887F'],
    '--aida-ribbon':[0.60,'#FFFFFF'],
    '--aida-core':[0.45,'#FFFFFF']
  };
  // The orb always gets these five values from JS (inline custom properties,
  // same maths as the AIDA screen tokens below), so the orb and the page
  // match exactly in every browser. The color-mix() rule in the CSS is only
  // the reference/fallback for markup that sets --aida-brand without JS.

  // ── Markup: the flat 2D AIDA logo ─────────────────────────────────────────
  // One bubble shape (circle + outer tail, no seam), and one orb shape (the
  // orb + its inner tail, same colour, read as one). No outlines, glass,
  // gradients, glow or blur. Two flat waves roll inside the orb.
  // Colours come from four tokens per company + theme (see AIDA_THEMES):
  // --aida-bubble, --aida-orb, --aida-wave-front, --aida-wave-back. Every
  // shape also carries its colour as a plain attribute, so the SVG renders
  // correctly with no CSS at all (the static /images/AIDA_logo_*.svg files).

  // Colours per company and theme. Add a company by adding one entry: its
  // logo rows (light + dark) and its light-mode screen row (background,
  // particles, labels, button icon). Dark-mode screen colours are shared by
  // everyone (SCREEN_DARK below). Matched by slug first, then by company name;
  // anything else — and the master admin — uses `master`.
  var AIDA_THEMES={
    master:{ light:{bubble:'#2B2A28',orb:'#D9C7A6',front:'#F6F1E8',back:'#8E887F'},
             dark:{bubble:'#D9C7A6',orb:'#2B2A28',front:'#F6F1E8',back:'#D9C7A6'},
             screen:{bgCenter:'#F7F4EF',bgEdge:'#E6E1D8',particle:'#A39B8F',line:'#D3CCC1',text:'#5F5A53',btnIcon:'#2B2A28'} },
    ogplus:{ slugs:['ogplus'], name:/^og\s*plus/i,
             light:{bubble:'#2B2A28',orb:'#E03A3E',front:'#FFFFFF',back:'#A11A22'},
             dark:{bubble:'#E03A3E',orb:'#2B2A28',front:'#FFFFFF',back:'#E03A3E'},
             screen:{bgCenter:'#FFFFFF',bgEdge:'#FBEFEF',particle:'#C98E94',line:'#EBCDD0',text:'#7A4A4F',btnIcon:'#2B2A28'} },
    cajo:{   slugs:['cajo'], name:/^cajo/i,
             light:{bubble:'#2B2A28',orb:'#A8D5A0',front:'#F2FAEF',back:'#7F8A7D'},
             dark:{bubble:'#A8D5A0',orb:'#2B2A28',front:'#F2FAEF',back:'#A8D5A0'},
             screen:{bgCenter:'#F4F6F3',bgEdge:'#E3E8E1',particle:'#94AA8F',line:'#C6D2C3',text:'#536050',btnIcon:'#2B2A28'} },
    sitara:{ slugs:['sitara','sitaradrapes','sitara-drapes'], name:/^sitara/i,
             light:{bubble:'#2B2A28',orb:'#C7364E',front:'#FBEFF1',back:'#7E1A2C'},
             dark:{bubble:'#C7364E',orb:'#2B2A28',front:'#FBEFF1',back:'#C7364E'},
             screen:{bgCenter:'#FBF6F6',bgEdge:'#F0E2E5',particle:'#B0808A',line:'#E0C8CD',text:'#6E3D47',btnIcon:'#2B2A28'} }
  };
  // Company slug (+ optional company name) → AIDA_THEMES key.
  function resolveTheme(slug,name){
    var s=String(slug||'').toLowerCase(), k;
    for(k in AIDA_THEMES) if(AIDA_THEMES[k].slugs&&AIDA_THEMES[k].slugs.indexOf(s)>=0) return k;
    if(name) for(k in AIDA_THEMES) if(AIDA_THEMES[k].name&&AIDA_THEMES[k].name.test(String(name).trim())) return k;
    return 'master';
  }
  // Dark mode is a true inversion: the bubble takes the company colour and
  // the orb turns charcoal. `accent` (spinner, rings) is the company colour in
  // both themes — the orb in light mode, the bubble in dark mode.
  function palette(key,theme){
    var t=AIDA_THEMES[key]||AIDA_THEMES.master, d=theme==='dark', r=t[d?'dark':'light'];
    return {bubble:r.bubble,orb:r.orb,front:r.front,back:r.back,accent:d?r.bubble:r.orb};
  }

  // A project's own standard colour (picked when the project was created,
  // companies.primary_color) → its logo palette, built the same way as the
  // table rows: light = charcoal bubble + orb in the project colour, a pale
  // tint of it for the front wave and a deeper shade for the back wave; dark
  // = the inversion. The colour is used as picked; only a colour too dark to
  // tell apart from the charcoal at all (near-black) is lifted just enough.
  // Invalid / missing → null (the caller falls back to AIDA_THEMES).
  var CHARCOAL='#2B2A28';
  function brandHex(hex){
    var s=String(hex==null?'':hex).trim(), m=/^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.exec(s);
    if(!m) return null;
    var h=m[1].length===3?m[1].replace(/./g,'$&$&'):m[1];
    return '#'+h.toUpperCase();
  }
  function brandPalette(hex,theme){
    var c=brandHex(hex); if(!c) return null;
    var lch=rgbToOklch(hexToRgb(c));
    while(contrastRatio(c,CHARCOAL)<1.2&&lch[0]<0.95){ lch[0]+=0.02; c=oklchToHex(lch[0],lch[1],lch[2]); }
    var front=mixOklch(c,'#FFFFFF',0.08), back=mixOklch(c,CHARCOAL,0.65);
    return theme==='dark'
      ? {bubble:c,orb:CHARCOAL,front:front,back:c,accent:c}
      : {bubble:CHARCOAL,orb:c,front:front,back:back,accent:c};
  }
  // The logo palette for a company: its own standard colour when it has one,
  // else its AIDA_THEMES row, else Master admin. The master admin passes no
  // colour, so its fixed beige never changes.
  function paletteFor(slug,name,brandColor,theme){
    return brandPalette(brandColor,theme)||palette(resolveTheme(slug,name),theme);
  }

  // A long, repeating wave band (SVG user units). Translating it by exactly
  // one wavelength P loops seamlessly (see aida-flowL / aida-flowR in CSS).
  function waveBand(c,A,P,T0,T1,ph){
    ph=ph||0;
    var xs=[], x;
    for(x=Math.floor(20-P);x<=Math.ceil(240+P);x+=4) xs.push(x);
    var top=xs.map(function(x){ return [x,c+A*Math.sin(2*Math.PI*x/P+ph)]; });
    var bot=top.map(function(p){ return [p[0],p[1]+T0+T1*Math.sin(2*Math.PI*p[0]/P+ph+1.2)]; });
    var line=function(pts){ return pts.map(function(p){ return p[0]+' '+p[1].toFixed(1); }).join(' L'); };
    return 'M'+line(top)+' L'+line(bot.slice().reverse())+'Z';
  }
  var FRONT_WAVE=waveBand(136,14,140,22,8,0);   // wavelength 140
  var BACK_WAVE=waveBand(150,12,180,18,6,1.5);  // wavelength 180

  // The bubble with its outer tail as ONE path (no seam).
  var BUBBLE='M187.54 239.84 A124 124 0 1 1 237.68 191.50 L253 262 L215.82 249.42 Z M42 130a88 88 0 1 1 176 0a88 88 0 1 1 -176 0Z';
  // While the tail swings (disconnected / connecting) it has to rotate on its
  // own: then the plain ring + a separate tail in the same colour are shown.
  // The tail's inner corners run on under the ring, so there's no seam either.
  var RING='M6 130a124 124 0 1 0 248 0a124 124 0 1 0 -248 0Z M42 130a88 88 0 1 1 176 0a88 88 0 1 1 -176 0Z';
  var TAIL_A='174.74,235.51 235.03,179.32 253,262 215.82,249.42';
  // Inner tail: drawn before the orb in the orb's colour; its base runs on
  // under the orb, so the two read as one shape.
  var TAIL_B='40,215 56.52,161.62 96.6,202.7';
  var ORB_R=88.6;

  // The bubble's outline without the hole — the reply echoes.
  var ECHO='M187.54 239.84 A124 124 0 1 1 237.68 191.50 L253 262 L215.82 249.42 Z';
  // The waves are drawn 20 units higher so they sit across the orb's centre.
  var WAVE_SHIFT=-20;
  // Thinking: three droplets (wave coordinates — 148 in the waves' group is
  // 128 in the orb) at x 98 / 130 / 162, r 11.
  var DROPS=[98,130,162], DROP_R=11, DROP_R_OPEN=120;

  // opts: {prefix, standalone, hit, state, label, palette}
  // standalone → a still, CSS-free SVG cropped to the logo (no echoes,
  // spinner or thinking dots), coloured from opts.palette (default: master
  // light), for <img>.
  function markup(opts){
    opts=opts||{};
    var p=opts.prefix||'aida-';
    var sa=!!opts.standalone;
    var C=opts.palette||palette('master','light'), h=[];
    var acc=C.accent||C.orb;
    if(sa){
      h.push('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 264 266" role="img" aria-label="AIDA">');
    }else{
      h.push('<svg class="aida-orb s-'+(opts.state||'idle')+'" viewBox="-6 -6 272 276" role="img" aria-label="'+(opts.label||LABELS[opts.state||'idle'])+'" focusable="false">');
    }
    h.push('<defs><clipPath id="'+p+'c"><circle cx="130" cy="130" r="'+ORB_R+'"/></clipPath>');
    // Droplet mask for the front wave: three circles, r 120 (covering the
    // whole wave) until thinking shrinks them to r 11 — animated in JS on the
    // r attribute (see thinkingIn), which works in every browser.
    if(!sa){
      h.push('<clipPath id="'+p+'drop">');
      DROPS.forEach(function(x){ h.push('<circle class="cc" cx="'+x+'" cy="148" r="'+DROP_R_OPEN+'"/>'); });
      h.push('</clipPath>');
    }
    h.push('</defs>');
    h.push('<g class="shake">');
    if(!sa){
      // Reply echoes: the bubble's outline ripples out behind the logo.
      h.push('<path class="echo e1" d="'+ECHO+'" fill="none" stroke="'+acc+'" stroke-width="4" stroke-linejoin="round"/>',
             '<path class="echo e2" d="'+ECHO+'" fill="none" stroke="'+acc+'" stroke-width="4" stroke-linejoin="round"/>');
      // Ring + rotatable tail, used only while the tail swings.
      h.push('<g class="bubbleParts"><path class="bubble" d="'+RING+'" fill="'+C.bubble+'" fill-rule="evenodd"/>',
             '<g class="tailA"><polygon class="bubble" points="'+TAIL_A+'" fill="'+C.bubble+'"/></g></g>');
    }
    h.push('<path class="bubble bubbleFull" d="'+BUBBLE+'" fill="'+C.bubble+'" fill-rule="evenodd"/>');
    // Connecting spinner: a thin arc round the ring.
    if(!sa) h.push('<circle class="spin" cx="130" cy="130" r="106" fill="none" stroke="'+acc+'" stroke-width="3.5" stroke-linecap="round" stroke-dasharray="80 586"/>');
    h.push(
      '<g class="orbBody">',
        '<g class="tailB"><polygon class="orbFill wedge" points="'+TAIL_B+'" fill="'+C.orb+'"/></g>',
        '<circle class="orbFill" cx="130" cy="130" r="'+ORB_R+'" fill="'+C.orb+'"/>',
        '<g clip-path="url(#'+p+'c)">',
          '<g transform="translate(0 '+WAVE_SHIFT+')"><g class="wv"><g class="aida-bob">',
            '<g class="wB"><g class="ampB"><g class="aida-waveB"><path class="waveBack" d="'+BACK_WAVE+'" fill="'+C.back+'"/></g></g></g>',
            '<g class="wA"'+(sa?'':' clip-path="url(#'+p+'drop)"')+'><g class="ampA"><g class="aida-waveA"><path class="waveFront" d="'+FRONT_WAVE+'" fill="'+C.front+'"/></g></g></g>',
          '</g></g></g>'
    );
    // Thinking dots (orb coordinates), hidden until the thinking state.
    if(!sa){
      h.push('<g class="dots">');
      DROPS.forEach(function(x,i){ h.push('<circle class="dt d'+(i+1)+'" cx="'+x+'" cy="'+(148+WAVE_SHIFT)+'" r="'+DROP_R+'" fill="'+C.front+'" opacity="0"/>'); });
      h.push('</g>');
    }
    h.push('</g>','</g>');
    if(opts.hit) h.push('<circle class="aida-orb-hit" cx="130" cy="130" r="89" fill="transparent"/>');
    h.push('</g></svg>');
    return h.join('');
  }

  // ── Instance ──────────────────────────────────────────────────────────────
  function create(o){
    o=o||{};
    var prefix='aida'+(++seq)+'-';
    var state=STATES.indexOf(o.state)>=0?o.state:'idle';
    var shown=state;          // the class actually on the svg ('reset' for one frame on restarts)
    var dark=o.theme==='dark';
    var companyKey=resolveTheme(o.company,o.companyName); // which AIDA_THEMES palette
    var brand=null, brandRaw=null;
    var lvA=0, lvB=0, live=false; // smoothed audio levels (--lvA fast, --lvB lagging)
    var animate=o.animate!==false;
    var resetTimer=null;

    var tmp=document.createElement('div');
    tmp.innerHTML=markup({prefix:prefix,state:state,hit:!!o.hit});
    var svg=tmp.firstChild;
    if(o.size){
      svg.setAttribute('width',o.size);
      svg.setAttribute('height',Math.round(o.size*276/272*100)/100);
    }
    // Visually hidden; announces state changes to screen readers.
    var sr=document.createElement('span');
    sr.className='aida-orb-sr';
    sr.setAttribute('aria-live','polite');
    if(o.container){ o.container.appendChild(svg); o.container.appendChild(sr); }

    function paint(){
      var cls=['aida-orb','s-'+shown];
      if(PLAIN[shown]) cls.push(PLAIN[shown]);
      if(dark) cls.push('aida-orb--dark');
      if(brand) cls.push('aida-orb--branded');
      if(live) cls.push('aida-orb--live');
      if(!animate) cls.push('aida-orb--static');
      svg.setAttribute('class',cls.join(' '));
      // The company's four colours for the current theme (CSS crossfades them).
      var pal=brandPalette(brandRaw,dark?'dark':'light')||palette(companyKey,dark?'dark':'light');
      svg.style.setProperty('--aida-bubble',pal.bubble);
      svg.style.setProperty('--aida-orb',pal.orb);
      svg.style.setProperty('--aida-wave-front',pal.front);
      svg.style.setProperty('--aida-wave-back',pal.back);
      svg.style.setProperty('--aida-accent',pal.accent);
      // The connecting arc spins over the bubble ring. In dark mode the ring
      // is the company colour — the same as the accent — so the arc would
      // vanish: there it is white or charcoal, whichever stands out more
      // against that company's bubble. Light mode keeps the accent.
      svg.style.setProperty('--aida-spin',dark
        ?(contrastRatio('#FFFFFF',pal.bubble)>=contrastRatio(CHARCOAL,pal.bubble)?'#FFFFFF':CHARCOAL)
        :pal.accent);
      svg.setAttribute('data-company',companyKey);
    }

    function setState(next,opts){
      opts=opts||{};
      if(STATES.indexOf(next)<0) return;
      var label=opts.message?('AIDA: '+opts.message):LABELS[next];
      svg.setAttribute('aria-label',label);
      if(next===state){
        if(!RESTARTABLE[next]) return;
        // Same one-shot animation again: drop to a neutral class for one
        // frame so the browser restarts it from 0.
        clearTimeout(resetTimer);
        shown='reset'; paint();
        resetTimer=setTimeout(function(){ shown=state; paint(); },40);
      }else{
        clearTimeout(resetTimer);
        var was=state;
        state=shown=next;
        paint();
        if(next==='thinking') thinkingIn();
        else if(was==='thinking') thinkingOut();
      }
      if(opts.announce!==false) sr.textContent=label;
    }

    // ── Thinking: the waves break into three droplets that hop ──────────
    // Driven in JS (Web Animations API + the mask circles' r attribute) —
    // CSS transforms inside <clipPath> are unreliable across browsers.
    // Entering: back wave fades (0.4 s); the front wave's three mask circles
    // shrink r 120 → 11 (0.7 s, slow-fast-slow) while the wave keeps flowing
    // under them; solid dots fade in over the droplets (0.6 → 0.85 s); the
    // masked wave fades (0.75 s); from 1 s the dots hop 16 px, 0.15 s apart,
    // with a small squash on landing. Leaving reverses it. Quick flips cancel
    // whatever is running first, so animations never stack up.
    var EASE_DROP='cubic-bezier(.7,0,.3,1)';
    var thinkAnims=[], thinkRafs=[];
    function easeInOutCubic(t){ return t<.5?4*t*t*t:1-Math.pow(-2*t+2,3)/2; }
    function animateR(circle,from,to,duration,delay){
      var start=(window.performance?performance.now():Date.now())+(delay||0);
      var slot={id:0};
      function frame(now){
        var t=Math.min(1,Math.max(0,(now-start)/duration));
        circle.setAttribute('r',(from+(to-from)*easeInOutCubic(t)).toFixed(2));
        if(t<1) slot.id=requestAnimationFrame(frame);
      }
      if(window.requestAnimationFrame){ slot.id=requestAnimationFrame(frame); thinkRafs.push(slot); }
      else circle.setAttribute('r',to);
    }
    function anim(el,frames,opts){
      if(!el.animate){ // no Web Animations: jump to the end state
        var last=frames[frames.length-1];
        if(last.opacity!=null) el.style.opacity=last.opacity;
        return;
      }
      var a=el.animate(frames,opts); thinkAnims.push(a); return a;
    }
    function stopThinkAnims(){
      thinkRafs.forEach(function(s){ cancelAnimationFrame(s.id); }); thinkRafs=[];
      // Keep each element where it is right now, then drop the animations.
      thinkAnims.forEach(function(a){
        try{ if(a.effect&&a.effect.target&&a.playState!=='finished'&&a.commitStyles&&a.effect.getKeyframes()[0].opacity!=null) a.commitStyles(); }catch(e){}
        try{ a.cancel(); }catch(e){}
      });
      thinkAnims=[];
    }
    function reducedMotion(){ return !!(window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches); }
    function parts(){
      return { back:svg.querySelector('.wB'), front:svg.querySelector('.wA'),
               masks:[].slice.call(svg.querySelectorAll('.cc')), dots:[].slice.call(svg.querySelectorAll('.dt')) };
    }
    function curOpacity(el,def){ var v=parseFloat(getComputedStyle(el).opacity); return isNaN(v)?def:v; }
    function thinkingIn(){
      if(!animate) return;
      var p=parts(); if(!p.back) return;
      stopThinkAnims();
      var still=reducedMotion();
      anim(p.back,[{opacity:curOpacity(p.back,1)},{opacity:0}],{duration:400,easing:'ease',fill:'forwards'});
      if(!still) p.masks.forEach(function(c){ animateR(c,+c.getAttribute('r')||DROP_R_OPEN,DROP_R,700); });
      p.dots.forEach(function(d){ anim(d,[{opacity:curOpacity(d,0)},{opacity:1}],{duration:250,delay:still?0:600,easing:'ease',fill:'forwards'}); });
      anim(p.front,[{opacity:curOpacity(p.front,1)},{opacity:0}],{duration:250,delay:still?0:750,easing:'ease',fill:'forwards'});
      if(still) return;
      p.dots.forEach(function(d,i){
        anim(d,[
          {transform:'translateY(0) scaleY(1)'},
          {transform:'translateY(-16px) scaleY(1.05)',offset:.3},
          {transform:'translateY(0) scaleY(.85)',offset:.55},
          {transform:'translateY(0) scaleY(1)',offset:.65},
          {transform:'translateY(0) scaleY(1)'}
        ],{duration:1100,delay:1000+i*150,iterations:Infinity,easing:'ease-in-out'});
      });
    }
    function thinkingOut(){
      var p=parts(); if(!p.back) return;
      stopThinkAnims();
      var still=reducedMotion();
      p.dots.forEach(function(d){ anim(d,[{opacity:curOpacity(d,1)},{opacity:0}],{duration:200,fill:'forwards'}); });
      anim(p.front,[{opacity:curOpacity(p.front,0)},{opacity:1}],{duration:250,fill:'forwards'});
      p.masks.forEach(function(c){
        if(still) c.setAttribute('r',DROP_R_OPEN);
        else animateR(c,+c.getAttribute('r')||DROP_R,DROP_R_OPEN,600,100);
      });
      anim(p.back,[{opacity:curOpacity(p.back,0)},{opacity:1}],{duration:400,delay:still?0:200,fill:'forwards'});
    }

    function setTheme(t){ dark=t==='dark'; paint(); }
    // Company changed (slug, optional name): pick its palette.
    function setCompany(slug,name){ companyKey=resolveTheme(slug,name); paint(); }

    function setBrandColor(hex){
      brandRaw=brandHex(hex); // the project's own colour → the logo palette
      brand=normalizeBrandColor(brandRaw);
      if(brand){
        svg.style.setProperty('--aida-brand',brand);
        Object.keys(BRAND_MIX).forEach(function(k){ svg.style.setProperty(k,mixOklch(brand,BRAND_MIX[k][1],BRAND_MIX[k][0])); });
      }else{
        svg.style.removeProperty('--aida-brand');
        Object.keys(BRAND_MIX).forEach(function(k){ svg.style.removeProperty(k); });
      }
      paint();
    }

    // Live audio level 0…1, called once per animation frame: the mic while
    // talking, AIDA's playback while responding. Smoothed here —
    // a += (target - a) * (talking ? .55 : .25); b += (a - b) * .18 — and set
    // as --lvA (fast) / --lvB (lagging, for the back wave) on the svg; no
    // re-render. null turns it off (levels back to 0).
    function setLevel(v){
      if(v==null){
        lvA=lvB=0;
        if(live){ live=false; svg.style.removeProperty('--lvA'); svg.style.removeProperty('--lvB'); paint(); }
        return;
      }
      var t=Math.max(0,Math.min(1,+v||0));
      lvA+=(t-lvA)*(state==='talking'?.55:.25);
      lvB+=(lvA-lvB)*.18;
      svg.style.setProperty('--lvA',lvA.toFixed(3));
      svg.style.setProperty('--lvB',lvB.toFixed(3));
      if(!live){ live=true; paint(); }
    }

    setBrandColor(o.brandColor);
    paint();

    return {
      svg:svg,
      setState:setState,
      getState:function(){ return state; },
      setTheme:setTheme,
      setCompany:setCompany,
      getCompany:function(){ return companyKey; },
      setBrandColor:setBrandColor,
      setLevel:setLevel,
      // Announce any text (e.g. a reply) through the orb's aria-live region.
      announce:function(t){ sr.textContent=''; setTimeout(function(){ sr.textContent=t||''; },30); },
      destroy:function(){ clearTimeout(resetTimer); svg.remove(); sr.remove(); }
    };
  }

  // ── AIDA screen colours by company ────────────────────────────────────────
  // The screen around the logo (background, particles, footer text, top-right
  // buttons) comes from the same AIDA_THEMES table: light mode is the
  // company's soft tint (its `screen` row), dark mode is one neutral warm
  // near-black for everyone (SCREEN_DARK) — only the logo carries the colour.
  // applyScreenTheme() writes both sets on the AIDA root as --aida-l-* and
  // --aida-d-*; the page's CSS (.aida-surface--branded) picks one by the
  // sun/moon toggle, and the particle canvas reads them via getComputedStyle.
  var SCREEN_DARK={bgCenter:'#1E1D1B',bgEdge:'#0C0C0B',particle:'#5E5953',line:'#2E2C29',text:'#A8A197',btnIcon:'#EFE9DF'};
  var SCREEN_KEYS=['bg-center','bg-edge','particle','particle-line','text','btn-bg','btn-border','btn-icon','panel'];

  function luminance(hex){
    var c=hexToRgb(hex).map(toLin);
    return 0.2126*c[0]+0.7152*c[1]+0.0722*c[2];
  }
  function contrastRatio(a,b){
    var x=luminance(a), y=luminance(b);
    return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05);
  }

  // Company key + theme → the screen tokens (CSS names without the prefix).
  function screenTokens(key,theme){
    var t=AIDA_THEMES[key]&&AIDA_THEMES[key].screen?AIDA_THEMES[key]:AIDA_THEMES.master;
    if(theme==='dark'){
      var d=SCREEN_DARK;
      return {'bg-center':d.bgCenter,'bg-edge':d.bgEdge,'particle':d.particle,'particle-line':d.line,'text':d.text,
              'btn-bg':'transparent','btn-border':'rgba(255,255,255,.18)','btn-icon':d.btnIcon,'panel':d.bgCenter};
    }
    var l=t.screen;
    return {'bg-center':l.bgCenter,'bg-edge':l.bgEdge,'particle':l.particle,'particle-line':l.line,'text':l.text,
            'btn-bg':'#FFFFFF','btn-border':'rgba(43,42,40,.15)','btn-icon':l.btnIcon,'panel':l.bgCenter};
  }

  // Applies the company's screen colours (both themes) to the AIDA root `el`.
  // Company resolved like the logo (slug, then name; unknown → master).
  // Returns the AIDA_THEMES key used.
  function applyScreenTheme(el,slug,name){
    if(!el) return null;
    var key=resolveTheme(slug,name);
    var l=screenTokens(key,'light'), d=screenTokens(key,'dark');
    SCREEN_KEYS.forEach(function(k){
      el.style.setProperty('--aida-l-'+k,l[k]);
      el.style.setProperty('--aida-d-'+k,d[k]);
    });
    el.classList.add('aida-surface--branded');
    el.setAttribute('data-aida-company',key);
    return key;
  }

  window.AidaOrb={
    create:create,
    markup:markup,
    normalizeBrandColor:normalizeBrandColor,
    mixOklch:mixOklch,
    contrastRatio:contrastRatio,
    screenTokens:screenTokens,
    applyScreenTheme:applyScreenTheme,
    // The orb's five company-colour tokens for a raw company colour, or null
    // (no/invalid colour → keep the AIDA beige defaults). Used by AidaMorph.
    brandTokens:function(hex){
      var b=normalizeBrandColor(hex); if(!b) return null;
      var t={'--aida-brand':b};
      Object.keys(BRAND_MIX).forEach(function(k){ t[k]=mixOklch(b,BRAND_MIX[k][1],BRAND_MIX[k][0]); });
      return t;
    },
    waveBand:waveBand,
    THEMES:AIDA_THEMES,
    resolveTheme:resolveTheme,
    palette:palette,
    brandPalette:brandPalette,
    paletteFor:paletteFor,
    STATES:STATES.slice()
  };
})();
