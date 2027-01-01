/* 애플펜슬 필기: 문제마다 자동 저장(IndexedDB), 손가락은 스크롤, 펜은 필기 */
(function(){
'use strict';
const NS=window.INK_NS||'wmh-ink',K=(n)=>NS==='wmh-ink'?'wmh-'+n:NS+'-'+n;
const COLORS={ink:null,red:'#ff4d4f',blue:'#3b8bff',hl:'rgba(255,214,0,.38)'};
const isLight=()=>document.documentElement.dataset.theme==='light';
const colorOf=c=>c==='ink'?(isLight()?'#14181f':'#f2f4f7'):COLORS[c]||c;

/* ---------- IndexedDB ---------- */
let dbp=null;
function db(){
  if(!dbp)dbp=new Promise((res,rej)=>{
    const r=indexedDB.open(NS,1);
    r.onupgradeneeded=()=>r.result.createObjectStore('ink');
    r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error);
  });
  return dbp;
}
const idbGet=k=>db().then(d=>new Promise(res=>{const q=d.transaction('ink').objectStore('ink').get(k);q.onsuccess=()=>res(q.result||[]);q.onerror=()=>res([])})).catch(()=>[]);
const idbSet=(k,v)=>db().then(d=>new Promise(res=>{const t=d.transaction('ink','readwrite'),o=t.objectStore('ink');v.length?o.put(v,k):o.delete(k);t.oncomplete=res;t.onerror=res;t.onabort=res})).catch(()=>{});

/* ---------- state ---------- */
const st={on:false,tool:'pen',color:'ink',finger:false,qid:null,strokes:[],undo:[],cur:null,loading:0};
const cache=new Map();          // qid -> strokes (메모리)
const dirty=new Set();
let saveT=null;
function scheduleSave(){clearTimeout(saveT);saveT=setTimeout(flush,250)}
function flush(){clearTimeout(saveT);dirty.forEach(k=>{const v=cache.get(k)||[],t=Date.now();idbSet(k,v);markInked(k,v.length>0);setTs(k,t);window.SYNC&&SYNC.ink(k,v,t)});dirty.clear()}
function tsMap(){try{return JSON.parse(localStorage.getItem(K('inkts'))||'{}')}catch(e){return {}}}
function setTs(k,t){const m=tsMap();m[k]=t;try{localStorage.setItem(K('inkts'),JSON.stringify(m))}catch(e){}}
const idbAll=()=>db().then(d=>new Promise(res=>{const out=[],q=d.transaction('ink').objectStore('ink').openCursor();q.onsuccess=()=>{const c=q.result;if(c){out.push([c.key,c.value]);c.continue()}else res(out)};q.onerror=()=>res(out)})).catch(()=>[]);
function markInked(k,has){try{const m=JSON.parse(localStorage.getItem(K('inked'))||'{}');if(has)m[k]=1;else delete m[k];localStorage.setItem(K('inked'),JSON.stringify(m))}catch(e){}}
addEventListener('pagehide',flush);
document.addEventListener('visibilitychange',()=>{if(document.hidden)flush()});

/* ---------- canvas ---------- */
const cv=document.createElement('canvas');cv.id='inkcv';
const ctx=cv.getContext('2d',{desynchronized:true})||cv.getContext('2d');
const base=document.createElement('canvas'),bctx=base.getContext('2d');base.id='inkbase';
/* 다 쓴 획(base)과 지금 쓰는 획(cv)을 겹친 두 장으로 → 펜 움직일 때 지금 획만 다시 그려서 빠름 */
base.style.cssText='position:fixed;left:0;top:0;z-index:4;pointer-events:none';
let W=0,H=0,DPR=1;
function size(){
  DPR=Math.min(2,window.devicePixelRatio||1);W=innerWidth;H=innerHeight;
  for(const c of [cv,base]){c.width=Math.round(W*DPR);c.height=Math.round(H*DPR)}
  for(const c of [cv,base]){c.style.width=W+'px';c.style.height=H+'px'}
  rebuild();
}
/* 좌표: x는 본문(.wrap) 왼쪽 기준, y는 본문 맨 위 기준 → 화면 회전·스크롤에도 위치 유지 */
const ROOT=window.INK_ROOT||'main.wrap';
/* 기준점: [data-ink] 칸이 있으면 그 칸 기준 (답안 펼치기/접기에도 필기가 따라감), 없으면 본문 기준 */
function origin(a){
  const m=a?document.querySelector('[data-ink="'+a+'"]'):document.querySelector(ROOT);
  if(!m)return null;
  const r=m.getBoundingClientRect();if(a&&!r.width&&!r.height)return null;
  return {x:r.left,y:r.top};
}
/* 한 획을 끊김 없는 하나의 곡선으로 그림 (점 사이는 중간점 2차 곡선) → 마디·울퉁불퉁함 없음 */
function drawStroke(c,s,o,pred){
  let p=s.p;if(pred&&pred.length)p=p.concat(pred);
  const n=p.length/3;if(!n)return;
  c.save();if(o)c.translate(o.x,o.y);c.lineCap='round';c.lineJoin='round';
  const hl=s.c==='hl',w=hl?s.w:s.w*.85;
  c.strokeStyle=c.fillStyle=colorOf(s.c);c.lineWidth=w;
  if(hl)c.globalCompositeOperation=isLight()?'multiply':'source-over';
  if(n===1){c.beginPath();c.arc(p[0],p[1],w/2,0,7);c.fill()}
  else{
    c.beginPath();c.moveTo(p[0],p[1]);
    if(n===2)c.lineTo(p[3],p[4]);
    else{for(let i=1;i<n-1;i++){const x=p[i*3],y=p[i*3+1];c.quadraticCurveTo(x,y,(x+p[i*3+3])/2,(y+p[i*3+4])/2)}c.lineTo(p[n*3-3],p[n*3-2])}
    c.stroke();
  }
  c.restore();
}
/* 손떨림 보정: 새 점을 직전 점 쪽으로 살짝 당김 (마지막 점은 펜을 뗄 때 정확히 붙임) */
const SM=.72;
function smoothPush(arr,x,y,pr){
  const L=arr.length;
  if(L){const px=arr[L-3],py=arr[L-2];if(Math.abs(px-x)<.4&&Math.abs(py-y)<.4)return false;x=px+(x-px)*SM;y=py+(y-py)*SM}
  arr.push(+x.toFixed(1),+y.toFixed(1),+pr.toFixed(2));return true;
}
/* 지금 쓰는 획: 새로 들어온 점 구간만 바로 그림 (다음 화면 프레임을 안 기다려서 펜 끝에 딱 붙음) */
function liveDraw(c,s,o){
  const p=s.p,n=p.length/3;if(n<2)return;
  c.setTransform(DPR,0,0,DPR,0,0);c.save();if(o)c.translate(o.x,o.y);
  c.lineCap='round';c.lineJoin='round';c.strokeStyle=colorOf(s.c);c.lineWidth=s.w*.85;c.beginPath();
  for(let i=s._k||1;i<n;i++){const j=i*3;
    if(i===1){c.moveTo(p[0],p[1]);c.lineTo((p[0]+p[3])/2,(p[1]+p[4])/2)}
    else{c.moveTo((p[j-6]+p[j-3])/2,(p[j-5]+p[j-2])/2);c.quadraticCurveTo(p[j-3],p[j-2],(p[j-3]+p[j])/2,(p[j-2]+p[j+1])/2)}}
  c.stroke();c.restore();s._k=n;
}
function rebuild(){
  bctx.setTransform(DPR,0,0,DPR,0,0);bctx.clearRect(0,0,W,H);
  if(st.qid){const oc={};for(const s of st.strokes){const k=s.a||'';if(!(k in oc))oc[k]=origin(s.a);if(oc[k])drawStroke(bctx,s,oc[k])}}
  paint();
}
function paint(){
  ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,cv.width,cv.height);
  if(st.cur&&st.cur.c!=='erase'){const o=origin(st.cur.a);if(o){ctx.setTransform(DPR,0,0,DPR,0,0);const pr=st.pred&&st.pred.length?st.pred.flatMap(([x,y])=>[x-o.x,y-o.y,.5]):null;drawStroke(ctx,st.cur,o,pr)}}
}
let raf=0;const frame=fn=>{if(!raf)raf=requestAnimationFrame(()=>{raf=0;fn()})};
let rebuildRaf=0;
function queueRebuild(){if(!rebuildRaf)rebuildRaf=requestAnimationFrame(()=>{rebuildRaf=0;rebuild()})}
addEventListener('scroll',()=>{if(st.qid)queueRebuild()},{passive:true});
addEventListener('resize',()=>{if(st.qid)size()});
new ResizeObserver(()=>{if(st.qid)queueRebuild()}).observe(document.documentElement);

