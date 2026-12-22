/* ============================================================================
   Light / dark switch with a "circle reveal" — shared by every page
   ----------------------------------------------------------------------------
     ogThemeSwitch(apply, origin)
       apply   function that actually changes the theme (each page keeps its
               own: same storage, same colours as before)
       origin  the button that was clicked / pressed (its centre is where the
               circle starts); optional → centre of the screen

   With the View Transitions API (Chrome / Edge 111+, Safari 18+, Firefox
   144+) the new theme spreads out as a circle from the button until it covers
   the screen (500ms). Without it, or with "reduce motion" on, the theme just
   switches instantly. Taps while a switch is running are ignored.
   The button's icon (moon ⇄ sun) swaps with a small rotate + fade.
   ============================================================================ */
(function(){
  'use strict';
  if (window.ogThemeSwitch) return;

  var css =
    '::view-transition-old(root),::view-transition-new(root){animation:none;mix-blend-mode:normal;}' +
    '::view-transition-old(root){z-index:1;}::view-transition-new(root){z-index:2;}' +
    '.og-theme-ico>svg{animation:ogThemeIco .2s ease-out both;}' +
    '@keyframes ogThemeIco{from{opacity:0;transform:rotate(-90deg) scale(.6);}to{opacity:1;transform:none;}}' +
    '@media (prefers-reduced-motion:reduce){.og-theme-ico>svg{animation:none;}}';
  var st = document.createElement('style');
  st.id = 'og-theme-switch-css';
  st.textContent = css;
  (document.head || document.documentElement).appendChild(st);

  var busy = false;
  function reduceMotion(){ return !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches); }

  // Rotate + fade the icon the page has just put in the button.
  function animateIcon(btn){
    if (!btn || !btn.querySelector || !btn.querySelector('svg')) return;
    btn.classList.remove('og-theme-ico'); void btn.offsetWidth; btn.classList.add('og-theme-ico');
    setTimeout(function(){ btn.classList.remove('og-theme-ico'); }, 260);
  }

  window.ogThemeSwitch = function(apply, origin){
    if (busy || typeof apply !== 'function') return;
    var btn = origin && origin.getBoundingClientRect ? origin : null;
    // Where the circle starts: the button's centre (it is measured now, before
    // a menu holding it closes). Falls back to the middle of the screen.
    var vw = window.innerWidth, vh = window.innerHeight, x = vw / 2, y = vh / 2;
    if (btn){
      var r = btn.getBoundingClientRect();
      if (r.width || r.height){ x = r.left + r.width / 2; y = r.top + r.height / 2; }
    }
    var run = function(){ apply(); animateIcon(btn); };

    if (!document.startViewTransition || reduceMotion()){ run(); return; }

    busy = true;
    var radius = Math.hypot(Math.max(x, vw - x), Math.max(y, vh - y));
    var t;
    try { t = document.startViewTransition(run); }
    catch (e){ busy = false; run(); return; }
    t.ready.then(function(){
      document.documentElement.animate(
        { clipPath: ['circle(0px at ' + x + 'px ' + y + 'px)', 'circle(' + radius + 'px at ' + x + 'px ' + y + 'px)'] },
        { duration: 500, easing: 'cubic-bezier(.65,0,.35,1)', pseudoElement: '::view-transition-new(root)' }
      );
    }).catch(function(){});
    // Unlock once it's done — or failed / was skipped (the theme is applied
    // either way, so nothing is left half-switched).
    var done = function(){ busy = false; };
    t.finished.then(done, done);
  };
})();
