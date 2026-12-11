/* Money inputs with thousands separators.
 *
 * Any <input class="money-input"> becomes type="text" + inputmode="decimal"
 * and shows commas while typing (cursor kept in place): Indian grouping for
 * INR (5,000 · 50,000 · 5,00,000), international grouping for any other
 * currency (500,000). Only digits, one "." and up to 2 decimals are kept
 * (data-money-decimals="4" on the input allows more, e.g. exchange rates).
 *
 * Currency: data-money-currency="USD" (a code / symbol), or "#selectId" to
 * follow a currency <select> (re-formatted when that select changes).
 * Default: INR.
 *
 * Reading: ALWAYS use moneyParse(el.value) — it drops the commas and returns
 * a plain number (empty / invalid → 0), so the backend keeps receiving 5000.
 * Writing: el.value = 5000 (or "5000") shows "5,000" automatically.
 * Works for inputs added later (MutationObserver).
 */
(function(){
  if(window.__ogMoneyInput) return;
  window.__ogMoneyInput=true;

  var nativeValue=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value');
  function getRaw(el){ return nativeValue.get.call(el); }
  function setRaw(el,v){ nativeValue.set.call(el,v); }

  function groupingFor(cur){
    cur=String(cur||'').trim().toUpperCase();
    return (!cur||cur==='INR'||cur==='₹'||cur==='RS'||cur==='RS.')?'IN':'INTL';
  }
  function modeFor(el){
    var c=el.getAttribute('data-money-currency')||'';
    if(c.charAt(0)==='#'){ var s=document.getElementById(c.slice(1)); return groupingFor(s?s.value:''); }
    return groupingFor(c);
  }
  function groupInt(d,mode){
    if(mode==='IN'){
      if(d.length<=3) return d;
      return d.slice(0,-3).replace(/\B(?=(\d{2})+(?!\d))/g,',')+','+d.slice(-3);
    }
    return d.replace(/\B(?=(\d{3})+(?!\d))/g,',');
  }
  function dpFor(el){ var n=parseInt(el&&el.getAttribute&&el.getAttribute('data-money-decimals'),10); return n>=0&&n<=6?n:2; }
  // Raw text → canonical "1234.5" (digits, one ".", ≤dp decimals (default 2), no leading zeros).
  function clean(s,dp){
    if(dp==null) dp=2;
    s=String(s==null?'':s);
    var out='',dot=false,dec=0;
    for(var i=0;i<s.length;i++){
      var ch=s.charAt(i);
      if(ch>='0'&&ch<='9'){ if(dot){ if(dec>=dp) continue; dec++; } out+=ch; }
      else if(ch==='.'&&!dot){ dot=true; out+='.'; }
    }
    var parts=out.split('.'), ip=parts[0].replace(/^0+(?=\d)/,'');
    if(dot&&ip==='') ip='0';
    return dot?ip+'.'+parts[1]:ip;
  }
  // Canonical → display ("1234.5" → "1,234.5").
  function display(canon,mode){
    if(canon==='') return '';
    var neg=canon.charAt(0)==='-'; if(neg) canon=canon.slice(1);
    var p=canon.split('.');
    return (neg?'-':'')+groupInt(p[0],mode)+(p.length>1?'.'+p[1]:'');
  }
  // Any value set from code (number or string) → canonical, rounded to dp (default 2).
  function toCanon(v,dp){
    if(dp==null) dp=2;
    var m=Math.pow(10,dp);
    if(v==null||v==='') return '';
    var s=String(v).trim();
    if(typeof v==='number'||/^-?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(s)){
      var n=Number(v); if(!isFinite(n)) return '';
      var neg=n<0, t=Math.abs(Math.round(n*m)/m).toFixed(dp); if(dp>0) t=t.replace(/\.?0+$/,'');
      if(t==='') t='0';
      return (neg&&t!=='0'?'-':'')+t;
    }
    return clean(s,dp);
  }

  function moneyParse(v){
    if(typeof v==='number') return isFinite(v)?v:0;
    if(v&&typeof v==='object'&&'value' in v) v=v.value;
    var s=String(v==null?'':v).replace(/[^0-9.\-]/g,'');
    var n=parseFloat(s);
    return isFinite(n)?n:0;
  }
  function moneyFormat(v,currency){ return display(toCanon(v),groupingFor(currency)); }

  function upgrade(el){
    if(!el||el.__ogMoney||el.tagName!=='INPUT') return;
    el.__ogMoney=true;
    if(el.type!=='text') el.type='text';
    el.setAttribute('inputmode','decimal');
    if(!el.hasAttribute('autocomplete')) el.setAttribute('autocomplete','off');
    Object.defineProperty(el,'value',{
      configurable:true,
      get:function(){ return getRaw(this); },
      set:function(v){ setRaw(this,display(toCanon(v,dpFor(this)),modeFor(this))); }
    });
    var cur=getRaw(el);
    if(cur!=='') setRaw(el,display(toCanon(cur,dpFor(el)),modeFor(el)));
  }
  function upgradeAll(root){
    if(!root||!root.querySelectorAll) return;
    if(root.classList&&root.classList.contains('money-input')) upgrade(root);
    var list=root.querySelectorAll('input.money-input');
    for(var i=0;i<list.length;i++) upgrade(list[i]);
  }
  function reformat(el){
    var raw=getRaw(el); if(raw==='') return;
    setRaw(el,display(clean(raw,dpFor(el)),modeFor(el)));
  }

  // Format while typing / pasting. Capture phase: runs before the field's own
  // oninput (totals etc.), so those already see the formatted value.
  document.addEventListener('input',function(e){
    var el=e.target;
    if(!el||!el.classList||!el.classList.contains('money-input')) return;
    upgrade(el);
    var raw=getRaw(el);
    var caret=(typeof el.selectionStart==='number')?el.selectionStart:raw.length;
    var dp=dpFor(el), formatted=display(clean(raw,dp),modeFor(el));
    if(formatted===raw) return;
    // Keep the cursor after the same number of digits / "." as before.
    var want=clean(raw.slice(0,caret),dp).replace(/[^0-9.]/g,'').length;
    var pos=0,seen=0;
    while(pos<formatted.length&&seen<want){ if(/[0-9.]/.test(formatted.charAt(pos))) seen++; pos++; }
    setRaw(el,formatted);
    if(document.activeElement===el){ try{ el.setSelectionRange(pos,pos); }catch(_){} }
  },true);
  // Tidy a trailing "." when leaving the field.
  document.addEventListener('focusout',function(e){
    var el=e.target;
    if(!el||!el.classList||!el.classList.contains('money-input')) return;
    var raw=getRaw(el);
    if(/\.$/.test(raw)) setRaw(el,raw.slice(0,-1));
  },true);
  document.addEventListener('focusin',function(e){
    var el=e.target;
    if(el&&el.classList&&el.classList.contains('money-input')) upgrade(el);
  },true);
  // Currency picker changed → re-group the money inputs that follow it.
  document.addEventListener('change',function(e){
    var sel=e.target;
    if(!sel||sel.tagName!=='SELECT'||!sel.id) return;
    var list=document.querySelectorAll('input.money-input[data-money-currency="#'+sel.id+'"]');
    for(var i=0;i<list.length;i++){ upgrade(list[i]); reformat(list[i]); }
  },true);

  function start(){
    upgradeAll(document.body||document.documentElement);
    if(window.MutationObserver){
      new MutationObserver(function(muts){
        for(var i=0;i<muts.length;i++){
          var added=muts[i].addedNodes;
          for(var j=0;j<added.length;j++) if(added[j].nodeType===1) upgradeAll(added[j]);
        }
      }).observe(document.documentElement,{childList:true,subtree:true});
    }
  }
  if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',start); else start();

  window.moneyParse=moneyParse;
  window.moneyFormat=moneyFormat;
  window.moneyInputUpgrade=upgradeAll;
})();
