// à chaque mise en ligne : V et C ici, ?v= dans index.html
const V="?v=31",C="memo-v37",F=["./","./index.html","./style.css"+V,"./photo.js"+V,"./book.js"+V,"./vision.js"+V,"./manifest.json","./ic192.png","./ic512.png","./fonts/newsreader.woff2","./fonts/newsreader-italic.woff2","./fonts/inter.woff2"];
self.addEventListener("install",e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(F)));self.skipWaiting()});
self.addEventListener("activate",e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==C&&x!=="memo-share"&&x!=="memo-ocr").map(x=>caches.delete(x)))));self.clients.claim()});
// partage Android (images, texte, lien) : reçu en POST, mis de côté, puis l'app s'ouvre et le reprend
self.addEventListener("fetch",e=>{
  const u=new URL(e.request.url);
  if(e.request.method==="POST"&&u.origin===location.origin&&u.searchParams.has("share-target")){
    e.respondWith((async()=>{
      try{
        const f=await e.request.formData(),fs=f.getAll("img").filter(x=>x&&x.size),c=await caches.open("memo-share");
        await Promise.all((await c.keys()).map(k=>c.delete(k)));
        for(let i=0;i<fs.length;i++)await c.put("./__share/"+i,new Response(fs[i],{headers:{"Content-Type":fs[i].type||"image/jpeg"}}));
        await c.put("./__share/meta",new Response(JSON.stringify({title:f.get("title")||"",text:f.get("text")||"",url:f.get("url")||"",n:fs.length,names:fs.map(x=>x.name||""),at:Date.now()}),{headers:{"Content-Type":"application/json"}}));
      }catch(err){}
      return Response.redirect("./index.html?shared=1",303);
    })());
    return;
  }
  const q=e.request;if(q.method!=="GET")return;
  // lecteur de texte (fichiers figés, sur un autre site) : gardé sur l'appareil pour lire des photos sans connexion
  if(u.hostname==="cdn.jsdelivr.net"&&/tesseract/.test(u.pathname)){
    e.respondWith((async()=>{
      try{const c=await caches.open("memo-ocr"),old=await c.match(q.url);if(old)return old;
        const r=await fetch(q.url,{mode:"cors",credentials:"omit"});if(r.ok)e.waitUntil(c.put(q.url,r.clone()).catch(()=>{}));return r}
      catch(x){return fetch(q)}
    })());
    return;
  }
  if(u.origin!==location.origin)return;
  const has=x=>caches.open(C).then(c=>c.match(q,x)); // seulement la copie de cette version
  const keep=r=>{if(r.ok){const c=r.clone();e.waitUntil(caches.open(C).then(x=>x.put(q,c)))}return r};
  // polices : elles ne changent pas, servies depuis l'appareil
  if(/\/fonts\//.test(u.pathname)){e.respondWith(has().then(r=>r||fetch(q).then(keep)));return}
  // le reste : version en ligne ; réseau absent ou lent : copie de l'appareil (même version, grâce à ?v=)
  e.respondWith((async()=>{
    const old=await has(),net=fetch(q.url,{cache:"no-cache"}).then(r=>!r.ok&&old?old:keep(r)).catch(async x=>{const r=old||await has({ignoreSearch:true});if(r)return r;throw x});
    e.waitUntil(net.catch(()=>{}));
    return old?Promise.race([net,new Promise(ok=>setTimeout(()=>ok(old),u.search===V?800:2500))]):net;
  })());
});
