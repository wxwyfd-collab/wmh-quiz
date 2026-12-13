/* 오프라인에서도 열리도록 파일을 저장해 둡니다. 앱을 고치면 VERSION을 올리세요. */
const VERSION='wmh-book-v2';
const CORE=['./','index.html','ink.js','sync.js','board.js','config.js','data.bin','manifest.webmanifest','icons/icon-192.png','icons/icon-512.png','icons/apple-touch-icon.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(VERSION).then(c=>c.addAll(CORE)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k.startsWith('wmh-book-')&&k!==VERSION).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
/* 인터넷 되면 최신 파일, 안 되면 저장해 둔 파일 */
self.addEventListener('fetch',e=>{
  const r=e.request,u=new URL(r.url);if(r.method!=='GET')return;
  if(u.pathname.includes('/rest/v1/'))return;
  e.respondWith(caches.open(VERSION).then(async c=>{
    try{
      const res=await Promise.race([fetch(r),new Promise((_,rej)=>setTimeout(()=>rej(0),r.url.endsWith('data.bin')?15000:4000))]);
      if(res&&(res.ok||res.type==='opaque'))c.put(r,res.clone());
      return res;
    }catch(err){const hit=await c.match(r,{ignoreSearch:true});if(hit)return hit;throw err}
  }));
});
