/* ============================================================================
   AidaOrb — the flat 2D AIDA logo (styles: css/og-aida-orb.css)
   ----------------------------------------------------------------------------
   One inline SVG; every bit of motion is CSS, driven by a single state class
   on the root <svg> (aida-orb s-idle, aida-orb s-talking, …). No JS animation
   loop — the only per-frame JS is the optional live mic level (setLevel).

     var orb = AidaOrb.create({
       container,            // element the <svg> (+ its live region) goes into
       state:'disconnected', // disconnected|connecting|idle|talking|responding|error
       theme:'light',        // light|dark — dark = soft cream bubble, deeper orb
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
     orb.setLevel(0.4);  orb.setLevel(null);   // live mic level on / off

   Every id inside the SVG is prefixed per instance (aida1-, aida2-, …), so
   two orbs on one page never share gradients/filters/clip paths.
   ============================================================================ */
(function(){
  'use strict';

  var STATES=['disconnected','connecting','idle','talking','responding','error'];
  // States whose animation plays once: asking for them again restarts it.
  var RESTARTABLE={connecting:1,error:1};
  var LABELS={
    disconnected:'AIDA is not connected',
    connecting:'AIDA is connecting',
    idle:'AIDA is ready',
    talking:'AIDA is listening',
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

  // opts: {prefix, standalone, hit, state, label, palette}
  // standalone → a still, CSS-free SVG cropped to the logo (no ripples or
  // spinner), coloured from opts.palette (default: master light), for <img>.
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
    h.push('<defs><clipPath id="'+p+'c"><circle cx="130" cy="130" r="'+ORB_R+'"/></clipPath></defs>');
    h.push('<g class="shake">');
    if(!sa){
      // Thin flat rings (talking: inward, responding: outward).
      for(var i=1;i<=3;i++) h.push('<circle class="rip rip'+i+'" cx="130" cy="130" r="122" fill="none" stroke="'+acc+'" stroke-width="1.6"/>');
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
        '<g clip-path="url(#'+p+'c)"><g class="ribs"><g class="aida-bob">',
          '<g class="ribB"><g class="aida-waveB"><path class="waveBack" d="'+BACK_WAVE+'" fill="'+C.back+'"/></g></g>',
          '<g class="ribA"><g class="aida-waveA"><path class="waveFront" d="'+FRONT_WAVE+'" fill="'+C.front+'"/></g></g>',
        '</g></g></g>',
      '</g>'
    );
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
    var brand=null;
    var live=false;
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
      if(dark) cls.push('aida-orb--dark');
      if(brand) cls.push('aida-orb--branded');
      if(live) cls.push('aida-orb--live');
      if(!animate) cls.push('aida-orb--static');
      svg.setAttribute('class',cls.join(' '));
      // The company's four colours for the current theme (CSS crossfades them).
      var pal=palette(companyKey,dark?'dark':'light');
      svg.style.setProperty('--aida-bubble',pal.bubble);
      svg.style.setProperty('--aida-orb',pal.orb);
      svg.style.setProperty('--aida-wave-front',pal.front);
      svg.style.setProperty('--aida-wave-back',pal.back);
      svg.style.setProperty('--aida-accent',pal.accent);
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
        state=shown=next;
        paint();
      }
      if(opts.announce!==false) sr.textContent=label;
    }

    function setTheme(t){ dark=t==='dark'; paint(); }
    // Company changed (slug, optional name): pick its palette.
    function setCompany(slug,name){ companyKey=resolveTheme(slug,name); paint(); }

    function setBrandColor(hex){
      brand=normalizeBrandColor(hex);
      if(brand){
        svg.style.setProperty('--aida-brand',brand);
        Object.keys(BRAND_MIX).forEach(function(k){ svg.style.setProperty(k,mixOklch(brand,BRAND_MIX[k][1],BRAND_MIX[k][0])); });
      }else{
        svg.style.removeProperty('--aida-brand');
        Object.keys(BRAND_MIX).forEach(function(k){ svg.style.removeProperty(k); });
      }
      paint();
    }

    // Live mic level 0…1 while talking; null turns it off again (back to the
    // keyframed ribbons).
    function setLevel(v){
      if(v==null){
        if(live){ live=false; svg.style.removeProperty('--aida-level'); paint(); }
        return;
      }
      svg.style.setProperty('--aida-level',Math.max(0,Math.min(1,+v||0)).toFixed(3));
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
    STATES:STATES.slice()
  };
})();
