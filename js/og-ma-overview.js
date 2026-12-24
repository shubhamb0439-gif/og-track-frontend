/* ============================================================================
   OGTrack Master Admin: company cards + "Needs attention"
   ----------------------------------------------------------------------------
   Called from masteradmin.html's loaders; uses its globals (companies, token,
   zohoLinks, maIcon, maEmpty, esc, maSameId) at call time.
   READ ONLY: every request is a GET to a company's own existing endpoints.
   Nothing is hardcoded. A figure that can't load says so, and the rest works.
   ============================================================================ */
(function(){
  'use strict';
  const CLOSED=new Set(['Resolved','Fixed','Closed',"Won't Fix",'Wont Fix','Not a Bug','Expected Behavior','NAB']); // same list as the backend's bugs.js
  const MAX=6;
  let data={}, runId=0, pending=null, zohoReady=false, showAll=false;

  const $=id=>document.getElementById(id);
  const num=v=>{ const n=Number(v); return isFinite(n)?n:0; };
  const count=n=>num(n).toLocaleString('en-IN').replace('-','−');
  const plural=(n,one,many)=>`${count(n)} ${n===1?one:many}`;
  const has=(c,m)=>(c.enabled_modules||[]).includes(m);
  const live=c=>c.status==='active'&&!!c.provisioned_at;
  const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata'}).format(new Date());
  function money(v){
    const n=num(v), a=Math.abs(n), s=n<0?'−':'', f=x=>x.toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});
    return a>=1e7?`${s}₹${f(a/1e7)} Cr`:a>=1e5?`${s}₹${f(a/1e5)} L`:`${s}₹${Math.round(a).toLocaleString('en-IN')}`;
  }

  // Not authFetch on purpose: that signs the admin out on a 401, and one
  // company refusing a request must never end the whole session.
  async function get(c,path){
    const exp=num(maTokenPayload().exp);
    if(exp&&exp*1000<Date.now()+5000&&refreshToken) await maRefreshAccessToken();
    const r=await fetch(`${API}/api/${encodeURIComponent(c.slug)}${path}`,{headers:{Authorization:`Bearer ${token}`}});
    if(!r.ok) throw new Error(`${path} ${r.status}`);
    return r.json();
  }

  // Each part keeps only totals, so no customer details stay in the page.
  const PARTS=[
    {key:'sitara',mod:'sitara_dashboard',path:'/sitara/dashboard',
      read:d=>({total:num(d.totalSales),month:num(d.totalSalesThisMonth),orders:num(d.orderCount),pending:num(d.pendingOrderCount),stock:num(d.stockOnHand)})},
    {key:'orders',mod:'crm',path:'/crm/customer-purchase-orders',
      read:rows=>{
        const out={sold:0,ordered:0,value:0,left:0};
        (rows||[]).filter(po=>po.status!=='cancelled').forEach(po=>{
          let ordered=0,sold=0;
          (po.items||[]).forEach(i=>{ const s=num(i.quantitySold); ordered+=num(i.assemblyQuantity||i.quantity); sold+=s; out.value+=s*num(i.unitPrice); });
          out.ordered+=ordered; out.sold+=sold;
          if(po.status!=='closed') out.left+=Math.max(0,ordered-sold);
        });
        return out;
      }},
    {key:'low',mod:'inventory',path:'/inventory/items?alerts=true',read:rows=>({total:(rows||[]).length})},
    {key:'projects',mod:'projects',path:'/projects',
      read:rows=>{
        const act=(rows||[]).filter(p=>p.status==='active'), t=today();
        return {active:act.length,overdue:act.filter(p=>p.estimatedCompletion&&String(p.estimatedCompletion).slice(0,10)<t).map(p=>({name:p.name,due:String(p.estimatedCompletion).slice(0,10)}))};
      }},
    {key:'bugs',mod:'bugs',path:'/bugs',
      read:rows=>{
        const open=(rows||[]).filter(b=>!CLOSED.has(b.status)), top=open.filter(b=>/^(high|critical|blocker)$/i.test(String((b.extra&&b.extra.severity)||'')));
        return {open:open.length,high:top.length,first:top[0]?{id:top[0].id,title:top[0].title}:null};
      }},
    {key:'clients',mod:'acc_clients',path:'/acc/clients',read:rows=>({active:(rows||[]).filter(r=>(r.status||'active')==='active').length})},
  ];
  const partsOf=c=>live(c)?PARTS.filter(p=>has(c,p.mod)):[];
  const part=(c,k)=>(data[c.id]||{})[k];

  async function load(){
    const mine=++runId; data={}; render();
    await Promise.all((companies||[]).map(async c=>{
      await Promise.all(partsOf(c).map(async p=>{
        let res;
        try{ res={ok:true,v:p.read(await get(c,p.path))}; }
        catch(e){ res={ok:false}; console.warn('[overview]',c.slug,e.message); }
        if(mine===runId) (data[c.id]=data[c.id]||{})[p.key]=res;
      }));
      if(mine===runId) render();
    }));
    if(mine===runId&&$('ma-updated')) $('ma-updated').textContent='Updated '+new Date().toLocaleTimeString('en-IN',{timeZone:'Asia/Kolkata',hour:'numeric',minute:'2-digit'});
  }

  // ── Company cards: one main figure and up to three smaller ones ───────────
  function figures(c){
    const on=k=>partsOf(c).some(p=>p.key===k), out=[];
    const add=(k,label,fn)=>{ const r=part(c,k); out.push({label,value:!r?'<span class="ma-skel w60"></span>':r.ok?fn(r.v):'<span class="ma-failed">Couldn’t load</span>'}); };
    if(on('sitara')){ add('sitara','Total sales',v=>money(v.total)); add('sitara','This month',v=>money(v.month)); add('sitara','Orders pending',v=>`${count(v.pending)} of ${count(v.orders)}`); add('sitara','Stock on hand',v=>count(v.stock)); }
    if(on('orders')){ add('orders','Value sold',v=>money(v.value)); add('orders','Units sold',v=>`${count(v.sold)} of ${count(v.ordered)}`); add('orders','Still to deliver',v=>count(v.left)); }
    if(on('low')) add('low','Items to restock',v=>count(v.total));
    if(on('bugs')) add('bugs','Open bugs',v=>count(v.open));
    if(on('bugs')&&!on('orders')) add('bugs','High severity',v=>count(v.high));
    if(on('projects')) add('projects','Active projects',v=>count(v.active));
    if(on('clients')) add('clients','Accounting clients',v=>count(v.active));
    if(!out.length) out.push({label:'Modules switched on',value:count((c.enabled_modules||[]).length)});
    return out.slice(0,4);
  }
  function renderCards(){
    const box=$('ma-company-cards'); if(!box||!window._maCompaniesLoaded) return;
    box.innerHTML=(companies||[]).map(c=>{
      const f=figures(c), tone=c.status==='active'?'ok':c.status==='suspended'?'warn':'';
      return `<article class="ma-card ma-co">
        <header><span class="ma-co-mark" aria-hidden="true">${esc((c.name||'?').charAt(0).toUpperCase())}</span><h3>${esc(c.name)}</h3><span class="ma-badge ma-badge-dot ${tone}">${esc(c.status.charAt(0).toUpperCase()+c.status.slice(1))}</span></header>
        <div class="ma-co-main"><span>${f[0].label}</span><strong>${f[0].value}</strong></div>
        <dl>${f.slice(1).map(x=>`<div><dt>${x.label}</dt><dd>${x.value}</dd></div>`).join('')}</dl>
        <button type="button" class="ma-btn ma-btn-secondary" data-show="${esc(c.name)}">View in table${maIcon('arrowRight')}</button>
      </article>`;
    }).join('')||`<div class="ma-card">${maEmpty('building','No companies yet','Add a company to see its figures here.')}</div>`;
  }

  // ── Needs attention ───────────────────────────────────────────────────────
  const niceDate=d=>new Date(d+'T00:00:00Z').toLocaleDateString('en-IN',{day:'numeric',month:'long',timeZone:'UTC'});
  function alertsFor(c){
    const out=[], add=(high,title,detail)=>out.push({high,title,detail,company:c.name}), v=k=>{ const r=part(c,k); return r&&r.ok?r.v:null; };
    const s=v('sitara'), b=v('bugs'), p=v('projects'), low=v('low');
    if(c.lastProvisionStatus==='failed') add(true,'Setup failed','Open the provisioning log in the companies table');
    if(s&&s.orders>=10&&s.pending/s.orders>.5) add(true,`${count(s.pending)} of ${count(s.orders)} orders are pending`,'Check whether orders are being marked as completed');
    if(b&&b.high) add(true,`${plural(b.high,'high severity bug is','high severity bugs are')} open`,b.first?`${b.first.id}: ${b.first.title}`:'');
    if(s&&s.stock<0) add(false,`Stock on hand is ${count(s.stock)}`,'Stock can’t be below zero, so purchases may be missing');
    const w=(pending||[]).filter(u=>u.company_slug===c.slug).length;
    if(w) add(false,`${plural(w,'person is','people are')} waiting for approval`,'Approve or reject them in Pending sign-ups');
    if(p) p.overdue.forEach(x=>add(false,`${x.name} is past its target date`,`It was due on ${niceDate(x.due)}`));
    if(zohoReady&&has(c,'zoho_books')&&!(zohoLinks||[]).some(l=>maSameId(l.companyId,c.id))) add(false,'Zoho Books isn’t linked','Connect it in the Zoho Books section');
    if(low&&low.total) add(false,`${plural(low.total,'item needs','items need')} restocking`,'At or below the reorder level');
    return out;
  }
  function renderAttention(){
    const box=$('ma-attention-list'); if(!box) return;
    const list=companies||[], all=list.flatMap(alertsFor).sort((a,b)=>b.high-a.high);
    const got=list.flatMap(c=>partsOf(c).map(p=>part(c,p.key)));
    const loading=!window._maCompaniesLoaded||got.some(r=>!r), failed=got.some(r=>r&&!r.ok);
    $('ma-attention-count').textContent=loading?'…':all.length;
    let html=(showAll?all:all.slice(0,MAX)).map(a=>`<li><span class="ma-level ${a.high?'high':'medium'}">${a.high?'High':'Medium'}</span><div><strong>${esc(a.title)}</strong><span>${esc(a.detail)}</span></div><span class="ma-attn-co">${esc(a.company)}</span></li>`).join('');
    if(loading) html+='<li><span class="ma-skel w40"></span></li>';
    else if(failed) html+='<li class="ma-attn-note">Some checks couldn’t load, so this list may be incomplete. Try Refresh.</li>';
    else if(!all.length) html=`<li>${maEmpty('circleCheck','Nothing needs attention','New problems will appear here.')}</li>`;
    box.innerHTML=html;
    const more=$('ma-attention-more'); more.hidden=all.length<=MAX; more.textContent=showAll?'Show fewer':`Show all ${all.length}`;
  }
  function render(){ renderCards(); renderAttention(); }
  function tick(){ const el=$('ma-clock'); if(el) el.textContent=new Date().toLocaleString('en-IN',{timeZone:'Asia/Kolkata',weekday:'long',day:'numeric',month:'long',year:'numeric',hour:'numeric',minute:'2-digit'}); }

  window.maOverview={
    companiesLoaded:load,
    pendingLoaded(l){ pending=Array.isArray(l)?l:[]; render(); },
    zohoLoaded(){ zohoReady=true; render(); },
    async refresh(btn){
      btn.disabled=true;
      try{
        const jobs=[loadCompanies(),loadGroups()];
        if(!maIsGroupAdmin()) jobs.push(loadPendingUsers(),loadDashboardSummary(),loadZohoConnections());
        await Promise.all(jobs);
      }finally{ btn.disabled=false; }
    },
    // Signing out must not leave one admin's figures on screen for the next.
    reset(){ runId++; data={}; pending=null; zohoReady=false; showAll=false; if($('ma-company-cards')) $('ma-company-cards').innerHTML=''; if($('ma-attention-list')) $('ma-attention-list').innerHTML=''; }
  };
  document.addEventListener('click',e=>{
    const b=e.target.closest('[data-show]');
    if(b){ $('ma-project-search').value=b.dataset.show; maFilterProjects(); maJump('ma-projects'); }
    else if(e.target.id==='ma-attention-more'){ showAll=!showAll; renderAttention(); }
  });
  document.addEventListener('DOMContentLoaded',tick); setInterval(tick,15000);
})();
