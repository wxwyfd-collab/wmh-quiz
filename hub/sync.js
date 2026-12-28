/* 기기 간 자동 동기화 (Supabase). 같은 동기화 코드를 넣은 기기끼리 풀이 기록·필기가 자동으로 맞춰져요. */
(function(){
'use strict';
const CFG=window.WMH_SYNC||{};
const CK=window.SYNC_CK||'wmh-hub-sync';
let cfg={};try{cfg=JSON.parse(localStorage.getItem(CK)||'{}')}catch(e){}
const saveCfg=()=>{try{localStorage.setItem(CK,JSON.stringify(cfg))}catch(e){}};
const ready=()=>!!(CFG.url&&CFG.key);
const on=()=>ready()&&!!cfg.code;
let status='',busy=false,pushT=null,lastPush=0;

function rpc(fn,body,keepalive){
  const h={'Content-Type':'application/json',apikey:CFG.key};
  if(!/^sb_/.test(CFG.key))h.Authorization='Bearer '+CFG.key;
  if(body&&body.p_code)body=Object.assign({},body,{p_code:body.p_code+(window.SYNC_SFX||'-HB')});
  return fetch(CFG.url.replace(/\/$/,'')+'/rest/v1/rpc/'+fn,{method:'POST',headers:h,body:JSON.stringify(body),keepalive:!!keepalive})
    .then(r=>{if(!r.ok)throw new Error('HTTP '+r.status);return r.status===204?null:r.text().then(t=>t?JSON.parse(t):null)});
}
function newCode(){
  const A='ABCDEFGHJKLMNPQRSTUVWXYZ23456789',b=new Uint8Array(16);crypto.getRandomValues(b);
  let s='';b.forEach((x,i)=>{s+=A[x%A.length];if(i%4===3&&i<15)s+='-'});return s;
}
const norm=c=>String(c||'').toUpperCase().replace(/[^A-Z0-9]/g,'').replace(/(.{4})(?=.)/g,'$1-');

/* ---------- 기록 합치기: 두 기기에서 따로 푼 것도 잃지 않게 ---------- */
function merge(a,b){
  if(!b)return a;if(!a)return b;
  const newer=(a.ts||0)>=(b.ts||0)?a:b,older=newer===a?b:a;
  const n=JSON.parse(JSON.stringify(newer));
  ['ans','wrong','wdate','marks','days','tsec'].forEach(k=>n[k]=n[k]||{});n.hist=n.hist||[];
  const oa=older.ans||{};
  for(const k in oa)if(!n.ans[k]||(oa[k].t||0)>(n.ans[k].t||0))n.ans[k]=oa[k];
  /* 오래된 쪽에서 마지막 동기화 뒤에 새로 틀린 문제만 더함 (다른 기기에서 지운 건 되살리지 않음) */
  const since=older.syncedAt||0;
  for(const k in (older.wrong||{}))if(oa[k]&&(oa[k].t||0)>since){n.wrong[k]=Math.max(n.wrong[k]||0,older.wrong[k]);if(older.wdate&&older.wdate[k])n.wdate[k]=older.wdate[k]}
  const key=h=>[h.date,h.title,Math.round(h.time||0),h.score].join('|'),seen=new Set(n.hist.map(key));
  (older.hist||[]).forEach(h=>{if(!seen.has(key(h))){n.hist.push(h);seen.add(key(h))}});
  if(n.hist.length>200)n.hist=n.hist.slice(-200);
  for(const d in (older.days||{}))n.days[d]=Math.max(n.days[d]||0,older.days[d]);
  for(const d in (older.tsec||{}))n.tsec[d]=Math.max(n.tsec[d]||0,older.tsec[d]);
  n.runs=Math.max(n.runs||0,older.runs||0);
  n.mockDel=Object.assign({},older.mockDel||{},n.mockDel||{});
  {const by={};for(const m of (older.mocks||[]).concat(n.mocks||[])){const o=by[m.id];if(!o)by[m.id]=JSON.parse(JSON.stringify(m));else{const k=x=>x.date+'|'+x.score+'|'+Math.round(x.time||0),seen=new Set((o.res||[]).map(k));(m.res||[]).forEach(x=>{if(!seen.has(k(x))){o.res.push(x);seen.add(k(x))}})}}
   n.mocks=Object.values(by).filter(m=>!n.mockDel[m.id]).sort((a,b)=>a.id-b.id)}
  if(!n.exam&&older.exam)n.exam=older.exam;
  n.ts=Math.max(a.ts||0,b.ts||0);
  return n;
}

/* ---------- 상태 동기화 ---------- */
async function pull(){
  if(!on()||busy)return;busy=true;
  try{
    const remote=await rpc('sync_get',{p_code:cfg.code});
    const A=window.APP,local=A.S;
    const m=merge(local,remote);
    if(A.view==='solve'&&local.sess)m.sess=local.sess;      // 푸는 중인 화면은 건드리지 않음
    m.syncedAt=Date.now();
    A.S=Object.assign(local,m);A.saveLocal();
    await rpc('sync_put',{p_code:cfg.code,p_data:strip(A.S),p_ts:A.S.ts||Date.now()});
    lastPush=Date.now();
    await pullInk();
    cfg.at=Date.now();saveCfg();status='';
    if(A.view!=='solve')A.render();
  }catch(e){status='동기화 실패 · 인터넷 연결을 확인하세요'}
  busy=false;refreshCard();
}
const strip=S=>{const o=Object.assign({},S);delete o.syncedAt;return o};
function push(keepalive){
  if(!on())return;clearTimeout(pushT);pushT=null;lastPush=Date.now();
  const S=window.APP.S;
  rpc('sync_put',{p_code:cfg.code,p_data:strip(S),p_ts:S.ts||Date.now()},keepalive)
    .then(()=>{cfg.at=Date.now();saveCfg();status='';refreshCard()})
    .catch(()=>{status='동기화 대기 중 · 연결되면 다시 보내요';refreshCard()});
}
function dirty(){
  if(!on()||pushT)return;
  const wait=Math.max(3000,20000-(Date.now()-lastPush));   // 최대 20초에 한 번
  pushT=setTimeout(()=>push(false),wait);
}

/* ---------- 필기 동기화 ---------- */
const inkQ=new Map();let inkT=null;
function ink(qid,strokes){if(!on())return;inkQ.set(qid,{s:strokes,t:Date.now()});clearTimeout(inkT);inkT=setTimeout(()=>sendInk(false),1500)}
function sendInk(keepalive){
  const items=[...inkQ.entries()];inkQ.clear();
  items.forEach(([q,v])=>rpc('ink_put',{p_code:cfg.code,p_qid:q,p_strokes:v.s,p_ts:v.t},keepalive).then(()=>window.INK.setTs(q,v.t)).catch(()=>{if(!inkQ.has(q))inkQ.set(q,v)}));
}
async function pullInk(){
  const since=cfg.inkAt||0,rows=await rpc('ink_list',{p_code:cfg.code,p_since:since})||[];
  let mx=since;
  for(const r of rows){mx=Math.max(mx,+r.ts);await window.INK.importRemote(r.qid,r.strokes||[],+r.ts)}
  cfg.inkAt=mx;saveCfg();
}
async function pushAllInk(){
  const all=await window.INK.all();
  for(const [q,s] of all){const t=window.INK.getTs(q)||Date.now();await rpc('ink_put',{p_code:cfg.code,p_qid:q,p_strokes:s,p_ts:t});window.INK.setTs(q,t)}
}

/* ---------- 화면 ---------- */
function card(){
  if(!ready())return `<div class="card"><b>기기 동기화</b><p class="bkn" style="margin-top:6px">동기화 서버가 아직 설정되지 않았어요.</p></div>`;
  if(!cfg.code)return `<div class="card syc"><b>기기 동기화 꺼짐</b><p class="bkn" style="margin:6px 0 12px">켜두면 아이패드·폰에서 푼 기록과 필기가 자동으로 맞춰져요. 따로 저장할 필요 없어요.</p>
  <div class="bkrow"><button class="bko" data-sy="new">처음 켜기<br><small>이 기기가 처음</small></button><button class="bko" data-sy="join">코드 입력<br><small>다른 기기에서 이미 켬</small></button></div></div>`;
  const t=cfg.at?new Date(cfg.at):null;
  return `<div class="card syc"><div style="display:flex;justify-content:space-between;align-items:center;gap:10px"><b>기기 동기화 켜짐 ✓</b><small style="color:var(--mute)">${t?'마지막 '+t.getHours()+':'+String(t.getMinutes()).padStart(2,'0'):''}</small></div>
  <p class="bkn" style="margin:6px 0 8px">다른 기기 앱에서 <b>기록 → 코드 입력</b>에 이 코드를 넣으세요.</p>
  <div class="sycode">${cfg.code}</div>${status?`<p class="bkn" style="color:var(--bad)">${status}</p>`:''}
  <div class="btns" style="margin-top:12px"><button class="btn pri" data-sy="copy">코드 복사</button><button class="btn" data-sy="now">지금 동기화</button><button class="btn" data-sy="off">이 기기 끄기</button></div></div>`;
}
function refreshCard(){const el=document.querySelector('.syc');if(el)el.outerHTML=card()}
function modal(html){document.getElementById('layer').innerHTML=`<div class="ov c" data-close="1"><div class="modal">${html}</div></div>`}
function toast(m){document.querySelectorAll('.inktoast').forEach(x=>x.remove());const t=document.createElement('div');t.className='inktoast';t.textContent=m;document.body.appendChild(t);setTimeout(()=>t.remove(),2200)}
document.addEventListener('click',async e=>{
  const b=e.target.closest('[data-sy]');if(!b)return;const a=b.dataset.sy;
  if(a==='new'){cfg={code:newCode()};saveCfg();refreshCard();toast('동기화 켜는 중…');
    try{await rpc('sync_put',{p_code:cfg.code,p_data:strip(window.APP.S),p_ts:window.APP.S.ts||Date.now()});await pushAllInk();cfg.at=Date.now();saveCfg();toast('동기화 켜졌어요')}catch(err){status='동기화 실패 · 인터넷 연결을 확인하세요'}
    refreshCard();}
  if(a==='join')modal(`<h4>동기화 코드 입력</h4><p>먼저 켠 기기의 <b>기록 탭</b>에 있는 코드를 넣으세요. 두 기기 기록이 합쳐져요.</p><input id="syin" placeholder="XXXX-XXXX-XXXX-XXXX" autocapitalize="characters" autocomplete="off"><div class="btns"><button class="btn pri" data-sy="joinok">연결</button><button class="btn" data-close="1">취소</button></div>`);
  if(a==='joinok'){const c=norm(document.getElementById('syin').value);if(c.replace(/-/g,'').length<16)return toast('코드 16자리를 확인하세요');
    try{const r=await rpc('sync_get',{p_code:c});if(!r)return toast('그 코드로 켠 기기가 없어요');}catch(err){return toast('연결 실패 · 인터넷을 확인하세요')}
    cfg={code:c};saveCfg();document.getElementById('layer').innerHTML='';toast('연결됐어요 · 기록을 합치는 중');await pushAllInk().catch(()=>{});await pull();toast('동기화 완료')}
  if(a==='copy'){const c=cfg.code;try{await navigator.clipboard.writeText(c);toast('복사했어요')}catch(err){modal(`<h4>동기화 코드</h4><input value="${c}" readonly onclick="this.select()"><div class="btns"><button class="btn" data-close="1">닫기</button></div>`)}}
  if(a==='now'){toast('동기화 중…');await pull();if(!status)toast('최신 상태예요')}
  if(a==='off')modal(`<h4>이 기기 동기화를 끌까요?</h4><p>이 기기 기록은 그대로 남고, 더 이상 다른 기기와 맞춰지지 않아요. 코드를 다시 넣으면 다시 켜져요.</p><div class="btns"><button class="btn pri" data-sy="offok">끄기</button><button class="btn" data-close="1">취소</button></div>`);
  if(a==='offok'){cfg={};saveCfg();document.getElementById('layer').innerHTML='';refreshCard()}
});
document.addEventListener('visibilitychange',()=>{if(!on())return;if(document.hidden){if(pushT)push(true);if(inkQ.size)sendInk(true)}else pull()});
addEventListener('pagehide',()=>{if(!on())return;if(pushT)push(true);if(inkQ.size)sendInk(true)});
addEventListener('online',()=>{if(on()){pull();if(inkQ.size)sendInk(false)}});
setInterval(()=>{if(on()&&!document.hidden)pull()},90000);

window.SYNC={dirty,ink,pull,card,get on(){return on()},_merge:merge};
})();