/* ---------- input ---------- */
const BLOCK='.sbar,.foot,#layer,.inkbar,header,nav,[data-noink]';
const FIELD='textarea,input,select,[contenteditable]';
const inArea=t=>st.on&&st.qid&&t&&t.closest&&t.closest(ROOT)&&!t.closest(BLOCK)&&!t.closest(FIELD);
const wants=e=>e.pointerType==='pen'||e.pointerType==='mouse'||(e.pointerType==='touch'&&st.finger);
let pid=null,downT=0,downX=0,downY=0,moved=0,lastPenUp=0;

/* iPad: 펜슬 터치만 스크롤/확대/텍스트선택 막기 → 손가락 스크롤은 그대로 */
function touchBlock(e){
  if(!inArea(e.target))return;
  for(const t of e.changedTouches){if(t.touchType==='stylus'||st.finger){e.preventDefault();return}}
}
document.addEventListener('touchstart',touchBlock,{passive:false});
document.addEventListener('touchmove',e=>{if(pid!==null){e.preventDefault();return}touchBlock(e)},{passive:false});

function addPts(e){
  const s=st.cur,o=origin(s.a)||{x:0,y:0},list=(e.getCoalescedEvents&&e.getCoalescedEvents())||[e];
  for(const ev of (list.length?list:[e])){
    const x=ev.clientX-o.x,y=ev.clientY-o.y;
    const pr=ev.pointerType==='pen'?(ev.pressure||.5):.5;
    if(!smoothPush(s.p,x,y,pr))continue;
    moved=Math.max(moved,Math.hypot(ev.clientX-downX,ev.clientY-downY));
    if(s.c==='erase')eraseAt(ev.clientX,ev.clientY);
  }
}
function eraseAt(cx,cy){
  const R=14;let hit=false;const oc={};
  const keep=st.strokes.filter(s=>{const k=s.a||'';if(!(k in oc))oc[k]=origin(s.a);const o=oc[k];if(!o)return true;const x=cx-o.x,y=cy-o.y,p=s.p;for(let i=0;i<p.length;i+=3){if(Math.abs(p[i]-x)<R+s.w/2&&Math.abs(p[i+1]-y)<R+s.w/2)return hit=true,false}return true});
  if(hit){if(!st.cur.snap){st.cur.snap=st.strokes}st.strokes=keep;cache.set(st.qid,keep);queueRebuild()}
}
document.addEventListener('pointerdown',e=>{
  if(pid!==null||!wants(e)||!inArea(e.target))return;
  if(e.pointerType==='mouse'&&e.button!==0)return;
  pid=e.pointerId;downT=e.timeStamp;downX=e.clientX;downY=e.clientY;moved=0;
  const tool=st.tool;
  const an=e.target.closest('[data-ink]');
  st.cur={c:tool==='erase'?'erase':tool==='hl'?'hl':st.color,w:tool==='hl'?18:2.6,p:[]};if(an)st.cur.a=an.dataset.ink;
  try{e.target.releasePointerCapture&&e.target.releasePointerCapture(e.pointerId)}catch(_){}
  addPts(e);paint();
  e.preventDefault();
},{passive:false});
document.addEventListener('pointermove',e=>{
  if(e.pointerId!==pid)return;
  addPts(e);
  if(st.cur.c==='hl')frame(paint);else if(st.cur.c!=='erase'){const o=origin(st.cur.a);if(o)liveDraw(ctx,st.cur,o)}
  e.preventDefault();
},{passive:false});
function end(e,cancel){
  if(e.pointerId!==pid)return;
  pid=null;const s=st.cur;st.cur=null;st.pred=null;if(s)delete s._k;lastPenUp=Date.now();
  if(!cancel&&s&&s.c!=='erase'&&s.p.length){const o=origin(s.a)||{x:0,y:0},x=+(e.clientX-o.x).toFixed(1),y=+(e.clientY-o.y).toFixed(1),L=s.p.length;if(Math.abs(s.p[L-3]-x)>.4||Math.abs(s.p[L-2]-y)>.4)s.p.push(x,y,s.p[L-1])}
  const tap=!cancel&&moved<6&&e.timeStamp-downT<350;
  if(s.c==='erase'){if(s.snap){pushUndo(s.snap);dirty.add(st.qid);scheduleSave()}}
  else if(tap){
    /* 펜으로 톡 = 버튼 누르기 (보기 선택 등) */
    const el=document.elementFromPoint(e.clientX,e.clientY),b=el&&el.closest('button,summary,a');
    paint();if(b)b.click();return;
  }else if(s.p.length){pushUndo(st.strokes);st.strokes=st.strokes.concat([s]);cache.set(st.qid,st.strokes);dirty.add(st.qid);scheduleSave()}
  rebuild();bar();
}
document.addEventListener('pointerup',e=>end(e,false));
document.addEventListener('pointercancel',e=>end(e,true));
/* 펜 필기 직후 브라우저가 보내는 진짜 클릭은 무시 (보기가 잘못 눌리는 것 방지) */
document.addEventListener('click',e=>{if(e.isTrusted&&Date.now()-lastPenUp<500&&st.on&&inArea(e.target)){e.stopPropagation();e.preventDefault()}},true);
document.addEventListener('contextmenu',e=>{if(st.on&&inArea(e.target))e.preventDefault()});

