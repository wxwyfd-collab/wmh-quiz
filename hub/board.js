/* 판서장: 문제 옆 별도 필기 공간. 문제·모드마다 자동 저장 (ink.js 저장소를 같이 써서 동기화도 됨) */
(function(){
'use strict';
const PK='wmh-book-board-pref';
const pref={open:null,color:'ink',tool:'pen',finger:false};
try{Object.assign(pref,JSON.parse(localStorage.getItem(PK)||'{}'))}catch(e){}
const savePref=()=>{try{localStorage.setItem(PK,JSON.stringify(pref))}catch(e){}};
const isLight=()=>document.documentElement.dataset.theme==='light';
const COLORS={red:'#ff4d4f',blue:'#3b8bff',hl:'rgba(255,214,0,.38)'};
const colorOf=c=>c==='ink'?(isLight()?'#14181f':'#f2f4f7'):COLORS[c]||c;

const SV={
hl:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><path d="M9 14l6-10 4 2.5-6 10z"/><path d="M9 14l-1.5 3 3 1.5 2.5-2"/><path d="M4 21h9"/></svg>',
erase:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><path d="M8 20h12M5.5 14.5l8-8a2 2 0 0 1 2.8 0l2.2 2.2a2 2 0 0 1 0 2.8L12 18H9z"/><path d="M9.5 10.5l5 5"/></svg>',
undo:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>',
hand:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12m0-1V4a1.5 1.5 0 0 1 3 0v7m0-1V5.5a1.5 1.5 0 0 1 3 0V14c0 4-2.5 7-6.5 7-3 0-4.5-1.5-6-4L3 13.5a1.5 1.5 0 0 1 2.3-1.8L8 14"/></svg>'};

/* 아이패드 앱(정유사패스 iOS) 안에서는 판서장을 애플 PencilKit 이 그림 */
const NATIVE=!!(window.webkit&&window.webkit.messageHandlers&&window.webkit.messageHandlers.board);
const post=m=>{try{window.webkit.messageHandlers.board.postMessage(m)}catch(e){}};
/* ---------- DOM ---------- */
const pane=document.createElement('aside');pane.className='board';pane.setAttribute('data-noink','');
pane.innerHTML='<div class="bdbar"></div><div class="bdcv"><canvas></canvas></div>';
const barEl=pane.firstChild,wrapEl=pane.lastChild,cv=wrapEl.firstChild;
const ctx=cv.getContext('2d',{desynchronized:true})||cv.getContext('2d');
const base=document.createElement('canvas'),bctx=base.getContext('2d');
base.style.pointerEvents='none';wrapEl.insertBefore(base,cv);
let W=0,H=0,DPR=1;

const st={key:null,strokes:[],undo:[],cur:null,pid:null,erasing:false,erased:false,loading:0};

function size(){
  if(NATIVE){if(st.key&&isOpen())post(Object.assign({t:'rect'},rectOf()));return}
  const r=wrapEl.getBoundingClientRect();
  DPR=Math.min(2,window.devicePixelRatio||1);W=Math.max(1,r.width);H=Math.max(1,r.height);
  for(const c of [cv,base]){c.width=Math.round(W*DPR);c.height=Math.round(H*DPR)}
  for(const c of [cv,base]){c.style.width=W+'px';c.style.height=H+'px'}
  rebuild();
}
new ResizeObserver(()=>{if(pane.isConnected&&st.key)size()}).observe(wrapEl);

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
  for(const s of st.strokes)drawStroke(bctx,s);
  paint();
}
function paint(){
  ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,cv.width,cv.height);
  if(st.cur){ctx.setTransform(DPR,0,0,DPR,0,0);drawStroke(ctx,st.cur,null,st.pred)}
}
let raf=0;const frame=()=>{if(!raf)raf=requestAnimationFrame(()=>{raf=0;paint()})};

/* ---------- 입력: 펜(또는 마우스)만 씀, 손바닥·손가락은 무시 ---------- */
const wants=e=>e.pointerType==='pen'||e.pointerType==='mouse'||(e.pointerType==='touch'&&pref.finger);
const pos=(ev,r)=>[+(ev.clientX-r.left).toFixed(1),+(ev.clientY-r.top).toFixed(1)];
let rect=null;
function addPts(e){
  const list=(e.getCoalescedEvents&&e.getCoalescedEvents())||[];
  for(const ev of (list.length?list:[e])){
    smoothPush(st.cur.p,ev.clientX-rect.left,ev.clientY-rect.top,ev.pointerType==='pen'?(ev.pressure||.5):.5);
  }
}
function eraseAt(e){
  const list=(e.getCoalescedEvents&&e.getCoalescedEvents())||[];
  for(const ev of (list.length?list:[e])){
    const [x,y]=pos(ev,rect),R=14;
    const keep=st.strokes.filter(s=>{const p=s.p,r=R+s.w/2;for(let i=0;i<p.length;i+=3){const dx=p[i]-x,dy=p[i+1]-y;if(dx*dx+dy*dy<r*r)return false}return true});
    if(keep.length!==st.strokes.length){if(!st.erased){pushUndo(st.strokes);st.erased=true}st.strokes=keep;rebuild()}
  }
}
function pushUndo(prev){st.undo.push(prev);if(st.undo.length>60)st.undo.shift()}
wrapEl.addEventListener('pointerdown',e=>{
  if(!st.key||st.pid!==null||!wants(e))return;
  e.preventDefault();st.pid=e.pointerId;try{wrapEl.setPointerCapture(st.pid)}catch(err){}
  rect=wrapEl.getBoundingClientRect();
  if(pref.tool==='erase'){st.erasing=true;st.erased=false;eraseAt(e);return}
  st.cur={c:pref.tool==='hl'?'hl':pref.color,w:pref.tool==='hl'?18:2.6,p:[]};addPts(e);paint();
});
wrapEl.addEventListener('pointermove',e=>{
  if(e.pointerId!==st.pid)return;e.preventDefault();
  if(st.erasing)return eraseAt(e);
  if(st.cur){addPts(e);if(st.cur.c==='hl')frame();else liveDraw(ctx,st.cur,null)}
});
function end(e){
  if(e.pointerId!==st.pid)return;st.pid=null;
  if(st.erasing){st.erasing=false;if(st.erased){commit();bar()}return}
  const s=st.cur;st.cur=null;st.pred=null;if(s)delete s._k;
  if(s&&s.p.length&&rect){const x=+(e.clientX-rect.left).toFixed(1),y=+(e.clientY-rect.top).toFixed(1),L=s.p.length;if(Math.abs(s.p[L-3]-x)>.4||Math.abs(s.p[L-2]-y)>.4)s.p.push(x,y,s.p[L-1])}
  if(s&&s.p.length){pushUndo(st.strokes);st.strokes=st.strokes.concat([s]);drawStroke(bctx,s);commit();bar()}
  paint();
}
wrapEl.addEventListener('pointerup',end);
wrapEl.addEventListener('pointercancel',end);
/* 길게 누를 때 뜨는 복사/찾아보기 메뉴, 돋보기, 스크롤을 판서장에서 막음 */
wrapEl.addEventListener('touchstart',e=>e.preventDefault(),{passive:false});
wrapEl.addEventListener('touchmove',e=>e.preventDefault(),{passive:false});
pane.addEventListener('contextmenu',e=>e.preventDefault());
pane.addEventListener('selectstart',e=>e.preventDefault());
pane.addEventListener('dblclick',e=>e.preventDefault());

function commit(){if(st.key&&window.INK)INK.save(st.key,st.strokes)}

/* ---------- 도구 막대 ---------- */
const wide=()=>innerWidth>=760;
function rectOf(){const r=wrapEl.getBoundingClientRect();return {x:r.left,y:r.top,w:r.width,h:r.height}}
function bar(){
  if(NATIVE){barEl.innerHTML=`<b>판서장</b><span class="sp"></span><small class="bdn">펜·색·지우개는 애플 펜 팔레트</small><button class="${pref.finger?'on':''}" data-bd-a="finger" aria-label="손가락으로 쓰기">${SV.hand}</button><button class="txt" data-bd-a="clear">전체 지움</button>${wide()?'':'<button class="txt" data-bd-a="close">닫기</button>'}`;return}
  const T=(k,l)=>`<button class="${pref.tool===k?'on':''}" data-bd-tool="${k}" aria-label="${l}">${SV[k]}</button>`;
  const C=k=>`<button class="dot ${pref.tool==='pen'&&pref.color===k?'on':''}" data-bd-color="${k}" aria-label="색"><i style="background:${colorOf(k)}"></i></button>`;
  barEl.innerHTML=`<b>판서장</b><span class="sp"></span>`+C('ink')+C('red')+C('blue')+T('hl','형광펜')+T('erase','지우개')+
    `<button data-bd-a="undo" ${st.undo.length?'':'disabled'} aria-label="되돌리기">${SV.undo}</button>`+
    `<button class="${pref.finger?'on':''}" data-bd-a="finger" aria-label="손가락으로 쓰기">${SV.hand}</button>`+
    `<button class="txt" data-bd-a="clear" ${st.strokes.length?'':'disabled'}>전체 지움</button>${wide()?'':'<button class="txt" data-bd-a="close">닫기</button>'}`;
}
barEl.addEventListener('click',e=>{
  const b=e.target.closest('button');if(!b)return;const d=b.dataset;
  if(NATIVE){
    if(d.bdA==='clear'){post({t:'clear'});toast('지웠어요 · 팔레트의 되돌리기로 살릴 수 있어요')}
    if(d.bdA==='finger'){pref.finger=!pref.finger;post({t:'finger',on:pref.finger});toast(pref.finger?'손가락으로도 써져요':'펜슬로만 써져요')}
    if(d.bdA==='close'){savePref();return window.BOARD.toggle(false)}
    savePref();return bar();
  }
  if(d.bdTool)pref.tool=d.bdTool;
  if(d.bdColor){pref.color=d.bdColor;pref.tool='pen'}
  if(d.bdA==='undo'&&st.undo.length){st.strokes=st.undo.pop();rebuild();commit()}
  if(d.bdA==='clear'&&st.strokes.length){pushUndo(st.strokes);st.strokes=[];rebuild();commit();toast('지웠어요 · 되돌리기로 살릴 수 있어요')}
  if(d.bdA==='finger'){pref.finger=!pref.finger;toast(pref.finger?'손가락으로도 써져요':'펜슬로만 써져요 (손바닥 무시)')}
  if(d.bdA==='close'){savePref();return window.BOARD.toggle(false)}
  savePref();bar();
});
function toast(m){document.querySelectorAll('.inktoast').forEach(x=>x.remove());const t=document.createElement('div');t.className='inktoast';t.textContent=m;document.body.appendChild(t);setTimeout(()=>t.remove(),2000)}

/* ---------- public ---------- */
/* 넓은 화면(아이패드)은 판서장이 항상 열려 있음 */
const isOpen=()=>wide()||!!pref.open;
function show(){
  const on=!!st.key&&isOpen();
  document.body.classList.toggle('boarded',on);
  if(on){if(!pane.isConnected)document.body.appendChild(pane);bar();
    if(NATIVE)post(Object.assign({t:'show',key:st.key,finger:!!pref.finger},rectOf()));else size()}
  else{if(pane.isConnected)pane.remove();if(NATIVE)post({t:'hide'})}
}
window.BOARD={
  get open(){return isOpen()},
  get native(){return NATIVE},
  del(keys){if(NATIVE)post({t:'del',keys})},
  attach(key){
    if(key!==st.key){
      st.key=key;st.undo=[];st.cur=null;st.strokes=[];
      if(NATIVE)return show();
      const my=++st.loading;
      if(window.INK)INK.load(key).then(v=>{if(my!==st.loading||st.key!==key)return;st.strokes=v||[];rebuild();bar()});
    }
    show();
  },
  detach(){st.key=null;st.strokes=[];st.undo=[];st.cur=null;st.pid=null;show()},
  toggle(v){pref.open=v===undefined?!isOpen():!!v;savePref();show();window.onBoardToggle&&window.onBoardToggle(isOpen());return isOpen()},
  remote(k,strokes){if(k!==st.key||st.pid!==null)return;st.strokes=strokes;st.undo=[];rebuild();bar()}
};
/* 모달·문제목록 시트가 떠 있으면 앱의 필기 캔버스를 잠깐 숨김 (시트가 가려지지 않게) */
if(NATIVE){
  const hook=()=>{const lay=document.getElementById('layer');if(!lay)return;
    let was=false;new MutationObserver(()=>{const on=lay.children.length>0;if(on!==was){was=on;post({t:'cover',on})}}).observe(lay,{childList:true})};
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',hook);else hook();
  addEventListener('resize',()=>{if(st.key&&isOpen()){bar();post(Object.assign({t:'rect'},rectOf()))}});
  window.BOARD_NATIVE_MARK=(k,has)=>{window.INK&&INK.mark&&INK.mark(k,has)};
}
})();