function pushUndo(prev){st.undo.push(prev);if(st.undo.length>60)st.undo.shift()}

/* ---------- toolbar ---------- */
const barEl=document.createElement('div');barEl.className='inkbar';
const SV={
pen:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><path d="M4 20l1.2-4.6L16 4.6a2 2 0 0 1 2.8 0l.6.6a2 2 0 0 1 0 2.8L8.6 18.8z"/><path d="M14 6.6l3.4 3.4"/></svg>',
hl:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><path d="M9 14l6-10 4 2.5-6 10z"/><path d="M9 14l-1.5 3 3 1.5 2.5-2"/><path d="M4 21h9"/></svg>',
erase:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><path d="M8 20h12M5.5 14.5l8-8a2 2 0 0 1 2.8 0l2.2 2.2a2 2 0 0 1 0 2.8L12 18H9z"/><path d="M9.5 10.5l5 5"/></svg>',
undo:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>',
trash:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13"/></svg>',
hand:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12m0-1V4a1.5 1.5 0 0 1 3 0v7m0-1V5.5a1.5 1.5 0 0 1 3 0V14c0 4-2.5 7-6.5 7-3 0-4.5-1.5-6-4L3 13.5a1.5 1.5 0 0 1 2.3-1.8L8 14"/></svg>'};
function bar(){
  if(!st.on||!st.qid){barEl.remove();return}
  const T=(k,l)=>`<button class="${st.tool===k?'on':''}" data-ink-tool="${k}" aria-label="${l}">${SV[k]}</button>`;
  const C=k=>`<button class="dot ${st.color===k&&st.tool==='pen'?'on':''}" data-ink-color="${k}" aria-label="색"><i style="background:${colorOf(k)}"></i></button>`;
  barEl.innerHTML=T('pen','펜')+C('ink')+C('red')+C('blue')+'<span class="sep"></span>'+T('hl','형광펜')+T('erase','지우개')+'<span class="sep"></span>'+
    `<button data-ink-a="undo" ${st.undo.length?'':'disabled'} aria-label="되돌리기">${SV.undo}</button><button data-ink-a="clear" ${st.strokes.length?'':'disabled'} aria-label="이 문제 필기 지우기">${SV.trash}</button><button class="${st.finger?'on':''}" data-ink-a="finger" aria-label="손가락으로 쓰기">${SV.hand}</button>`;
  if(!barEl.isConnected)document.body.appendChild(barEl);
}
barEl.addEventListener('click',e=>{
  const b=e.target.closest('button');if(!b)return;e.stopPropagation();
  const d=b.dataset;
  if(d.inkTool)st.tool=d.inkTool;
  if(d.inkColor){st.color=d.inkColor;st.tool='pen'}
  if(d.inkA==='undo'&&st.undo.length){st.strokes=st.undo.pop();cache.set(st.qid,st.strokes);dirty.add(st.qid);scheduleSave();rebuild()}
  if(d.inkA==='clear'&&st.strokes.length){pushUndo(st.strokes);st.strokes=[];cache.set(st.qid,[]);dirty.add(st.qid);scheduleSave();rebuild();toast2('지웠어요 · 되돌리기로 살릴 수 있어요')}
  if(d.inkA==='finger'){st.finger=!st.finger;toast2(st.finger?'손가락으로도 써져요 (스크롤은 두 손가락)':'손가락은 스크롤, 펜슬로만 써져요')}
  savePrefs();bar();
});
function toast2(m){document.querySelectorAll('.inktoast').forEach(x=>x.remove());const t=document.createElement('div');t.className='inktoast';t.textContent=m;document.body.appendChild(t);setTimeout(()=>t.remove(),2000)}
function savePrefs(){try{localStorage.setItem(K('inkpref'),JSON.stringify({on:st.on,tool:st.tool,color:st.color,finger:st.finger}))}catch(e){}}
try{Object.assign(st,JSON.parse(localStorage.getItem(K('inkpref'))||'{}'))}catch(e){}

/* ---------- public ---------- */
window.INK={
  attach(qid){
    if(!cv.isConnected){document.body.appendChild(base);document.body.appendChild(cv);size()}
    cv.style.display=base.style.display='';
    document.body.classList.toggle('inking',st.on);
    if(qid!==st.qid){
      flush();st.qid=qid;st.undo=[];
      if(cache.has(qid)){st.strokes=cache.get(qid);rebuild()}
      else{st.strokes=[];rebuild();const my=++st.loading;idbGet(qid).then(v=>{if(my!==st.loading||st.qid!==qid)return;if(!cache.has(qid))cache.set(qid,v);st.strokes=cache.get(qid);rebuild();bar()})}
    }else rebuild();
    bar();
  },
  detach(){flush();st.qid=null;st.strokes=[];cv.style.display=base.style.display='none';barEl.remove();document.body.classList.remove('inking')},
  toggle(){st.on=!st.on;savePrefs();document.body.classList.toggle('inking',st.on);bar();return st.on},
  get on(){return st.on},
  has(qid){try{return !!JSON.parse(localStorage.getItem(K('inked'))||'{}')[qid]}catch(e){return false}},
  redraw(){if(st.qid)rebuild()},
  mark(k,has){markInked(k,!!has)},
  getTs(k){return tsMap()[k]||0},
  setTs,
  all(){flush();return idbAll()},
  /* 판서장(board.js)도 같은 저장소를 씀 → 자동 저장·동기화 공유 */
  load(k){if(cache.has(k))return Promise.resolve(cache.get(k));return idbGet(k).then(v=>{if(!cache.has(k))cache.set(k,v);return cache.get(k)})},
  save(k,v){cache.set(k,v);dirty.add(k);scheduleSave();if(k===st.qid){st.strokes=v;st.undo=[];rebuild();bar()}},
  async importRemote(k,strokes,t){
    if((tsMap()[k]||0)>=t||dirty.has(k))return;
    if(k===st.qid&&pid!==null)return;            // 지금 쓰는 중이면 건드리지 않음
    cache.set(k,strokes);await idbSet(k,strokes);markInked(k,strokes.length>0);setTs(k,t);
    if(k===st.qid){st.strokes=strokes;st.undo=[];rebuild();bar()}
    window.BOARD&&BOARD.remote(k,strokes);
  }
};
})();
