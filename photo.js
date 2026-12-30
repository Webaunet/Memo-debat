/* ===== Photo annotée : repérer les passages marqués (crayon en marge, soulignement, surligneur) ===== */
let ocrWorker=null,ocrSay=null,scanBusy=false;
let ocrQuiet=0,ocrStop=null,ocrLive=null,OCR_MUTE=60; // secondes sans nouvelle du lecteur de texte, travail en cours, avant de le déclarer arrêté
const OCR_GONE="le lecteur de texte ne répond plus";
// plusieurs photos : file d'attente traitée une par une (validation à chaque photo)
let photoQ=[],photoN=0,photoK=0,photoTid="auto",photoTot=0;
let photoPg=0; // dernière page connue : les numéros ne peuvent qu'augmenter d'une photo à l'autre
let photoBook=""; // fiche de lecture en cours : source (livre) imposée aux annotations
// cam : ouvre directement l'appareil photo (le sélecteur d'images d'Android ne le propose plus)
function askFile(cam,multi,cb){
  const i=document.createElement("input");i.type="file";i.accept="image/*";if(cam)i.setAttribute("capture","environment");else i.multiple=!!multi;i.style.display="none";document.body.append(i);
  i.onchange=()=>{const fs=[...i.files];i.remove();if(fs.length)cb(fs)};i.click();
}
function pickPhoto(tid){
  // le lecteur de texte se prépare pendant qu'on choisit les photos
  if(navigator.onLine!==false||window.Tesseract)getOcr().catch(()=>{});
  closeSheet();const shots=[],d=document.createElement("div");d.className="ov";d.id="sh";
  const urls=new Map(),see=f=>{if(!urls.has(f))urls.set(f,URL.createObjectURL(f));return urls.get(f)};
  const draw=()=>{const n=shots.length,s=n>1?"s":"";
    d.innerHTML=`<div class="sheet" role="dialog" aria-label="Pages annotées"><div class="h"></div><h2 class="ct">${n?`${n} page${s} prête${s}`:"Pages annotées"}</h2>
${n?`<div class="imgs" style="padding:9px 9px 0 0">${shots.map((f,i)=>`<div class="tw"><img class="thumb pg" src="${see(f)}" alt="Page ${i+1}"><button class="rm" data-o="del" data-i="${i}" aria-label="Retirer la page ${i+1}">×</button></div>`).join("")}</div>
<button class="btn pri" data-o="go">${ic("pages",21)}Lire ${n>1?`les ${n} pages`:"la page"}</button>`:'<p class="mu">Les passages marqués au crayon dans la marge, soulignés ou surlignés sont repérés tout seuls.</p>'}
<div class="duo"><button class="tile${n?"":" pri"}" data-o="cam">${ic("cam",27)}<b>${n?"Photographier une autre page":"Prendre une photo"}</b></button><button class="tile" data-o="gal">${ic("imgs",27)}<span><b>Choisir dans mes photos</b>${n?"":"<small>Plusieurs pages d’un coup</small>"}</span></button></div>
<button class="btn gh" data-o="no"${n?"":" hidden"}>Abandonner</button></div>`;if(typeof shutBtn==="function")shutBtn(d)};
  const quit=()=>{photoBook="";urls.forEach(u=>URL.revokeObjectURL(u));closeSheet()};
  d.onclick=e=>{
    if(e.target===d){if(!shots.length)quit();return}
    const b=e.target.closest("[data-o]");if(!b)return;const o=b.dataset.o;
    if(o==="no")quit();
    else if(o==="del"){shots.splice(+b.dataset.i,1);draw()}
    else if(o==="go"){closeSheet();photoStart(shots,tid)}
    else if(o==="cam")askFile(true,false,fs=>{shots.push(...fs);draw()});
    else if(o==="gal")askFile(false,true,fs=>{if(shots.length){shots.push(...fs);draw()}else{closeSheet();photoStart(fs,tid)}});
  };
  draw();document.body.append(d);
}
// dans l'ordre de prise de vue (l'ordre de sélection peut être inversé) : numéro du fichier, sinon date
function shotOrder(fs){const k=f=>{const m=String(f.name).match(/\d{6,}/g);return m?m.join("").padStart(24,"0"):""};
  return fs.length<2?fs:fs.every(k)&&new Set(fs.map(k)).size===fs.length?[...fs].sort((a,b)=>k(a)<k(b)?-1:1):[...fs].sort((a,b)=>a.lastModified-b.lastModified)}
function photoStart(fs,tid){fs=shotOrder(fs);if(!fs.length)return;if(fs.length>1){batchStart(fs,tid);return}if(!B)photoR.clear();photoPg=0;photoQ=fs.slice(1);photoN=fs.length;photoK=1;photoTid=tid;photoTot=0;scanPhoto(fs[0],tid)}
function nextPhoto(){if(!photoQ.length)return false;photoK++;scanPhoto(photoQ.shift(),photoTid);return true}
// un message d'avancement : écran d'une photo seule (ocrSay) et bandeau de l'import groupé
function ocrNote(m){if(ocrSay)ocrSay(m);batchStep(m)}
/* Le lecteur de texte peut se taire pour de bon (mémoire du téléphone, moteur arrêté par Android) : sa réponse n'arrive alors jamais.
   Tant qu'un travail est en cours, on compte les secondes sans signe de vie, écran allumé ; au-delà de OCR_MUTE, on cesse d'attendre. */
function ocrGuard(p,kill,msg,max){
  return new Promise((ok,ko)=>{
    ocrQuiet=0;
    const end=()=>{clearInterval(t);if(ocrStop===halt)ocrStop=null},halt=e=>{kill();end();ko(e)};
    const t=setInterval(()=>{if(document.visibilityState!=="visible")return;ocrQuiet+=5;if(ocrQuiet>=(max||OCR_MUTE))halt(Object.assign(new Error(msg),{mute:1}))},5000);
    ocrStop=halt;p.then(v=>{end();ok(v)},e=>{end();ko(e)});
  });
}
function ocrKill(w){if(!w||w.dead)return;w.dead=1;try{w.terminate()}catch(e){}if(ocrLive===w){ocrLive=null;ocrWorker=null}}
// arrêt demandé : la lecture en cours échoue tout de suite et le moteur est libéré
function ocrAbort(){const s=ocrStop;if(s)s(new Error("lecture arrêtée"));if(ocrLive)ocrKill(ocrLive);else ocrWorker=null}
async function getOcr(){
  if(ocrLive&&ocrWorker)return ocrLive;
  try{
    if(!window.Tesseract){
      ocrNote("Chargement du lecteur de texte (1re fois, ~10 Mo)…");
      await new Promise((ok,ko)=>{const s=document.createElement("script"),no=m=>{clearTimeout(t);s.remove();ko(new Error(m))},t=setTimeout(()=>no("le lecteur de texte met trop de temps à se charger"),45000);
        s.src="https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";s.onload=()=>{clearTimeout(t);ok()};s.onerror=()=>no("le lecteur de texte n’a pas pu se charger (connexion requise)");document.head.append(s)});
    }
    let me=ocrWorker;
    if(!me){
      const drop=w=>{try{w.terminate()}catch(e){}throw new Error("lecture arrêtée")}; // arrêt demandé entre-temps : on ne l'attend plus
      me=ocrWorker=(async()=>{
        const w=await Tesseract.createWorker("fra",1,{errorHandler:()=>{},logger:m=>{ocrQuiet=0;if(m.status==="recognizing text")ocrNote("Lecture de la page… "+Math.round(m.progress*100)+" %"+(window.ocrExtra||""))}});
        if(ocrWorker!==me)drop(w);
        await w.setParameters({tessedit_pageseg_mode:"3"});
        if(ocrWorker!==me)drop(w);
        ocrLive=w;return w;
      })();
      me.catch(()=>{if(ocrWorker===me)ocrWorker=null});
    }
    // connexion lente : on cesse d'attendre (l'import se met en pause), mais le chargement continue ; « Reprendre » le retrouve
    return await ocrGuard(me,()=>{},"le lecteur de texte met trop de temps à démarrer",2*OCR_MUTE);
  }catch(e){throw Object.assign(e instanceof Error?e:new Error(String(e&&e.message||e)),{load:1})}
}
let ocrChain=Promise.resolve();
function ocrAt(wk,psm,img,out){
  const r=ocrChain.then(()=>{
    if(!wk||wk.dead)throw Object.assign(new Error(OCR_GONE),{mute:1});
    return ocrGuard((async()=>{await wk.setParameters({tessedit_pageseg_mode:String(psm)});try{return out?await wk.recognize(img,{},out):await wk.recognize(img)}finally{await wk.setParameters({tessedit_pageseg_mode:"3"})}})(),()=>ocrKill(wk),OCR_GONE);
  });
  ocrChain=r.catch(()=>{});return r;
}
const med=a=>{if(!a.length)return 0;const s=[...a].sort((x,y)=>x-y),m=s.length>>1;return s.length%2?s[m]:(s[m-1]+s[m])/2};
function maxF(a,w,h,r){const o=new Float32Array(a.length);for(let y=0;y<h;y++)for(let x=0;x<w;x++){let m=0;for(let dy=-r;dy<=r;dy++){const yy=Math.min(h-1,Math.max(0,y+dy));for(let dx=-r;dx<=r;dx++){const v=a[yy*w+Math.min(w-1,Math.max(0,x+dx))];if(v>m)m=v}}o[y*w+x]=m}return o}
function blurF(a,w,h,r){const t=new Float32Array(a.length),o=new Float32Array(a.length);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){let s=0;for(let d=-r;d<=r;d++)s+=a[y*w+Math.min(w-1,Math.max(0,x+d))];t[y*w+x]=s/(2*r+1)}
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){let s=0;for(let d=-r;d<=r;d++)s+=t[Math.min(h-1,Math.max(0,y+d))*w+x];o[y*w+x]=s/(2*r+1)}
  return o}
// luminosité rapportée au fond du papier (0 = noir, 1 = papier) : supprime ombres et éclairage inégal
function normImg(px,W,H){
  const N=W*H,g=new Float32Array(N);
  for(let i=0;i<N;i++)g[i]=0.299*px[i*4]+0.587*px[i*4+1]+0.114*px[i*4+2];
  const f=8,sw=Math.ceil(W/f),sh=Math.ceil(H/f);let m=new Float32Array(sw*sh);
  for(let y=0;y<H;y++){const r=((y/f)|0)*sw;for(let x=0;x<W;x++){const k=r+((x/f)|0);if(g[y*W+x]>m[k])m[k]=g[y*W+x]}}
  m=blurF(blurF(maxF(m,sw,sh,1),sw,sh,2),sw,sh,2);
  const n=new Float32Array(N);
  for(let y=0;y<H;y++){
    const fy=Math.max(0,Math.min(sh-1,(y+.5)/f-.5)),y0=fy|0,y1=Math.min(sh-1,y0+1),ty=fy-y0;
    for(let x=0;x<W;x++){
      const fx=Math.max(0,Math.min(sw-1,(x+.5)/f-.5)),x0=fx|0,x1=Math.min(sw-1,x0+1),tx=fx-x0;
      const b=(m[y0*sw+x0]*(1-tx)+m[y0*sw+x1]*tx)*(1-ty)+(m[y1*sw+x0]*(1-tx)+m[y1*sw+x1]*tx)*ty;
      n[y*W+x]=Math.min(1,g[y*W+x]/Math.max(b,8));
    }
  }
  n.lm=boxMean(n,W,H,7);
  return n;
}
function boxMean(a,W,H,r){
  const I=new Float32Array((W+1)*(H+1)),o=new Float32Array(W*H);
  for(let y=0;y<H;y++){let s=0;for(let x=0;x<W;x++){s+=a[y*W+x];I[(y+1)*(W+1)+x+1]=I[y*(W+1)+x+1]+s}}
  for(let y=0;y<H;y++){const y0=Math.max(0,y-r),y1=Math.min(H,y+r+1);for(let x=0;x<W;x++){const x0=Math.max(0,x-r),x1=Math.min(W,x+r+1);
    o[y*W+x]=(I[y1*(W+1)+x1]-I[y0*(W+1)+x1]-I[y1*(W+1)+x0]+I[y0*(W+1)+x0])/((y1-y0)*(x1-x0))}}
  return o;
}
// composantes connexes avec tolérance (tx, ty pixels d'écart)
function cc(mk,w,h,tx,ty){
  const lab=new Int32Array(w*h).fill(-1),out=[],q=[];
  for(let s=0;s<mk.length;s++){
    if(!mk[s]||lab[s]>=0)continue;
    const c={x0:1e9,y0:1e9,x1:-1,y1:-1,n:0,p:[]};lab[s]=out.length;q.length=0;q.push(s);
    while(q.length){const p=q.pop(),y=(p/w)|0,x=p-y*w;c.n++;c.p.push(p);
      if(x<c.x0)c.x0=x;if(x>c.x1)c.x1=x;if(y<c.y0)c.y0=y;if(y>c.y1)c.y1=y;
      for(let dy=-ty;dy<=ty;dy++){const yy=y+dy;if(yy<0||yy>=h)continue;
        for(let dx=-tx;dx<=tx;dx++){const xx=x+dx;if(xx<0||xx>=w)continue;const k=yy*w+xx;if(mk[k]&&lab[k]<0){lab[k]=out.length;q.push(k)}}}}
    out.push(c);
  }
  return out;
}
const NOISE=/^[|¦!lI1()[\]{}\/\\'’‘"“”«»:;,.\-–—_~*°]+$/;
const ENDS=/[.!?…]["»”’)\]]*$/,ABBR=/^(M|MM|Mme|Mlle|Dr|St|Ste|p|pp|cf|ex|vol|chap|fig|art|av|apr|env|n°)\.$/i;
function ocrLines(data){
  const out=[];let par=0;
  const add=(l,p)=>{
    const ws=(l.words||[]).filter(w=>w.text&&w.text.trim()).map(w=>({t:w.text.trim(),c:w.confidence,x0:w.bbox.x0,y0:w.bbox.y0,x1:w.bbox.x1,y1:w.bbox.y1,m:0}));
    if(!ws.length)return;const b=l.baseline;
    out.push({ws,par:p,bl:b&&b.has_baseline!==false&&b.x1>b.x0?b:null,x0:l.bbox.x0,y0:l.bbox.y0,x1:l.bbox.x1,y1:l.bbox.y1});
  };
  if(data.blocks&&data.blocks.length){for(const b of data.blocks)for(const p of b.paragraphs||[]){par++;for(const l of p.lines||[])add(l,par)}}
  else for(const l of data.lines||[])add(l,++par);
  return out;
}
const slopeOf=L=>L.bl?(L.bl.y1-L.bl.y0)/(L.bl.x1-L.bl.x0):0;
const baseY=(L,x)=>L.bl?L.bl.y0+slopeOf(L)*(x-L.bl.x0):L.y1-0.22*(L.y1-L.y0);
const lineConf=L=>L.ws.reduce((s,w)=>s+w.c,0)/L.ws.length;
function fitBox(L){L.x0=Math.min(...L.ws.map(w=>w.x0));L.x1=Math.max(...L.ws.map(w=>w.x1));L.y0=Math.min(...L.ws.map(w=>w.y0));L.y1=Math.max(...L.ws.map(w=>w.y1))}
// retire les traits de crayon lus comme « | », « l », « ) »… en bout de ligne
function cleanLines(lines){
  const lh=1.2*(med(lines.filter(L=>L.ws.length>=3).map(L=>L.y1-L.y0))||20);
  for(const L of lines){
    const ws=L.ws,far=(a,b)=>a.x0-b.x1>0.35*lh;
    while(ws.length>1&&NOISE.test(ws[ws.length-1].t)&&(far(ws[ws.length-1],ws[ws.length-2])||ws[ws.length-1].c<55))ws.pop();
    while(ws.length>1&&NOISE.test(ws[0].t)&&(far(ws[1],ws[0])||ws[0].c<55))ws.shift();
    for(const w of ws)w.t=w.t.replace(/[|¦]/g,"");
    L.ws=ws.filter(w=>w.t);
    if(L.ws.every(w=>NOISE.test(w.t)))L.ws=[];
    if(L.ws.length)fitBox(L);
  }
  // une ligne qui enjambe la reliure (fin de la page voisine + début de la ligne) est coupée en deux
  const out=[];
  for(const L of lines){
    if(!L.ws.length)continue;
    let cur={...L,ws:[L.ws[0]]};out.push(cur);
    for(let i=1;i<L.ws.length;i++){if(L.ws[i].x0-L.ws[i-1].x1>1.2*lh){cur.cut=1;cur={...L,ws:[],cut:1};out.push(cur)}cur.ws.push(L.ws[i])}
  }
  for(const L of out){fitBox(L);fixBase(L)}
  return out.filter(L=>lineConf(L)>=40);
}
// ligne de base cohérente avec le bas des mots (celle d'une ligne coupée à la reliure ne vaut rien)
function fixBase(L,force){
  const pts=L.ws.map(w=>[(w.x0+w.x1)/2,w.y1]),h=med(L.ws.map(w=>w.y1-w.y0))||1;
  // pente robuste (médiane des pentes entre mots) et hauteur médiane : les jambages (p, q, g) ne faussent pas la ligne
  const sl=[];for(let i=0;i<pts.length;i++)for(let j=i+1;j<pts.length;j++){const dx=pts[j][0]-pts[i][0];if(Math.abs(dx)>h)sl.push((pts[j][1]-pts[i][1])/dx)}
  let s=sl.length?med(sl):0;if(Math.abs(s)>0.2)s=0;
  if(!force&&L.bl&&!L.cut&&Math.abs(slopeOf(L))<0.2&&(sl.length<3||Math.abs(slopeOf(L)-s)<0.012)&&Math.abs(med(pts.map(([x,y])=>y-baseY(L,x))))<0.3*h)return;
  if(sl.length<3&&L.bl&&!L.cut&&Math.abs(slopeOf(L))<0.2)s=slopeOf(L);
  const o=med(pts.map(([x,y])=>y-s*x));
  L.bl={x0:L.x0,y0:o+s*L.x0,x1:L.x1,y1:o+s*L.x1};
}
function edgeVal(v,dir,lh){
  const s=[...v].sort((a,b)=>dir<0?b-a:a-b),need=Math.min(3,s.length);
  for(let i=0;i<s.length;i++){const g=s.filter(x=>Math.abs(x-s[i])<=0.4*lh);if(g.length>=need)return med(g)}
  return s[0];
}
function colGeom(C){
  // recoller les morceaux d'une même ligne (photo penchée : la lecture coupe parfois une ligne en deux)
  {const hm0=med(C.lines.map(l=>l.y1-l.y0))*1.2,sc=med(C.lines.filter(l=>l.ws.length>=4&&l.bl).map(slopeOf))||0,rows=[];
    const yr=l=>{const xc=(l.x0+l.x1)/2;return baseY(l,xc)-sc*xc};
    for(const l of[...C.lines].sort((a,b)=>yr(a)-yr(b))){
      const r=!l.cut&&rows.find(r=>!r.cut&&Math.abs(r.yr-yr(l))<0.35*hm0&&r.ps.every(o=>Math.min(o.x1,l.x1)-Math.max(o.x0,l.x0)<0.3*Math.min(o.x1-o.x0,l.x1-l.x0)));
      if(r)r.ps.push(l);else rows.push({yr:yr(l),ps:[l],cut:l.cut});
    }
    C.lines=rows.map(r=>{
      if(r.ps.length===1)return r.ps[0];
      r.ps.sort((a,b)=>a.x0-b.x0);const m=r.ps[0];
      for(const l of r.ps.slice(1)){
        const a=m.ws[m.ws.length-1],b=l.ws[0];
        if(b.x0-a.x1<0.12*hm0){a.t+=b.t;a.x1=b.x1;a.y0=Math.min(a.y0,b.y0);a.y1=Math.max(a.y1,b.y1);a.m=a.m||b.m;m.ws=m.ws.concat(l.ws.slice(1))} // mot coupé en deux morceaux
        else m.ws=m.ws.concat(l.ws);
      }
      fitBox(m);fixBase(m,1);return m;
    });
    // 2e passe (photo en perspective : chaque ligne a sa propre pente) : deux morceaux côte à côte, dans le prolongement l'un de l'autre
    for(let ch=true;ch;){ch=false;
      for(let i=0;i<C.lines.length&&!ch;i++)for(let j=0;j<C.lines.length&&!ch;j++){
        if(i===j)continue;const a=C.lines[i],b=C.lines[j];if(a.x0>b.x0||!a.bl||!b.bl)continue;
        const gap=b.x0-a.x1;if(gap<-0.3*hm0||gap>2.5*hm0)continue;
        const xm=(a.x1+b.x0)/2;if(Math.abs(baseY(a,xm)-baseY(b,xm))>0.35*hm0)continue;
        if(C.lines.some(o=>o!==a&&o!==b&&o.x0<xm&&o.x1>xm&&Math.abs(baseY(o,xm)-baseY(a,xm))<0.35*hm0))continue;
        a.ws=a.ws.concat(b.ws).sort((p,q)=>p.x0-q.x0);fitBox(a);fixBase(a,1);C.lines.splice(j,1);ch=true}}
  }
  // mots séparés du reste de la ligne par un grand vide (autre page de l'autre côté de la reliure, note de marge) : écartés
  {const hm1=med(C.lines.map(l=>l.y1-l.y0))||10;
    for(const l of C.lines){if(l.ws.length<2)continue;const w=[...l.ws].sort((a,b)=>a.x0-b.x0),seg=[[w[0]]];
      for(let i=1;i<w.length;i++){if(w[i].x0-w[i-1].x1>2.2*hm1)seg.push([]);seg[seg.length-1].push(w[i])}
      if(seg.length>1){const let_=g=>g.reduce((a,x)=>a+(x.t.match(/\p{L}/gu)||[]).length,0);seg.sort((a,b)=>let_(b)-let_(a));l.ws=seg[0];fitBox(l);fixBase(l,1)}}}
  // lignes qui commencent loin à droite (ou finissent loin à gauche) de la colonne : texte de la page voisine
  {const m0=med(C.lines.map(l=>l.x0)),m1=med(C.lines.map(l=>l.x1)),wd=m1-m0;if(wd>0&&C.lines.length>=4)C.lines=C.lines.filter(l=>l.x0<m0+0.6*wd&&l.x0>m0-0.3*wd||l.x1-l.x0>0.5*wd)}
  const L=C.lines;
  let sl=L.filter(l=>l.ws.length>=4&&l.bl).map(slopeOf);if(sl.length<3)sl=L.filter(l=>l.ws.length>=2&&l.bl).map(slopeOf); // lignes en morceaux (photo très penchée)
  C.b=-(sl.length?med(sl):0);
  for(const l of L)l.yc=baseY(l,(l.x0+l.x1)/2);
  L.sort((a,b)=>a.yc-b.yc);
  const hm=med(L.map(l=>l.y1-l.y0)),d=[];
  for(let i=1;i<L.length;i++){const v=L[i].yc-L[i-1].yc;if(v>0.6*hm&&v<2.2*hm)d.push(v)}
  C.lh=d.length?med(d):1.25*hm;
  // bords du bloc de texte, d'après les vrais mots (un trait lu comme « \ » ou « a » ne compte pas)
  const wordy=w=>/[A-Za-zÀ-ÖØ-öø-ÿ0-9]{2,}/.test(w.t);
  const e1=l=>{for(let i=l.ws.length-1;i>=0;i--)if(wordy(l.ws[i]))return l.ws[i].x1;return l.x1};
  const e0=l=>{for(const w of l.ws)if(wordy(w))return w.x0;return l.x0};
  C.R=edgeVal(L.map(l=>e1(l)-C.b*baseY(l,e1(l))),-1,C.lh);
  C.Lf=edgeVal(L.map(l=>e0(l)-C.b*baseY(l,e0(l))),1,C.lh);C.bR=C.bL=C.b;
  // photo prise de biais : le bord de la colonne n'est pas perpendiculaire aux lignes → chaque bord est ajusté sur les fins de lignes
  const fit=(pts,dir)=>{
    if(pts.length<4)return null;let best=null;const tol=0.35*C.lh,need=3,maxOut=Math.max(1,Math.floor(0.08*pts.length));
    for(let i=0;i<pts.length;i++)for(let j=i+1;j<pts.length;j++){const[ya,xa]=pts[i],[yb,xb]=pts[j];if(Math.abs(yb-ya)<2*C.lh)continue;
      const sl=(xb-xa)/(yb-ya);if(Math.abs(sl-C.b)>0.12)continue;const c=xa-sl*ya,inl=pts.filter(([y,x])=>Math.abs(x-(c+sl*y))<tol);
      // bord extérieur : presque aucune ligne ne dépasse (alinéas et fins de paragraphe restent à l'intérieur)
      const out=pts.filter(([y,x])=>dir*(x-(c+sl*y))>0.4*C.lh).length;if(out>maxOut)continue;
      if(inl.length>=need&&(!best||inl.length>best.n||(inl.length===best.n&&dir*c>dir*best.c)))best={n:inl.length,c,sl,inl,out}}
    if(!best)return null;
    const ys=best.inl.map(p=>p[0]),xs=best.inl.map(p=>p[1]),my=ys.reduce((a,b)=>a+b)/ys.length,mx=xs.reduce((a,b)=>a+b)/xs.length;
    let sxy=0,syy=0;ys.forEach((y,k)=>{sxy+=(y-my)*(xs[k]-mx);syy+=(y-my)**2});const sl=syy?sxy/syy:best.sl;
    return Math.abs(sl-C.b)<=0.12?{b:sl,c:mx-sl*my}:{b:best.sl,c:best.c};
  };
  const fR=fit(L.map(l=>[baseY(l,e1(l)),e1(l)]),1),fL=fit(L.map(l=>[baseY(l,e0(l)),e0(l)]),-1);
  if(fR){C.bR=fR.b;C.R=fR.c}if(fL){C.bL=fL.b;C.Lf=fL.c}
  // ce qui dépasse nettement des bords (traits, notes de marge) n'est pas du texte du livre
  for(const l of L){const r=C.R+C.bR*l.yc+0.3*C.lh,f=C.Lf+C.bL*l.yc-0.3*C.lh;l.ws=l.ws.filter(w=>w.x0<=r&&w.x1>=f);
    // mot qui commence (ou finit) au-delà du bord par un signe vertical : c'est le trait de marge collé à la lettre
    const a=l.ws[0],z=l.ws[l.ws.length-1],cw=w=>(w.x1-w.x0)/Math.max(1,[...w.t].length);
    if(a&&a.x0<f&&/^[|¦!lI1ÎÏ\[\](){}\/\\]./.test(a.t)&&/[A-Za-zÀ-ÿ]{2,}/.test(a.t.slice(1))){const k=cw(a);a.t=a.t.slice(1);a.x0+=k;a.mg=1}
    if(z&&z.x1>r&&/.[|¦!lI1\[\](){}\/\\]$/.test(z.t)&&/[A-Za-zÀ-ÿ]{2,}/.test(z.t.slice(0,-1))){const k=cw(z);z.t=z.t.slice(0,-1);z.x1-=k;z.mg=1}
    if(l.ws.length)fitBox(l)}
  C.lines=L.filter(l=>l.ws.length);
  C.top=Math.min(...C.lines.map(l=>l.y0));C.bot=Math.max(...C.lines.map(l=>l.y1));C.marks=[];
  return C;
}
// colonnes de texte (une ou deux pages visibles)
function findCols(lines){
  let good=lines.filter(L=>L.ws.length>=3&&lineConf(L)>=65);
  if(good.length<2)good=lines.filter(L=>L.ws.length>=2);
  if(!good.length)return[];
  const wm=med(good.map(L=>L.x1-L.x0));
  good.sort((a,b)=>(a.x0+a.x1)-(b.x0+b.x1));
  const gr=[[good[0]]];
  for(let i=1;i<good.length;i++){if((good[i].x0+good[i].x1-good[i-1].x0-good[i-1].x1)/2>0.45*wm)gr.push([]);gr[gr.length-1].push(good[i])}
  const big=Math.max(...gr.map(g=>g.length));
  const cols=gr.filter(g=>g.length>=Math.max(2,0.3*big)).map(g=>{
    const a=g.map(L=>L.x0).sort((p,q)=>p-q),b=g.map(L=>L.x1).sort((p,q)=>p-q);
    return{x0:a[Math.floor(0.1*(a.length-1))],x1:b[Math.ceil(0.9*(b.length-1))],lines:[]}});
  for(const L of lines){let best=null,bo=0;for(const C of cols){const o=Math.min(L.x1,C.x1)-Math.max(L.x0,C.x0);if(o>bo){bo=o;best=C}}if(best&&bo>=0.5*(L.x1-L.x0))best.lines.push(L)}
  return cols.filter(C=>C.lines.length).map(colGeom);
}
// traits verticaux au crayon dans la marge droite (side=1) ou gauche (side=-1).
// Suivi de trait : la marge est mise à plat le long du bord du texte, puis on cherche les chemins presque verticaux plus sombres
// que le papier de CHAQUE côté. Le signal est cumulé sur toute la hauteur : un trait pâle mais long ressort, un bord (doigt, page, ombre) non.
function marginMarks(n,px,W,H,C,side){
  const lh=C.lh,E=side>0?C.R:C.Lf,EB=side>0?C.bR:C.bL,ex=y=>E+EB*y,st=lh/24,dy=lh/12,o0=0.1*lh;
  const yA=C.top-0.7*lh,nr=Math.floor((C.bot+0.9*lh-yA)/dy),nk=60,A=new Float32Array(nr*nk).fill(-1);
  if(nr<8)return[];
  const words=C.lines.flatMap(L=>L.ws.filter(w=>/[\p{L}\p{N}]{2}/u.test(w.t)));
  for(let r=0;r<nr;r++){
    const y0=yA+r*dy,y1=y0+dy,ww=words.filter(w=>w.y1+2>y0&&w.y0-2<y1),ya=Math.round(y0),yb=Math.max(ya+1,Math.round(y1));
    for(let k=0;k<nk;k++){let s=0,c=0,out=0;
      for(let y=ya;y<yb;y++){const e=ex(y)+side*o0,u=e+side*k*st,v=e+side*(k+1)*st;
        let xa=Math.round(Math.min(u,v)),xb=Math.max(xa+1,Math.round(Math.max(u,v)));
        for(let x=xa;x<xb;x++){if(x<0||x>=W||y<0||y>=H){out++;continue}
          if(ww.length&&side*(x-ex(y))<0.4*lh&&ww.some(w=>x>=w.x0-2&&x<=w.x1+2)){s+=1;c++;continue}
          s+=n[y*W+x];c++}}
      if(c&&out<=c)A[r*nk+k]=s/c}
  }
  const box=(M,r,a,b)=>{let s=0,c=0;for(let k=Math.max(0,a);k<=Math.min(nk-1,b);k++){const v=M[r*nk+k];if(v>=0){s+=v;c++}}return c?s/c:-1};
  const ridge=M=>{const R=new Float32Array(nr*nk);
    for(let r=0;r<nr;r++)for(let k=1;k<nk-3;k++){const c=box(M,r,k-1,k+1);if(c<0)continue;let q=0;
      for(const[u,v]of[[4,6],[6,9]]){const l=k-u<0?box(M,r,0,0):box(M,r,k-v,k-u),d=box(M,r,k+u,k+v);if(l>=0&&d>=0)q=Math.max(q,Math.min(l,d)-c)}
      R[r*nk+k]=q}
    return R};
  const B=new Float32Array(nr*nk);
  for(let r=0;r<nr;r++)for(let k=0;k<nk;k++){let s=0,c=0;for(let j=-2;j<=2;j++){const q=r+j;if(q>=0&&q<nr&&A[q*nk+k]>=0){s+=A[q*nk+k];c++}}B[r*nk+k]=c?s/c:-1}
  const R=ridge(B),R1=ridge(A),t=0.045,G=new Float32Array(nr*nk);
  for(let i=0;i<G.length;i++)G[i]=Math.min(R[i],0.12)-t;
  const DBG=self.__mdbg,paths=[];
  for(let it=0;it<14;it++){
    const S=new Float32Array(nr*nk),P=new Int8Array(nr*nk).fill(9);let bs=0,bi=-1;
    for(let r=0;r<nr;r++)for(let k=0;k<nk;k++){let m=0,q=9;
      if(r)for(let d=-1;d<=1;d++){const kk=k+d;if(kk<0||kk>=nk)continue;const v=S[(r-1)*nk+kk]-(d?0.012:0);if(v>m){m=v;q=d}}
      const v=m+G[r*nk+k];if(v>0){S[r*nk+k]=v;P[r*nk+k]=q;if(v>bs){bs=v;bi=r*nk+k}}}
    if(bi<0||bs<0.25)break;
    const pt=[];let r=(bi/nk)|0,k=bi-r*nk;for(;;){pt.push([r,k]);const q=P[r*nk+k];if(q===9||!r)break;r--;k+=q}
    pt.reverse();for(const[r,k]of pt)for(let j=-3;j<=3;j++)if(k+j>=0&&k+j<nk)G[r*nk+k+j]=-1;
    // un chemin qui enjambe un vide de plus d'un tiers d'interligne, ce sont deux traits
    let cur=[],gap=[];const cut=()=>{if(cur.length>=6)paths.push({pt:cur});cur=[];gap=[]};
    for(const q of pt){if(R[q[0]*nk+q[1]]<0.03){gap.push(q);if(gap.length>4)cut()}else{if(cur.length)cur.push(...gap);gap=[];cur.push(q)}}
    cut();
  }
  // reflets d'un trait plus fort juste à côté : écartés
  {const str=p=>med(p.pt.map(([r,k])=>R[r*nk+k]));for(const p of paths){p.r0=p.pt[0][0];p.r1=p.pt[p.pt.length-1][0];p.at=new Map(p.pt);p.s=str(p)}
    for(let i=paths.length-1;i>=0;i--){const p=paths[i];if(paths.some(q=>{if(q===p||q.s<1.6*p.s)return false;let c=0;for(const[r,k]of p.pt)if(q.at.has(r)&&Math.abs(q.at.get(r)-k)<=5)c++;return c>0.6*p.pt.length}))paths.splice(i,1)}}
  const own=new Uint8Array(nr*nk);for(const p of paths)for(const[r,k]of p.pt)for(let j=-4;j<=4;j++)if(k+j>=0&&k+j<nk)own[r*nk+k+j]=1;
  for(const p of paths){
    const N=p.pt.length;p.y0=yA+p.r0*dy;p.y1=yA+(p.r1+1)*dy;p.len=(p.y1-p.y0)/lh;p.km=med(p.pt.map(q=>q[1]));
    p.m=p.pt.reduce((a,[r,k])=>a+R[r*nk+k],0)/N;
    p.cov=p.pt.filter(([r,k])=>Math.max(R1[r*nk+k],k?R1[r*nk+k-1]:0,k<nk-1?R1[r*nk+k+1]:0)>0.5*t).length/N;
    let d=0,c=0;const gl=[],gr=[];
    for(const[r,k]of p.pt){for(let j=-16;j<=16;j++){const q=k+j;if(q<0||q>=nk||own[r*nk+q]||A[r*nk+q]<0)continue;c++;if(A[r*nk+q]<0.8)d++}
      const a=box(A,r,k-8,k-5),b=box(A,r,k+5,k+8);if(a>=0&&b>=0){gl.push(a);gr.push(b)}}
    p.iso=c?d/c:1;p.diff=gl.length?Math.abs(med(gl)-med(gr)):1;p.pap=gl.length?Math.min(med(gl),med(gr)):0;
  }
  // même papier des deux côtés ? (bord de page : la table ou la page d'après, au-delà, n'a pas la même teinte)
  const tint=(p,a,b)=>{const R0=[],G0=[];for(let i=0;i<p.pt.length;i+=2){const[r,k]=p.pt[i],y=Math.round(yA+(r+.5)*dy);if(y<0||y>=H)continue;
      for(let q=k+a;q<=k+b;q+=2){const x=Math.round(ex(y)+side*(o0+(q+.5)*st));if(x<0||x>=W||n[y*W+x]<0.85)continue;const j=(y*W+x)*4,t=px[j]+px[j+1]+px[j+2]+1;R0.push(px[j]/t);G0.push(px[j+2]/t)}}
    return R0.length>4?[med(R0),med(G0)]:null};
  const same=(p,q)=>{const out=tint(p.km>q.km?p:q,7,20),inn=tint(p.km>q.km?q:p,-14,-6);return!out||!inn?0:Math.max(Math.abs(out[0]-inn[0]),Math.abs(out[1]-inn[1]))};
  const top=Math.max(0,(C.top-0.35*lh-yA)/dy),bot=(C.bot+0.35*lh-yA)/dy;
  const fine=p=>p.cov>=0.85&&p.iso<=0.08&&p.pap>=0.78&&p.s>=0.05&&!(p.r0<=top&&p.r1>=bot)&&!(p.pap<0.9&&p.y1-p.y0>0.9*(C.bot-C.top)); // d'un bout à l'autre et au-delà du texte : reliure ou bord de page
  // double trait : deux chemins face à face, à peu près parallèles (ils peuvent se rejoindre à un bout)
  for(const p of paths)for(const q of paths){if(p===q||!fine(p)||!fine(q)||q.len<0.7||Math.min(p.s,q.s)<0.4*Math.max(p.s,q.s))continue;
    const ds=[];for(const[r,k]of p.pt)if(q.at.has(r))ds.push(Math.abs(q.at.get(r)-k));
    const a=Math.min(p.pt.length,q.pt.length),b=Math.max(p.pt.length,q.pt.length);if(ds.length<0.8*a||a<0.25*b)continue; // l'un des deux peut n'être suivi qu'en partie (traits qui se croisent)
    const m=med(ds),sp=med(ds.map(v=>Math.abs(v-m))),ends=Math.max(Math.abs(p.y0-q.y0),Math.abs(p.y1-q.y1))<=0.5*lh; // mêmes extrémités : tracés du même geste
    // du papier clair entre les deux traits (à la reliure, le second « trait » n'est que le dégradé du premier)
    const gap=[];for(const[r,k]of p.pt){const j=q.at.get(r);if(j===undefined||Math.abs(j-k)<5)continue;const lo=Math.min(j,k),hi=Math.max(j,k);let x=0;for(let i=lo+2;i<=hi-2;i++)x=Math.max(x,B[r*nk+i]);gap.push(x-Math.max(B[r*nk+k],B[r*nk+j]))}
    if(gap.length<0.25*ds.length||med(gap)<0.03)continue;
    if(m>=3.5&&m<=27&&sp<=0.5*m+1.5){p.gap=med(gap);p.tint=same(p,q);if(p.tint<=(ends?0.015:0.006))p.pair=q}}
  const good=paths.filter(p=>{
    if(!p.pair)p.tint=same(p,p);
    const ok=p.pair?p.len>=0.8:fine(p)&&p.len>=1.2&&p.s>=0.08&&p.iso<=0.03&&p.pap>=0.88&&p.diff<=0.06&&p.tint<=0.004;
    if(DBG)DBG.push([side,ok?"OK":"non",p.pair?"double":"simple","y",Math.round(p.y0),Math.round(p.y1),"x",Math.round(ex((p.y0+p.y1)/2)+side*(o0+p.km*st)),"len",p.len.toFixed(1),"s",p.s.toFixed(3),"tint",p.tint.toFixed(3),"cov",p.cov.toFixed(2),"gap",(p.gap||0).toFixed(3),"iso",p.iso.toFixed(2),"pap",p.pap.toFixed(2),"diff",p.diff.toFixed(2)]);
    return ok});
  return good.map(p=>{const pts=[];
    for(const[r,k]of p.pt)for(let y=Math.round(yA+r*dy);y<Math.round(yA+(r+1)*dy);y++)for(let j=-3*st;j<=4*st;j++){const x=Math.round(ex(y)+side*(o0+k*st+j));if(x>=0&&x<W&&y>=0&&y<H&&n[y*W+x]<0.93)pts.push(y*W+x)}
    return{y0:p.y0,y1:p.y1,x:ex((p.y0+p.y1)/2)+side*(o0+(p.km+.5)*st),pts,dbl:!!p.pair,f:p.len*p.s}});
}
function applyMargin(C,marks,side){
  const gr=[];for(const m of [...marks].sort((a,b)=>a.y0-b.y0)){const g=gr.find(g=>m.y0<=g.y1&&m.y1>=g.y0);if(g){g.y1=Math.max(g.y1,m.y1);m.g=g}else{const h={y0:m.y0,y1:m.y1};gr.push(h);m.g=h}}
  for(const m of marks)for(const L of C.lines){
    const xx=Math.min(Math.max(m.x,L.x0),L.x1),yb=baseY(L,xx)-C.b*(m.x-xx); // ligne courte : on prolonge avec la pente de la page
    if(m.y0<=yb-0.3*C.lh&&m.y1>=yb-0.15*C.lh){m.used=1;const part=m.y1<yb-0.02*C.lh||m.y0>yb-0.5*C.lh;for(const w of L.ws){if(!w.m||!part)w.mp=part&&!(w.m&&!w.mp);w.m=1;if(!w.g)w.g=m.g}}
  }
}
// en-tête courant et numéro de page : pas du texte à retenir
function trimPage(C){
  const L=C.lines,lh=C.lh,real=l=>l.ws.some(w=>/\p{L}{3}/u.test(w.t)&&w.c>=55),num=l=>/^[-–—\s]*\d{1,3}[-–—.\s]*$/.test(l.ws.map(w=>w.t).join(" "));
  // signe isolé loin du dernier mot (bout de trait, tache) : il faisait passer une fin de paragraphe pour une ligne pleine
  for(const l of L)for(const end of[1,0])while(l.ws.length>1){const w=end?l.ws[l.ws.length-1]:l.ws[0],v=end?l.ws[l.ws.length-2]:l.ws[1],gap=end?w.x0-v.x1:v.x0-w.x1,k=(w.t.match(/[\p{L}\p{N}]/gu)||[]).length;
    if(k<=1&&(gap>0.9*lh||w.c<50&&gap>0.45*lh||!k&&gap>0.45*lh&&!/[—–«»?!:;-]/.test(w.t))){if(end)l.ws.pop();else l.ws.shift();fitBox(l)}else break}
  while(L.length>3&&!real(L[L.length-1])&&!num(L[L.length-1])&&!ENDS.test(L[L.length-1].ws.map(w=>w.t).join(" ")))L.pop();
  while(L.length>3&&!real(L[0]))L.shift();
  const let_=l=>l.ws.map(w=>w.t).join("").replace(/[^\p{L}]/gu,""),caps=l=>{const t=let_(l);return t.length>=3&&t.replace(/[^\p{Lu}]/gu,"").length>=0.6*t.length};
  // tout ce qui est au-dessus du premier grand vide, si ça commence en capitales ou par un tiret
  if(L.length>4&&(caps(L[0])||/^[—–-]/.test(L[0].ws[0].t)))for(let k=1;k<=3;k++)if(L[k].yc-L[k-1].yc>1.4*lh){L.splice(0,k);break}
  const z=L[L.length-1];if(L.length>3&&/^[-–—\s]*\d{1,3}[-–—.\s]*$/.test(z.ws.map(w=>w.t).join(" "))&&z.yc-L[L.length-2].yc>1.4*lh)L.pop();
}
// soulignements sous la ligne de base
function underMarks(n,W,H,C){
  const lh=C.lh;
  for(const L of C.lines){
    if(lineConf(L)<60)continue;
    // bas réel des lettres : la bande de recherche commence juste en dessous (sinon les empattements ressemblent à un trait)
    const dA=-Math.round(0.4*lh),dB=Math.round(0.5*lh),prof=[];
    for(let d=dA;d<=dB;d++){let c=0,t=0;for(let x=Math.round(L.x0);x<=L.x1;x+=2){const y=Math.round(baseY(L,x)+d);if(y<0||y>=H)continue;t++;if(n[y*W+x]<0.5)c++}prof.push(t?c/t:0)}
    const body=Math.max(...prof.slice(0,-dA));let d0=-1;
    for(let d=0;d<=dB;d++)if(prof[d-dA]<0.25*body){d0=d+1;break}
    if(d0<0||d0>0.25*lh)continue; // géométrie de ligne douteuse
    const below=C.lines.filter(o=>o!==L&&o.yc>L.yc&&o.yc-L.yc<1.6*lh).map(o=>{const v=o.ws.map(w=>baseY(o,(w.x0+w.x1)/2)-w.y0).sort((p,q)=>p-q);return{o,a:v[Math.floor(0.8*(v.length-1))]}});
    const xa=Math.max(0,Math.round(L.x0-0.1*lh)),xb=Math.min(W-1,Math.round(L.x1+0.1*lh)),d1=Math.round(0.42*lh),sw=xb-xa+1,sh=d1-d0+1;
    if(sw<2||sh<2)continue;
    const mk=new Uint8Array(sw*sh),nv=new Float32Array(sw*sh).fill(1);
    for(let k=0;k<sw;k++){
      const x=xa+k,yb=baseY(L,x);let lim=d1;
      for(const{o,a}of below)if(x>=o.x0&&x<=o.x1)lim=Math.min(lim,Math.floor(baseY(o,x)-a-yb)-2); // ne pas descendre dans la ligne suivante
      for(let r=0;r<sh&&d0+r<=lim;r++){const y=Math.round(yb+d0+r);if(y<0||y>=H)continue;const v=n[y*W+x];nv[r*sw+k]=v;if(v<0.84&&v<n.lm[y*W+x]-0.05)mk[r*sw+k]=1}
    }
    for(const c of cc(mk,sw,sh,3,1)){
      const w=c.x1-c.x0+1,h=c.y1-c.y0+1;
      if(w<1.4*lh||w<3*h||c.n/w>0.22*lh)continue;
      const cn=new Uint16Array(w);let s=0,mn=1;
      for(const p of c.p){cn[p%sw-c.x0]++;s+=nv[p];if(nv[p]<mn)mn=nv[p]}
      const nz=[...cn].filter(v=>v),mth=med(nz),mean=s/c.n;
      if(nz.length<0.8*w||mth>Math.max(3,0.1*lh)||mn>0.68)continue; // trait continu et fin, pas un reflet du verso
      if(mean<0.45&&w>0.8*(C.R-C.Lf))continue; // filet imprimé
      if(mean<0.5&&(mth>Math.max(3,0.08*lh)||w<2*lh))continue; // trop sombre : du texte imprimé, sauf trait de stylo long et fin
      if(mean>0.76)continue;
      const u0=xa+c.x0,u1=xa+c.x1,xm=(u0+u1)/2,ym=baseY(L,xm)+d0+(c.y0+c.y1)/2;
      if(C.lines.some(o=>o!==L&&xm>=o.x0&&xm<=o.x1&&ym>baseY(o,xm)-0.55*lh&&ym<baseY(o,xm)+0.05*lh))continue; // dans une autre ligne
      const g={};for(const wd of L.ws)if(Math.min(u1,wd.x1)-Math.max(u0,wd.x0)>0.5*(wd.x1-wd.x0)){wd.m=1;if(!wd.g)wd.g=g}
    }
  }
}
// surligneur : fond nettement plus coloré que le papier, mais aussi clair que lui, et qui reste dans la colonne de texte.
// Un doigt, une ombre ou un objet posé sur la page est plus sombre, déborde de la colonne ou touche le bord de la photo.
function hiMarks(px,n,W,C){
  const v=[],lt=[],H=px.length/4/W|0,c=Math.max(2,Math.round(C.lh/8)),w=Math.floor(W/c),h=Math.floor(H/c);
  const sat=(r,g,b)=>{const m=Math.max(r,g,b);return m?(m-Math.min(r,g,b))/m:0};
  for(let y=Math.round(C.top);y<C.bot;y+=6){const a=Math.max(0,Math.round(C.Lf+C.bL*y)),b=Math.min(W-1,Math.round(C.R+C.bR*y));
    for(let x=a;x<b;x+=6){const i=y*W+x;if(n[i]<0.92)continue;v.push(sat(px[i*4],px[i*4+1],px[i*4+2]));lt.push(Math.max(px[i*4],px[i*4+1],px[i*4+2]))}}
  if(!v.length)return;
  const ps=med(v),pl=med(lt),mk=new Uint8Array(w*h);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){let r=0,g=0,b=0,q=0;
    for(let dy=0;dy<c;dy+=2)for(let dx=0;dx<c;dx+=2){const i=((y*c+dy)*W+x*c+dx)*4;r+=px[i];g+=px[i+1];b+=px[i+2];q++}
    if(Math.max(r,g,b)/q>=60&&sat(r,g,b)>=ps+0.18)mk[y*w+x]=1}
  const ok=new Uint8Array(w*h);
  for(const o of cc(mk,w,h,1,1)){
    if(o.n<12||o.x0<=1||o.y0<=1||o.x1>=w-2||o.y1>=h-2)continue;
    let out=0,li=0;for(const p of o.p){const y=((p/w)|0)*c+c/2,x=(p%w)*c+c/2;if(x<C.Lf+C.bL*y-0.8*C.lh||x>C.R+C.bR*y+0.8*C.lh||y<C.top-C.lh||y>C.bot+C.lh)out++;
      const i=(Math.round(y)*W+Math.round(x))*4;if(Math.max(px[i],px[i+1],px[i+2])>=0.8*pl)li++}
    if(out>0.15*o.n||li<0.5*o.n)continue;
    for(const p of o.p)ok[p]=1;
  }
  for(const L of C.lines)for(const wd of L.ws){let k=0,t=0;
    for(let y=wd.y0;y<=wd.y1;y+=c)for(let x=wd.x0;x<=wd.x1;x+=c){const j=Math.min(h-1,(y/c)|0)*w+Math.min(w-1,(x/c)|0);t++;if(ok[j])k++}
    if(t&&k/t>=0.4){wd.m=1;if(!wd.g)wd.g=L}}
}
// phrases complètes contenant au moins un mot marqué, regroupées en passages
// petites fautes de lecture sûres : ponctuation parasite (pointe de crayon), apostrophe perdue, espaces des guillemets
function tidy(t){
  return t.replace(/(^|\s)(des|les|de|la|le|et|à|un|une|du|que|qui|en|au|aux|ou|ne|se|sa|son|ses|leur|leurs|pour|par|sur|dans) [!|.:;·•*'’] (?=\p{Ll})/gu,"$1$2 ")
    .replace(/([?!…])\s*\.(?=\s|$)/g,"$1").replace(/(\p{L}{4,})\. (?=d['’]\p{L}|(?:de|du|des|qui|que) \p{Ll})/gu,"$1 ")
    .replace(/(^|[\s«(])(n)(est|ont|a pas|avons|avez|avait|était)(?=\s)/g,(m,a,b,c)=>/^a pas/.test(c)?m:a+"n'"+c).replace(/(^|[\s«(])([Cc])est(?=\s)/g,"$1$2'est").replace(/(^|[\s«(])([Qq]u)(il|ils|on|un|une)(?=\s)/g,"$1$2'$3").replace(/(^|[\s«(])jai(?=\s)/g,"$1j'ai")
    .replace(/îï|ïî/g,"ï").replace(/ûù|ùû/g,"û").replace(/êé/g,"ê").replace(/«\s*/g,"« ").replace(/\s*»/g," »").replace(/([\p{L}\p{N}»)])\s*([?!]+)/gu,"$1 $2").replace(/ {2,}/g," ");
}
function buildPassages(cols){
  const out=[];
  // une phrase dont seuls quelques mots sont en face du trait n'est gardée que si ce trait n'en couvre aucune autre mieux
  const cnt=new Map();for(const C of cols)for(const l of C.lines)for(const w of l.ws)if(w.m)cnt.set(w.g,(cnt.get(w.g)||0)+1);
  const only=seg=>{const g=seg.find(r=>r.w.m).w.g;return seg.filter(r=>r.w.m&&r.w.g===g).length>=0.6*cnt.get(g)};
  for(const C of [...cols].sort((a,b)=>a.x0-b.x0)){
    const lh=C.lh,paras=[];let cur=null,prev=null,pass=null;
    for(const l of C.lines){
      let brk=!cur;
      if(!brk){
        const pe=ENDS.test(prev.ws[prev.ws.length-1].t),short=prev.x1<C.R+C.bR*baseY(prev,prev.x1)-1.2*lh,ind=l.x0-(C.Lf+C.bL*l.yc);
        brk=l.yc-prev.yc>1.6*lh||short||(pe&&(ind>0.8*lh||l.par!==prev.par));
      }
      if(brk){cur=[];paras.push(cur)}
      cur.push(l);prev=l;
    }
    for(const p of paras){
      let text="";const ws=[];
      p.forEach(l=>l.ws.forEach((w,j)=>{
        if(text){if(j===0&&/[-‐]$/.test(text)&&/^[a-zà-ÿœæ]/.test(w.t))text=text.slice(0,-1);else text+=" "}
        ws.push({w,l,s:text.length});text+=w.t;ws[ws.length-1].e=text.length;
      }));
      let st=0;
      for(let i=0;i<ws.length;i++){
        const nx=ws[i+1];
        if(nx&&!(ENDS.test(ws[i].w.t)&&!ABBR.test(ws[i].w.t)&&/^[«"“(\[—–A-ZÀ-ÖØ-Þ0-9]/.test(nx.w.t)))continue;
        const seg=ws.slice(st,i+1),t=text.slice(seg[0].s,seg[seg.length-1].e);st=i+1;
        // une phrase qui ne touche le trait que par une ligne à peine couverte (fin du trait en crochet) n'est pas retenue
        const nm=seg.filter(r=>r.w.m).length;
        if(!seg.some(r=>r.w.g==="tap")&&(!seg.some(r=>r.w.m&&!r.w.mp)||nm<0.35*seg.length&&!only(seg))){pass=null;continue}
        const gs=new Set(seg.filter(r=>r.w.m).map(r=>r.w.g));
        if(pass&&pass.p!==p&&![...gs].some(g=>pass.g.has(g)))pass=null; // autre paragraphe, autre marque : nouveau passage
        if(!pass){pass={parts:[],lines:new Set(),p:null,ws:[]};out.push(pass)}
        pass.parts.push((pass.p===p?" ":pass.parts.length?"\n":"")+t);pass.p=p;pass.g=gs;seg.forEach(r=>{pass.lines.add(r.l);pass.ws.push(r.w)});
      }
    }
  }
  // « SI le vent » → « Si le vent » (2 capitales en début de phrase, suivies de minuscules)
  return out.map(p=>({text:tidy(p.parts.join("").replace(/(^|[\s«(])([dljnmtsc]|qu) (?=[aeiouyhéèêàâîôûœ]\p{L})/giu,"$1$2'").replace(/(^|[.!?…]\s+|\n)([A-ZÀ-Ý])([A-ZÀ-Ý])(?=\s+[a-zà-ÿ])/g,(m,a,b,c)=>a+b+c.toLowerCase())),lines:p.lines,ws:p.ws})).map(p=>{const C=[...cols].sort((a,b)=>b.lines.length-a.lines.length)[0];
    p.top=!!C&&p.lines.has(C.lines[0]);p.open=!!C&&p.lines.has(C.lines[C.lines.length-1])&&!ENDS.test(p.text.trim());return p});
}
// passage douteux : trop de mots mal lus (confiance < 60) ou texte incohérent → décoché, à corriger ou à refaire
const SHORT=new Set("dû dé té né pô fi ru us ex if os an ut a à y ô au ai as ça ce ci de du en es et eu il je la là le lu ma me mi mû ne né ni nu on or ou où pu qu sa se si ta te tu un va vu vs ah eh oh ok".split(" "));
function pasDoubt(p){
  const w=(p.ws||[]).filter(x=>(x.t.match(/\p{L}/gu)||[]).length>=3),r=[];
  if(w.length&&w.filter(x=>x.c<60).length/w.length>0.15)r.push("beaucoup de mots mal lus");
  if(typeof visSane==="function"&&!visSane(p.text))r.push("texte incohérent");
  // un mot très mal lu, ou un mot court qui n'existe pas en français (« dy », « ti »), suffit à douter
  const bad=(p.ws||[]).filter((x,i,v)=>{if(/[-‐]$/.test(x.t)||i&&/[-‐]$/.test(v[i-1].t))return false; // moitié d'un mot coupé en fin de ligne
    const t=x.t.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu,"");if(!t||/\d/.test(t)||/^([dljnmtsc]|qu)$/.test(t)&&v[i+1]&&/^[aeiouyhéèêàâîôûœ]/i.test(v[i+1].t))return false; // « d immigrés » : l'apostrophe est rétablie
    if(x.c<60&&t.length>=2&&!/['’-]/.test(t)&&!/[^\p{L}\p{N}]/u.test(x.t))return true; // la ponctuation (… , ;) fait baisser la confiance sans que le mot soit faux
    return t.length<=2&&!SHORT.has(t.replace(/^[ldjmnstcq]['’]/,""))});
  if(bad.length&&!r.length)r.push("mot douteux : « "+bad.slice(0,3).map(x=>x.t).join(" », « ")+" »");
  return r;
}
// numéro de page : nombre isolé en haut près d'un bord (pas un numéro de chapitre centré), sinon en bas
async function readPageNum(px,W,H,cols,wk){
  const C=[...cols].sort((a,b)=>b.lines.length-a.lines.length)[0],lh=C.lh,L=C.lines[C.lines.length-1],f=Math.max(1,Math.round(lh/20));
  const y0=Math.round(L.y1+0.3*lh),y1=Math.min(H,Math.round(y0+4.6*lh)),x0=Math.max(0,Math.round(C.Lf+C.bL*y0)),x1=Math.min(W,Math.round(C.R+C.bR*y0)),w=Math.floor((x1-x0)/f),h=Math.floor((y1-y0)/f);
  if(h*f<0.8*lh||w*f<4*lh)return;
  const n=normImg(px,W,H),mk=new Uint8Array(w*h),u=lh/f;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){let m=1;for(let j=0;j<f;j++)for(let i=0;i<f;i++)m=Math.min(m,n[(y0+y*f+j)*W+x0+x*f+i]);if(m<0.62)mk[y*w+x]=1}
  // le numéro : un petit groupe de signes isolé, proche du milieu de la colonne
  const g=cc(mk,w,h,Math.max(1,Math.round(0.22*u)),1).filter(c=>{const cw=c.x1-c.x0+1,ch=c.y1-c.y0+1;return ch>=0.25*u&&ch<=0.95*u&&cw>=0.12*u&&cw<=2*u}).sort((a,b)=>Math.abs((a.x0+a.x1-w)/2)-Math.abs((b.x0+b.x1-w)/2));
  const paper=c=>{let t=0,k=0;const e=Math.round(0.5*u);for(let y=c.y0-e;y<=c.y1+e;y++)for(let x=c.x0-e;x<=c.x1+e;x++){if(x>=c.x0-1&&x<=c.x1+1&&y>=c.y0-1&&y<=c.y1+1)continue;t++;if(x>=0&&y>=0&&x<w&&y<h&&n[(y0+y*f)*W+x0+x*f]>0.88)k++}return k>0.93*t}; // entouré de papier nu (pas un doigt ni un bord)
  for(const c of g.filter(paper).slice(0,3)){
    const m=Math.round(0.35*lh),X=x0+c.x0*f-m,Y=y0+c.y0*f-m,cw=(c.x1-c.x0+1)*f+2*m,ch=(c.y1-c.y0+1)*f+2*m,src=grayCanvas(n,W,H,X,Y,cw,ch,null),k=Math.max(1,Math.min(3,90/ch)),z=document.createElement("canvas");
    z.width=Math.round(cw*k)+80;z.height=Math.round(ch*k)+40;const q=z.getContext("2d");q.fillStyle="#fff";q.fillRect(0,0,z.width,z.height);q.imageSmoothingQuality="high";q.drawImage(src,40,20,z.width-80,z.height-40);
    for(const psm of[7,8]){const raw=[];try{await ocrRun(wk,z,psm,raw)}catch(e){continue}
      const t=raw.flatMap(l=>l.ws).filter(w=>w.c>=70).map(w=>w.t).join("").replace(/[-–—.,\s]/g,"");if(/^\d{1,3}$/.test(t)){cols.pg=t;return}}
  }
}
function pageNum(cols){
  if(cols.pg)return cols.pg;
  let bas="";
  for(const L of[...(cols.raw||[]),...cols.flatMap(c=>c.lines)])for(const[i,w]of L.ws.entries()){
    if(!/^\d{1,4}$/.test(w.t)||w.c<60)continue;
    const p=L.ws[i-1],q=L.ws[i+1],g=cols[0].lh*1.5;
    if((p&&w.x0-p.x1<g)||(q&&q.x0-w.x1<g))continue; // un numéro de page est isolé (sinon c'est un chiffre du texte)
    const xc=(w.x0+w.x1)/2,yc=(w.y0+w.y1)/2;
    for(const C of cols){
      const l=C.Lf+C.bL*yc,r=C.R+C.bR*yc,lh=C.lh;
      if(xc<l-lh||xc>r+lh)continue;
      if(yc<C.lines[0].yc-0.3*lh&&yc>C.top-4*lh&&(Math.abs(xc-l)<2*lh||Math.abs(xc-r)<2*lh))return w.t;
      if(yc>C.bot-1.5*lh&&yc<C.bot+4*lh)bas=w.t;
    }
  }
  return bas;
}
/* Dessins et schémas d'une page : un grand blanc entre deux lignes de texte, avec de l'encre dedans.
   Marqué (m) s'il est longé par un trait de la marge, ou par un trait de crayon tracé à côté de lui (crochet, accolade, trait) :
   haut, étroit, au bord du dessin, plus pâle que l'encre d'imprimerie. Les autres restent proposés : on les touche pour les garder. */
function findFigs(n,W,H,cols){
  const figs=[],DBG=self.__mdbg;
  for(const C of cols){
    const lh=C.lh,Ls=[...C.lines].sort((a,b)=>a.y0-b.y0);if(Ls.length<2)continue;
    const X0=Math.max(0,Math.round(C.Lf-1.8*lh)),X1=Math.min(W,Math.round(C.R+1.8*lh)),w=X1-X0;if(w<4*lh)continue;
    const ink=[];for(const L of Ls.slice(0,14))for(const wd of L.ws.slice(0,6)){let m=1;for(let y=Math.max(0,Math.round(wd.y0));y<Math.min(H,wd.y1);y+=2)for(let x=Math.max(0,Math.round(wd.x0));x<Math.min(W,wd.x1);x+=2)m=Math.min(m,n[y*W+x]);ink.push(m)}
    const dark=med(ink); // niveau de l'encre d'imprimerie
    const isCap=L=>!!L&&L.x0>C.Lf+1.2*lh&&L.x1<C.R-1.2*lh&&L.x1-L.x0<0.7*(C.R-C.Lf); // légende : ligne courte, en retrait des deux côtés
    for(let i=0;i+1<Ls.length;i++){
      const a=Ls[i],b=Ls[i+1];if(b.y0-a.y1<2.5*lh)continue;
      const y0=Math.max(0,Math.round(a.y1+0.25*lh)),y1=Math.min(H,Math.round(b.y0-0.2*lh)),h=y1-y0;if(h<2*lh)continue;
      const mk=new Uint8Array(w*h);let cnt=0;
      for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(n[(y0+y)*W+X0+x]<0.82){mk[y*w+x]=1;cnt++}
      if(cnt<0.004*w*h||cnt>0.6*w*h)continue; // du blanc (fin de chapitre) ou une zone sombre (bord de photo) : pas un dessin
      const r=Math.max(1,Math.round(lh/14)),cs=cc(mk,w,h,r,r).filter(c=>c.n>=6);
      const tall=c=>{const ch=c.y1-c.y0+1,cw=c.x1-c.x0+1;return ch>=Math.max(2.2*lh,0.45*h)&&cw<=0.5*ch&&(cw<=0.6*lh||c.n<=0.4*cw*ch)&&!(c.y0<=1&&c.y1>=h-2)};
      const pale=c=>{const v=[];for(let j=0;j<c.p.length;j+=3){const p=c.p[j],yy=(p/w)|0;v.push(n[(y0+yy)*W+X0+p-yy*w])}v.sort((x,y)=>x-y);return v[Math.floor(v.length*0.1)]};
      const cand=cs.filter(tall),rest=cs.filter(c=>!cand.includes(c)&&c.n>=12);if(!rest.length)continue;
      let bx0=Math.min(...rest.map(c=>c.x0)),bx1=Math.max(...rest.map(c=>c.x1));const span=Math.max(1,bx1-bx0);
      const pm=cand.filter(c=>{const cx=(c.x0+c.x1)/2,side=cx<bx0+0.08*span||cx>bx1-0.08*span,pv=pale(c),ok=side&&pv>dark+0.12;
        if(DBG)DBG.push(["FIG",ok?"crayon":"non","y",y0+c.y0,y0+c.y1,"x",X0+c.x0,X0+c.x1,"pâleur",pv.toFixed(2),"encre",dark.toFixed(2),side?"au bord":"dedans"]);return ok});
      for(const c of cand)if(!pm.includes(c))rest.push(c); // trait haut mais imprimé : il fait partie du dessin
      bx0=Math.min(...rest.map(c=>c.x0));bx1=Math.max(...rest.map(c=>c.x1));
      const by0=Math.min(...rest.map(c=>c.y0)),by1=Math.max(...rest.map(c=>c.y1));
      const capL=isCap(b)?b:isCap(a)?a:null,mg=(C.marks||[]).some(m=>Math.min(m.y1,y1)-Math.max(m.y0,y0)>=Math.min(0.5*h,3*lh));
      let fx0=X0+bx0,fx1=X0+bx1,fy0=y0+by0,fy1=y0+by1;
      if(capL){fx0=Math.min(fx0,capL.x0);fx1=Math.max(fx1,capL.x1);fy0=Math.min(fy0,capL.y0);fy1=Math.max(fy1,capL.y1)}
      const pad=0.45*lh,f={x0:Math.max(0,Math.round(fx0-pad)),y0:Math.max(0,Math.round(fy0-pad)),x1:Math.min(W,Math.round(fx1+pad)),y1:Math.min(H,Math.round(fy1+pad)),zy0:y0,zy1:y1,
        cap:capL?tidy(capL.ws.map(x=>x.t).join(" ")):"",capL,m:pm.length||mg?1:0,auto:pm.length||mg?1:0,pm:pm.map(c=>({x0:X0+c.x0,y0:y0+c.y0,x1:X0+c.x1,y1:y0+c.y1}))};
      if(f.m&&capL)capL.ws.forEach(x=>{x.m=0}); // la légende sert de titre : elle n'est pas en plus un passage
      figs.push(f);
    }
  }
  return figs;
}
// image d'un dessin, découpée dans la page redressée
function figCrop(R,f,max){try{const w=f.x1-f.x0,h=f.y1-f.y0,k=Math.min(1,max/Math.max(w,h)),c=document.createElement("canvas");c.width=Math.max(1,Math.round(w*k));c.height=Math.max(1,Math.round(h*k));const g=c.getContext("2d");g.fillStyle="#fff";g.fillRect(0,0,c.width,c.height);g.drawImage(R.cv,f.x0,f.y0,w,h,0,0,c.width,c.height);return c.toDataURL("image/jpeg",.86)}catch(e){return""}}
// l'image d'un dessin validé rejoint les images de l'appli (gardée sur l'appareil, envoyée à la synchro)
async function keepImg(u){const blob=await(await fetch(u)).blob(),id=uid();await idbPut({id,blob,up:0,t:Date.now()});return id}
function grayCanvas(n,W,H,x0,y0,w,h,keep){
  const oc=document.createElement("canvas");oc.width=w;oc.height=h;
  const ox=oc.getContext("2d"),od=ox.createImageData(w,h);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){const X=x0+x,Y=y0+y,i=(y*w+x)*4;let v=255;
    if(X>=0&&Y>=0&&X<W&&Y<H&&(!keep||keep(X,Y)))v=Math.max(0,Math.min(255,(n[Y*W+X]-0.1)*311));
    od.data[i]=od.data[i+1]=od.data[i+2]=v;od.data[i+3]=255}
  ox.putImageData(od,0,0);return oc;
}
function moveLines(lines,s,dx,dy){
  const f=o=>{o.x0=o.x0*s+dx;o.x1=o.x1*s+dx;o.y0=o.y0*s+dy;o.y1=o.y1*s+dy};
  for(const L of lines){f(L);L.ws.forEach(f);if(L.bl)f(L.bl)}
  return lines;
}
async function ocrRun(wk,canvas,psm,raw){
  const {data}=await ocrAt(wk,psm,canvas,{blocks:true,text:true});
  if(raw)raw.push(...ocrLines(data));
  return cleanLines(ocrLines(data));
}
// texte d'une autre page juste à côté de la colonne : cette marge n'est pas exploitable (reliure, page voisine)
function crowded(C,raw,side){
  const lh=C.lh;
  return raw.filter(L=>{
    const ws=L.ws.filter(w=>/\p{L}{3}/u.test(w.t)&&w.c>=60);if(!ws.length)return false;
    const x0=Math.min(...ws.map(w=>w.x0)),x1=Math.max(...ws.map(w=>w.x1)),yc=(L.y0+L.y1)/2;
    if(yc<C.top||yc>C.bot||L.y1-L.y0>2*lh)return false;
    const e=side>0?C.R+C.bR*yc:C.Lf+C.bL*yc;
    return side>0?x0>=e-0.3*lh&&x0<=e+3*lh&&x1>e+lh:x1<=e+0.3*lh&&x1>=e-3*lh&&x0<e-lh;
  }).length>=4;
}
// 1) repérer la colonne de texte sur l'image réduite ; 2) relire la colonne seule, traits de marge effacés (ils gênent la lecture)
const cpLines=L=>L.map(l=>({...l,bl:l.bl?{...l.bl}:null,ws:l.ws.map(w=>({...w}))}));
async function analyze(px,W,H,wk,say,G,quick){
  const n=normImg(px,W,H);
  say("Lecture de la page…");
  let raw=[],cols=[];
  if(G&&G.all){raw=moveLines(cpLines(G.raw),1/G.s,0,0);cols=findCols(moveLines(cpLines(G.all),1/G.s,0,0))}
  if(!cols.length){
  const full=grayCanvas(n,W,H,0,0,W,H,null),s1=Math.min(1,1600/Math.max(W,H));
  let p1=full;
  if(s1<1){p1=document.createElement("canvas");p1.width=Math.round(W*s1);p1.height=Math.round(H*s1);p1.getContext("2d").drawImage(full,0,0,p1.width,p1.height)}
  raw=[];let all=await ocrRun(wk,p1,3,raw);const keep=quick?cpLines(all):null;cols=findCols(moveLines(all,1/s1,0,0));moveLines(raw,1/s1,0,0);
  if(!cols.length&&s1<1){raw=[];cols=findCols(await ocrRun(wk,full,3,raw))}
  if(quick){cols.raw=raw;cols.all=keep;cols.s1=s1;return cols}
  }
  const out=[];
  for(const C of cols.slice(0,2)){
    say("Lecture fine de la page…");
    const lh=C.lh,er=new Uint8Array(W*H);
    for(const side of[1,-1])for(const m of marginMarks(n,px,W,H,C,side)){if(!m.dbl&&crowded(C,raw,side))continue;if(self.__mdbg)self.__mdbg.push(["ERASE",side,m.y0,m.y1,Math.round(m.x)]);for(const p of m.pts){const y=(p/W)|0,x=p-y*W;
      for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++){const yy=y+dy,xx=x+dx;if(yy>=0&&yy<H&&xx>=0&&xx<W)er[yy*W+xx]=1}}}
    const yT=Math.max(0,Math.floor(C.top-1.5*lh)),yB=Math.min(H,Math.ceil(C.bot+1.5*lh)),xl=y=>C.Lf+C.bL*y-0.5*lh,xr=y=>C.R+C.bR*y+0.5*lh;
    const x0=Math.max(0,Math.floor(Math.min(xl(yT),xl(yB)))),x1=Math.min(W,Math.ceil(Math.max(xr(yT),xr(yB))));
    if(x1-x0<10||yB-yT<10){out.push(C);continue}
    const cv=grayCanvas(n,W,H,x0,yT,x1-x0,yB-yT,(X,Y)=>!er[Y*W+X]&&X>=xl(Y)&&X<=xr(Y));
    const fl=moveLines(await ocrRun(wk,cv,4),1,x0,yT);if(self.__mdbg)self.__fine=fl.map(l=>Math.round((l.y0+l.y1)/2)+" "+Math.round(l.x0)+"-"+Math.round(l.x1)+" "+l.ws.map(w=>w.t+"/"+Math.round(w.c)).join(" "));
    const C2=findCols(fl);
    out.push(...(C2.length?C2:[C]));
  }
  for(const C of out){
    C.marks=[];
    const mm=[1,-1].map(side=>{const m=marginMarks(n,px,W,H,C,side);return m.some(x=>!x.dbl)&&crowded(C,raw,side)?m.filter(x=>x.dbl):m}),dbl=mm.flat().some(m=>m.dbl);
    if(dbl){const f=mm.map(v=>v.filter(m=>m.dbl).reduce((a,m)=>a+m.f,0)),mx=Math.max(...f);f.forEach((v,i)=>{if(v<0.5*mx)mm[i]=[]})} // on annote dans une seule marge : un signal bien plus faible en face est un reflet
    // annotations en double trait sur la page : un trait seul est alors un pli ou un bord
    [1,-1].forEach((side,i)=>{const m=mm[i].filter(x=>x.dbl||!dbl);applyMargin(C,m,side);C.marks.push(...m.filter(x=>x.used))});
    if(!dbl){underMarks(n,W,H,C);hiMarks(px,n,W,C)} // une page annotée en doubles traits ne l'est qu'ainsi : pas de faux soulignement (doigt, tiret, ombre)
  }
  out.raw=raw;
  return out;
}
// pente médiane des lignes de la colonne principale (dy/dx)
// page bombée (près de la reliure) : on suit chaque ligne de texte d'une bande verticale à l'autre, puis on aplatit l'image
function dewarp(px,n,W,H,C){
  const lh=C.lh;if(!(lh>6))return null;
  const xa=Math.max(0,Math.round(Math.min(C.Lf+C.bL*C.top,C.Lf+C.bL*C.bot))),xb=Math.min(W-1,Math.round(Math.max(C.R+C.bR*C.top,C.R+C.bR*C.bot)+0.5*lh));
  const ya=Math.max(0,Math.round(C.top-1.5*lh)),yb=Math.min(H-1,Math.round(C.bot+1.5*lh));
  const S=Math.max(6,Math.min(16,Math.round((xb-xa)/(1.6*lh)))),sw=(xb-xa)/S;if(sw<8)return null;
  const sm=Math.max(1,Math.round(0.12*lh)),peaks=[],xs=[];
  for(let s=0;s<S;s++){
    const x0=Math.round(xa+s*sw),x1=Math.round(xa+(s+1)*sw);xs.push((x0+x1)/2);
    const pr=new Float32Array(yb-ya+1);
    for(let y=ya;y<=yb;y++){let v=0;for(let x=x0;x<x1;x++){const q=n[y*W+x];if(q<0.72)v+=0.72-q}pr[y-ya]=v}
    const sp=new Float32Array(pr.length);for(let i=0;i<pr.length;i++){let t=0,c=0;for(let k=-sm;k<=sm;k++){const j=i+k;if(j>=0&&j<pr.length){t+=pr[j];c++}}sp[i]=t/c}
    const mx=Math.max(...sp),pk=[];
    for(let i=1;i<sp.length-1;i++)if(sp[i]>=sp[i-1]&&sp[i]>sp[i+1]&&sp[i]>0.25*mx){const y=ya+i;if(pk.length&&y-pk[pk.length-1].y<0.55*lh){if(sp[i]>pk[pk.length-1].v)pk[pk.length-1]={y,v:sp[i]}}else pk.push({y,v:sp[i]})}
    peaks.push(pk.map(p=>p.y));
  }
  // bande de départ : la plus régulière (interlignes constants = partie plate de la page)
  const reg=peaks.map(pk=>{if(pk.length<4)return 1e9;const d=pk.slice(1).map((y,i)=>y-pk[i]),m=med(d);return d.reduce((a,x)=>a+Math.abs(x-m),0)/d.length/Math.max(m,1)});
  let s0=0;for(let s=1;s<S;s++)if(reg[s]<reg[s0])s0=s;
  if(reg[s0]>0.25)return null;
  const T=peaks[s0].map(y=>{const t=new Array(S).fill(null);t[s0]=y;t.found=[];t.found[s0]=1;return t});
  for(const dir of[1,-1])for(let s=s0+dir;s>=0&&s<S;s+=dir){
    const used=new Set();
    for(const t of T){const a=t[s-dir],b=t[s-2*dir];if(a==null)continue;const pred=a+(b!=null?a-b:0);
      let best=null,bd=0.4*lh;for(const y of peaks[s]){if(used.has(y))continue;const d=Math.abs(y-pred);if(d<bd){bd=d;best=y}}
      if(best!=null){t[s]=best;used.add(best);(t.found=t.found||[])[s]=1}else t[s]=pred}
  }
  // chaque ligne : points vraiment trouvés, lissés (médiane de 3), reliés par des segments ; au-delà, on prolonge à plat
  let curv=0,ok=0;
  for(const t of T){const idx=[];for(let s=0;s<S;s++)if(t.found[s])idx.push(s);if(idx.length<3)continue;ok++;
    const v=idx.map(s=>t[s]),sv=v.map((y,i)=>i&&i<v.length-1?[v[i-1],y,v[i+1]].sort((a,b)=>a-b)[1]:y);
    for(let s=0;s<S;s++){if(s<=idx[0]){t[s]=sv[0];continue}if(s>=idx[idx.length-1]){t[s]=sv[sv.length-1];continue}
      let k=0;while(idx[k+1]<s)k++;const f=(s-idx[k])/(idx[k+1]-idx[k]);t[s]=sv[k]*(1-f)+sv[k+1]*f}
    const a0=idx[0],a1=idx[idx.length-1];for(const s of idx){const lin=t[a0]+(t[a1]-t[a0])*(s-a0)/Math.max(1,a1-a0);curv=Math.max(curv,Math.abs(t[s]-lin))}}
  // vraie courbure (la pente seule est déjà corrigée par le redressement) : sinon on ne touche à rien
  // perspective : les lignes du haut et du bas n'ont pas la même pente (une rotation ne suffit pas)
  if(ok<3||curv<0.3*lh)return null;
  const ref=T.map(t=>t[s0]);
  const srcY=(s,y)=>{ // ligne de référence y → y source dans la bande s
    let j=0;while(j<T.length-2&&ref[j+1]<y)j++;
    const r0=ref[j],r1=ref[j+1],a=T[j][s],b=T[j+1][s];
    if(y<r0)return y+(a-r0);if(y>ref[T.length-1])return y+(T[T.length-1][s]-ref[T.length-1]);
    return a+(y-r0)*(b-a)/Math.max(1,r1-r0);
  };
  const out=new Uint8ClampedArray(W*H*4),col=new Float32Array(S);
  for(let y=0;y<H;y++){
    for(let s=0;s<S;s++)col[s]=srcY(s,y)-y;
    for(let x=0;x<W;x++){
      let d;if(x<=xs[0])d=col[0];else if(x>=xs[S-1])d=col[S-1];else{const f=(x-xs[0])/sw,i=Math.min(S-2,Math.floor(f)),t=f-i;d=col[i]*(1-t)+col[i+1]*t}
      const yy=y+d,y0=Math.floor(yy),t=yy-y0,o=(y*W+x)*4;
      if(y0<0||y0>=H-1){out[o]=out[o+1]=out[o+2]=128;out[o+3]=255;continue}
      const i0=(y0*W+x)*4,i1=i0+W*4;for(let c=0;c<3;c++)out[o+c]=px[i0+c]*(1-t)+px[i1+c]*t;out[o+3]=255;
    }
  }
  out.curv=curv/lh;return out;
}
// netteté des lignes : l'encre par rangée varie d'autant plus que les lignes sont droites
function rowSharp(n,W,C){
  const a=Math.max(0,Math.round(C.Lf+C.bL*(C.top+C.bot)/2)),b=Math.min(W-1,Math.round(C.R+C.bR*(C.top+C.bot)/2)),v=[];
  for(let y=Math.max(0,Math.round(C.top));y<Math.min(n.length/W|0,C.bot);y++){let s=0;for(let x=a;x<b;x+=2)if(n[y*W+x]<0.7)s++;v.push(s)}
  const m=v.reduce((x,y)=>x+y,0)/v.length;return v.reduce((x,y)=>x+(y-m)**2,0)/v.length/Math.max(1,m*m);
}
function edgeColor(px,W,H){const v=[];for(let x=0;x<W;x+=8){for(const y of[2,H-3]){const i=(y*W+x)*4;v.push(px[i]+px[i+1]+px[i+2])}}v.sort((a,b)=>a-b);const m=Math.round(v[v.length>>1]/3);return`rgb(${m},${m},${m})`}
async function rereadMarked(cv,cols,wk,say){
  const todo=[];for(const C of cols)for(const L of C.lines)if(L.ws.some(w=>w.m)&&L.ws.some(w=>w.c<82))todo.push([C,L]);
  if(!todo.length)return;say("Relecture des lignes marquées…");
  const mc=ws=>{const v=ws.filter(w=>/\p{L}/u.test(w.t));return v.length?v.reduce((a,w)=>a+w.c,0)/v.length:0};
  for(const[C,L]of todo.slice(0,24)){
    const lh=C.lh,x0=Math.max(0,Math.round(L.x0-0.4*lh)),x1=Math.min(cv.width,Math.round(L.x1+0.4*lh)),
      y0=Math.max(0,Math.round(Math.min(...L.ws.map(w=>w.y0))-0.3*lh)),y1=Math.min(cv.height,Math.round(Math.max(...L.ws.map(w=>w.y1))+0.3*lh));
    if(x1-x0<10||y1-y0<6)continue;
    let best=null;const z=Math.max(1,Math.min(2,96/lh));
    for(const k of[1,1.4]){if(best&&best.q>=90)break;
      const c=document.createElement("canvas");c.width=Math.round((x1-x0)*z*k);c.height=Math.round((y1-y0)*z);const g=c.getContext("2d");
      g.fillStyle="#fff";g.fillRect(0,0,c.width,c.height);g.filter="grayscale(1) contrast(1.3)";g.drawImage(cv,x0,y0,x1-x0,y1-y0,0,0,c.width,c.height);
      let ls;try{ls=await ocrRun(wk,c,7)}catch(e){continue}
      const ws=ls.flatMap(l=>l.ws).sort((a,b)=>a.x0-b.x0);if(ws.length!==L.ws.length)continue;
      const q=mc(ws);if(!best||q>best.q)best={q,ws};
    }
    if(best&&best.q>mc(L.ws)+4)L.ws.forEach((w,i)=>{const n=best.ws[i];if(n.c>=w.c-5&&n.t!==w.t){w.t0=w.t;w.t=n.t;w.c=n.c}else w.c=Math.max(w.c,Math.min(n.c,w.c+10))});
  }
}
// sens des lignes de texte : vrai si elles sont verticales (photo prise de côté). Vote de petits carrés : l'encre varie plus d'une ligne à l'autre que d'une lettre à l'autre
function sideways(px,W,H){
  const n=normImg(px,W,H),B=Math.round(Math.min(W,H)/7),v=[];
  for(let y=0;y+B<=H;y+=B>>1)for(let x=0;x+B<=W;x+=B>>1){
    const r=new Float32Array(B),c=new Float32Array(B);let t=0,k=0;
    for(let j=0;j<B;j++)for(let i=0;i<B;i++){const d=n[(y+j)*W+x+i]<0.7?1:0;r[j]+=d;c[i]+=d;t+=d}
    if(t<0.03*B*B||t>0.3*B*B)continue;
    const vr=a=>{const m=t/B;return a.reduce((s,q)=>s+(q-m)**2,0)},a=vr(r),b=vr(c);v.push(b/(a+b));
  }
  return v.length>=4&&med(v)>0.5;
}
function turn(cv,q){const c=document.createElement("canvas"),o=q%2;c.width=o?cv.height:cv.width;c.height=o?cv.width:cv.height;const g=c.getContext("2d",{willReadFrequently:true});g.translate(c.width/2,c.height/2);g.rotate(q*Math.PI/2);g.drawImage(cv,-cv.width/2,-cv.height/2);g.setTransform(1,0,0,1,0,0);return c}
async function readPhoto(file,say){
    const bmp=await new Promise((ok,ko)=>{const t=setTimeout(()=>ko(new Error("photo trop longue à ouvrir")),60000);createImageBitmap(file).then(v=>{clearTimeout(t);ok(v)},e=>{clearTimeout(t);ko(e)})});
    const sc=Math.min(1,2200/Math.max(bmp.width,bmp.height));let W=Math.round(bmp.width*sc),H=Math.round(bmp.height*sc);
    let cv=document.createElement("canvas");cv.width=W;cv.height=H;
    const cx=cv.getContext("2d",{willReadFrequently:true});cx.drawImage(bmp,0,0,W,H);if(bmp.close)bmp.close();
    const wk=await getOcr();
    // 1) repérage rapide sur une image réduite (sens, pente et courbure des lignes), pour ne faire qu'UNE lecture fine ensuite
    const q=Math.min(1,1100/Math.max(W,H));
    const small=c=>{const s=document.createElement("canvas");s.width=Math.round(c.width*q);s.height=Math.round(c.height*q);const g=s.getContext("2d",{willReadFrequently:true});g.drawImage(c,0,0,s.width,s.height);return[g.getImageData(0,0,s.width,s.height).data,s.width,s.height]};
    const geo=async c=>{
      const cs=await analyze(...small(c),wk,()=>{},null,true);const C=[...cs].sort((a,b)=>b.lines.length-a.lines.length)[0];if(!C||C.lines.length<4)return null;
      const w=C.lines.flatMap(l=>l.ws).filter(w=>/\p{L}{3}/u.test(w.t));
      return{...C,all:cs.all,raw:cs.raw,s:q,q:w.length?w.reduce((s,x)=>s+x.c,0)/w.length:0,lh:C.lh/q,Lf:C.Lf/q,R:C.R/q,top:C.top/q,bot:C.bot/q,x0:C.x0/q,x1:C.x1/q}};
    say("Repérage de la page…");
    if(sideways(...small(cv)))cv=turn(cv,1);
    let G=await geo(cv);
    if(!G||G.q<65){say("Photo à l'envers ? Je la retourne…");const c=turn(cv,2),g=await geo(c);if(g&&(!G||g.q>G.q+8)){cv=c;G=g}} // texte illisible : photo tête en bas
    W=cv.width;H=cv.height;let px=cv.getContext("2d",{willReadFrequently:true}).getImageData(0,0,W,H).data;
    // 2) photo penchée : l'image est redressée d'après la pente des lignes
    const sk=G?-G.b:0;if(self.__mdbg)self.__mdbg.push(["SKEW",sk.toFixed(4),G?G.lines.length:0]);
    if(Math.abs(sk)>0.012){
      say("Redressement de la photo…");
      const c2=document.createElement("canvas");c2.width=W;c2.height=H;const g=c2.getContext("2d",{willReadFrequently:true});
      g.fillStyle=edgeColor(px,W,H);g.fillRect(0,0,W,H);g.translate(W/2,H/2);g.rotate(-Math.atan(sk));g.drawImage(cv,-W/2,-H/2);g.setTransform(1,0,0,1,0,0);
      cv=c2;px=g.getImageData(0,0,W,H).data;G=await geo(cv)||G;
    }
    // 3) page bombée (près de la reliure) : l'image est aplatie si la courbure est nette
    if(G){const dw=dewarp(px,normImg(px,W,H),W,H,G);
      if(dw&&dw.curv>=0.5&&rowSharp(normImg(dw,W,H),W,G)>1.06*rowSharp(normImg(px,W,H),W,G)){say("Aplatissement de la page…");G=null;
        const c3=document.createElement("canvas");c3.width=W;c3.height=H;c3.getContext("2d",{willReadFrequently:true}).putImageData(new ImageData(dw,W,H),0,0);
        cv=c3;px=dw;if(self.__mdbg){self.__mdbg.push(["DEWARP",dw.curv.toFixed(2)]);self.__dw=c3.toDataURL("image/jpeg",0.8)}}}
    // 4) lecture fine, une seule fois
    const cols=await analyze(px,W,H,wk,say,G);
    cols.pg=pageNum(cols);cols.forEach(trimPage);
    if(!cols.pg&&cols.length)await readPageNum(px,W,H,cols,wk);
    // 5) lignes marquées encore incertaines : relues seules, agrandies, et étirées en largeur (mots écrasés près de la reliure)
    await rereadMarked(cv,cols,wk,say);
    let figs=[];try{figs=findFigs(normImg(px,W,H),W,H,cols)}catch(e){}
    return{cv,W,H,cols,figs};
}
// lectures en file, une à la fois ; la photo suivante est lue d'avance pendant la validation
const photoR=new Map();let readChain=Promise.resolve();
function photoRead(file){
  let r=photoR.get(file);
  if(!r){r=readChain.then(async()=>{await batchMark(file);try{return await readPhoto(file,ocrNote)}finally{batchMark(file,1)}}).then(R=>{R.page=pageNum(R.cols);return R});readChain=r.catch(()=>{});photoR.set(file,r)}
  return r;
}
const glue=(a,b)=>/\p{L}[-‐]$/u.test(a)&&/^\p{Ll}/u.test(b)?a.slice(0,-1)+b:a+" "+b;
// passages d'une photo, une fois réunies les annotations à cheval sur deux pages
function passOf(R){
  let ps=buildPassages(R.cols);
  if(R.skip)ps=ps.filter(p=>!p.top);
  const z=ps[ps.length-1];if(R.join&&z&&z.open){z.text=glue(z.text.trim(),R.join.text);z.ws=z.ws.concat(R.join.ws);z.pg=R.join.pg;z.suite=1}
  return ps;
}
// le dernier passage s'arrête en plein milieu d'une phrase en bas de page, et le trait reprend en haut de la photo suivante : un seul passage
async function joinNext(R,files,say){
  const last=ps=>ps[ps.length-1],a=last(buildPassages(R.cols).filter(p=>!(R.skip&&p.top)));
  if(!a||!a.open||!files.length)return;
  say("Annotation à cheval : lecture de la page suivante…");
  let N;try{N=await photoRead(files[0])}catch(e){return}
  if(N.skip)return;
  const p=+R.page||0,q=+N.page||0;if(p&&q&&q!==p+1)return; // pas la page d'après
  const f=buildPassages(N.cols)[0];if(!f||!f.top)return;
  if(p&&!q)N.page=String(p+1);else if(q&&!p&&q>1)R.page=String(q-1);
  N.skip=1;let text=f.text.trim(),ws=f.ws,end=N.page;
  if(f.open&&buildPassages(N.cols).length===1){ // page entière annotée : la suite peut encore continuer
    N.skip=0;await joinNext(N,files.slice(1),say);N.skip=1;
    if(N.join){text=glue(text,N.join.text);ws=ws.concat(N.join.ws);end=(N.join.pg||"").split("-").pop()||end}
  }
  R.join={text,ws,imgs:[passCrop(N,f),...(N.join?N.join.imgs:[])],pg:R.page&&end?R.page+"-"+end:R.page||""};
}
async function scanPhoto(file,tid){
  if(scanBusy)return;scanBusy=true;
  const say=m=>{const st=$("#st");if(st)st.textContent=m};ocrSay=say;
  try{
    say("Analyse de la photo…");
    const R=await photoRead(file);
    if(!R.cols.length)throw new Error("texte illisible. Reprends la photo plus nette, page à plat et bien éclairée.");
    if(+R.page<=photoPg&&photoQ.length+photoK===photoN&&photoN>1)R.page=R.join?R.page:"";
    await joinNext(R,photoQ,say);photoPg=Math.max(photoPg,+R.page||0);
    say("");photoR.delete(file);
    if(R.skip&&!passOf(R).length){scanBusy=false;afterReview(0,"");return} // tout était la suite de la page précédente
    openReview(R,tid);ocrSay=null;
    if(photoQ.length)photoRead(photoQ[0]).catch(()=>{});
  }catch(e){
    photoR.delete(file);
    if(photoQ.length){say("Photo "+photoK+" sur "+photoN+" illisible — suivante…");setTimeout(nextPhoto,1500)}
    else say("Échec : "+e.message);
  }
  finally{scanBusy=false}
}
// écran de validation : photo avec lignes repérées (toucher pour ajouter/retirer) + passages modifiables
const srcOpts=sel=>`<option value="">Aucune</option>${db.sources.map(s=>`<option value="${s.id}"${s.id===sel?" selected":""}>${esc(s.title)}</option>`).join("")}<option value="__new">Nouvelle source…</option>`;
function openReview(R,tid){
  let ps=passOf(R);const figs=R.figs||[];
  const lh=Math.max(...R.cols.map(C=>C.lh)),all=R.cols.flatMap(C=>C.lines);
  const vx0=Math.max(0,Math.min(...all.map(l=>l.x0))-2.2*lh),vx1=Math.min(R.W,Math.max(...all.map(l=>l.x1))+2.2*lh);
  const vy0=Math.max(0,Math.min(...all.map(l=>l.y0))-lh),vy1=Math.min(R.H,Math.max(...all.map(l=>l.y1))+lh);
  const vw=vx1-vx0,vh=vy1-vy0,k=Math.min(1,1000/vw);
  const lastT=lsGet("memoLastType")||"arg",lastS=photoBook||lsGet("memoLastSrcId")||"";
  const old=document.getElementById("rv");if(old)old.remove();
  const d=document.createElement("div");d.id="rv";
  d.innerHTML=`<div class="in"><header class="tbar"><button class="back" data-r="close">${ic("x",21)}<span>Annuler</span></button></header>
<h1 class="ser" id="rvH"></h1><p class="sub">Touche une ligne ou un dessin de la photo pour l’ajouter ou le retirer. Corrige le texte si besoin.</p>
<canvas id="rvC"></canvas>
<div id="rvP"></div>
<div class="hd"><h2>Classement</h2></div>
<div class="g2" style="grid-template-columns:2.2fr 1fr"><div><label class="lbl" for="rvS" style="margin-top:0">Source</label><select id="rvS">${srcOpts(lastS)}</select></div>
<div><label class="lbl" for="rvPg" style="margin-top:0">Page</label><input id="rvPg" placeholder="n°" inputmode="numeric" value="${esc(R.page)}"></div></div>
<input id="rvSN" placeholder="Titre de la nouvelle source" aria-label="Titre de la nouvelle source" style="margin-top:10px" hidden>
<button class="btn s" data-r="book" style="margin-top:10px">${ic("bookp",19)}Scanner ou chercher un livre</button>
<label class="lbl" for="rvT">Type</label><select id="rvT">${TYPES.map(x=>`<option value="${x[0]}"${x[0]===lastT?" selected":""}>${x[1]}</option>`).join("")}</select>
<label class="lbl" for="rvD">Classer dans</label><select id="rvD"><option value="__auto"${tid==="auto"?" selected":""}>Automatique</option>${allSubs().map(x=>`<option value="${x.sub.id}"${x.sub.id===tid?" selected":""}>${esc(x.theme.name)} › ${esc(x.sub.name)}</option>`).join("")}</select>
<div class="stick"><p class="hint" id="rvDH" style="margin:0 0 8px"></p><button class="btn pri" data-r="ok" id="rvOk">Créer</button></div></div>`;
  document.body.append(d);document.body.style.overflow="hidden";
  const c=d.querySelector("#rvC");c.width=Math.round(vw*k);c.height=Math.round(vh*k);const g=c.getContext("2d");
  const draw=()=>{
    g.drawImage(R.cv,vx0,vy0,vw,vh,0,0,c.width,c.height);
    const inP=new Set();ps.forEach(p=>p.lines.forEach(l=>inP.add(l)));
    for(const C of R.cols){
      for(const L of C.lines){const on=L.ws.some(w=>w.m);if(!on&&!inP.has(L))continue;
        const P=(x,d)=>[(x-vx0)*k,(baseY(L,x)+d*C.lh-vy0)*k],q=[P(L.x0,-0.72),P(L.x1,-0.72),P(L.x1,0.22),P(L.x0,0.22)];
        g.fillStyle=on?"rgba(247,217,76,.55)":"rgba(247,217,76,.25)";
        g.beginPath();g.moveTo(...q[0]);q.slice(1).forEach(p=>g.lineTo(...p));g.closePath();g.fill()}
      g.strokeStyle="rgba(31,58,95,.9)";g.lineWidth=3;
      for(const m of C.marks)g.strokeRect((m.x-vx0)*k-6,(m.y0-vy0)*k,12,(m.y1-m.y0)*k);
    }
    for(const f of figs){ // dessins : cadre en pointillé, surligné quand il est gardé
      const q=[(f.x0-vx0)*k,(f.y0-vy0)*k,(f.x1-f.x0)*k,(f.y1-f.y0)*k];
      if(f.m){g.fillStyle="rgba(247,217,76,.3)";g.fillRect(...q)}
      g.save();g.setLineDash(f.m?[]:[10,8]);g.strokeStyle="rgba(31,58,95,.9)";g.lineWidth=3;g.strokeRect(...q);g.restore();
    }
  };
  const planNow=()=>{
    const texts=[...d.querySelectorAll("#rvP input[data-i]:checked")].map(i=>d.querySelector(`textarea[data-i="${i.dataset.i}"]`).value).concat([...d.querySelectorAll("#rvP input[data-f]:checked")].map(i=>d.querySelector(`textarea[data-f="${i.dataset.f}"]`).value)),sv=d.querySelector("#rvS").value;
    return planPlace({text:texts.join(" "),src:sv==="__new"?"":sv});
  };
  const hint=()=>{d.querySelector("#rvDH").textContent=d.querySelector("#rvD").value==="__auto"?"Rangé dans "+planNow().label:""};
  const count=()=>{hint();const nb=d.querySelectorAll("#rvP input:checked").length,b=d.querySelector("#rvOk");b.textContent=nb?"Créer "+nb+" fiche"+(nb>1?"s":""):"Créer";b.disabled=!nb;d.querySelectorAll("#rvP .pas").forEach(x=>x.classList.toggle("off",!x.querySelector("input").checked));d.querySelector("#rvH").textContent=(photoN>1?"Photo "+photoK+" sur "+photoN+" : ":"")+(()=>{const nf=figs.filter(f=>f.m).length,a=ps.length?ps.length+" passage"+(ps.length>1?"s":""):"",b=nf?nf+" dessin"+(nf>1?"s":""):"";return a||b?[a,b].filter(Boolean).join(" et ")+" repéré"+(ps.length+nf>1?"s":""):"aucun passage repéré"})()};
  const list=()=>{
    const dbt=ps.map(pasDoubt),all=ps.length&&dbt.every(x=>x.length);
    d.querySelector("#rvP").innerHTML=(all?'<div class="note">'+ic("warn",20)+'<div class="sp"><b>Lecture pas assez sûre.</b> Reprends la photo, page à plat et bien éclairée. Sinon, corrige le texte puis coche-le.</div></div>':"")+(ps.length?ps.map((p,i)=>`<div class="pas"><label class="chk"><input type="checkbox" data-i="${i}"${dbt[i].length?"":" checked"}><b>Passage ${i+1}${p.pg?`, p. ${esc(p.pg)}`:""}</b></label>${p.suite?'<p class="mu">À cheval sur deux pages : la suite, lue sur la page suivante, est réunie ici.</p>':""}${dbt[i].length?`<p class="mu warn">Lecture douteuse (${dbt[i].join(", ")}). Corrige le texte, puis coche-le.</p>`:""}<textarea data-i="${i}" rows="${Math.min(14,Math.max(3,Math.ceil(p.text.length/36)))}" aria-label="Texte du passage ${i+1}">${esc(p.text)}</textarea></div>`).join(""):"")
      +figs.map((f,j)=>f.m?`<div class="pas fg"><label class="chk"><input type="checkbox" data-f="${j}" checked><b>Dessin${R.page?`, p. ${esc(R.page)}`:""}</b></label><p class="mu">${f.auto?"Repéré par ton trait de crayon.":"Choisi sur la photo."} Il sera gardé en image, comme un schéma.</p><img class="fgi" src="${f.u||(f.u=figCrop(R,f,900))}" alt="Dessin repéré sur la page"><textarea data-f="${j}" rows="2" placeholder="Titre du dessin" aria-label="Titre du dessin">${esc(f.t??f.cap)}</textarea></div>`:"").join("")
      +(ps.length||figs.some(f=>f.m)?"":`<p class="mu" style="padding:14px 0">Aucune marque repérée. Touche sur la photo les lignes${figs.length?" ou le dessin (cadre en pointillé)":""} à garder.</p>`);
    count();
  };
  draw();list();
  c.onclick=e=>{
    const r=c.getBoundingClientRect(),x=vx0+(e.clientX-r.left)*vw/r.width,y=vy0+(e.clientY-r.top)*vh/r.height;
    let best=null,bd=1e9;
    for(const C of R.cols)for(const L of C.lines){if(x<L.x0-0.3*C.lh||x>L.x1+0.3*C.lh)continue;const dd=Math.abs(y-(baseY(L,x)-0.25*C.lh));if(dd<0.6*C.lh&&dd<bd){bd=dd;best=L}}
    if(!best){const f=figs.find(f=>x>=f.x0&&x<=f.x1&&y>=f.y0&&y<=f.y1);if(!f)return;f.m=f.m?0:1;f.auto=0;draw();list();return}
    const on=best.ws.some(w=>w.m);best.ws.forEach(w=>{w.m=on?0:1;w.mp=0;w.g=on?null:"tap"});
    ps=passOf(R);draw();list();
  };
  d.onchange=e=>{
    if(e.target.type==="checkbox")count();
    if(e.target.dataset.f!==undefined&&e.target.tagName==="TEXTAREA")figs[+e.target.dataset.f].t=e.target.value;
    if(e.target.id==="rvS"){const n=d.querySelector("#rvSN");n.hidden=e.target.value!=="__new";if(!n.hidden)n.focus();hint()}
    if(e.target.id==="rvD")hint();
  };
  d.onclick=async e=>{
    const b=e.target.closest("[data-r]");if(!b)return;
    if(b.dataset.r==="close"){if(ps.length&&!await ask({title:"Abandonner cette photo ?",text:"Les passages repérés ne seront pas enregistrés.",ok:"Abandonner",danger:1}))return;d.remove();document.body.style.overflow="";if(photoQ.length)toast("Import arrêté : "+photoQ.length+" photo"+(photoQ.length>1?"s":"")+" non traitée"+(photoQ.length>1?"s":"")+".");photoQ=[];photoN=0;photoR.clear();if(photoBook){const b=photoBook;photoBook="";go("#/l/"+b)}return}
    if(b.dataset.r==="book"){pickBook(id=>{d.querySelector("#rvS").innerHTML=srcOpts(id);d.querySelector("#rvSN").hidden=true;hint()});return}
    const t=d.querySelector("#rvT").value,pg=d.querySelector("#rvPg").value.trim();
    let sid=d.querySelector("#rvS").value;
    if(sid==="__new"){const nt=d.querySelector("#rvSN").value.trim();sid=nt?newSource({title:nt,kind:"Livre"}):""}
    const fg=[...d.querySelectorAll("#rvP input[data-f]:checked")].map(i=>({f:figs[+i.dataset.f],t:d.querySelector(`textarea[data-f="${i.dataset.f}"]`).value.trim()}));
    const got=[...d.querySelectorAll("#rvP input[data-i]:checked")].map(i=>({t:d.querySelector(`textarea[data-i="${i.dataset.i}"]`).value.trim(),pg:(ps[+i.dataset.i]||{}).pg||pg})).filter(x=>x.t),texts=got.map(x=>x.t);
    let dest=d.querySelector("#rvD").value,label="";
    if(dest==="__auto"){const pl=planPlace({text:texts.concat(fg.map(x=>x.t)).join(" "),src:sid});dest=commitPlace(pl);label=pl.label.replace(" (nouveau)","")}
    const f=findSub(dest);if(!f)return;
    for(const x of fg){try{const id=await keepImg(figCrop(R,x.f,1400));f.sub.items.unshift(newItem({type:"sch",text:x.t||"Dessin sans titre",src:sid,page:pg,imgs:[id]}))}catch(e){toast("Dessin non enregistré : image illisible.")}}
    if(fg.length)flushImages();
    if(!label)label=f.theme.name+" › "+f.sub.name;
    const T0=Date.now();got.map((x,i)=>[x,i]).reverse().forEach(([x,i])=>f.sub.items.unshift(newItem({type:t,text:x.t,src:sid,page:x.pg,t:new Date(T0+i).toISOString()})));
    lsSet("memoLastType",t);lsSet("memoLastSrcId",sid);
    save();d.remove();document.body.style.overflow="";go("#/t/"+dest);
    afterReview(texts.length+fg.length,label);
  };
}

// après la création des fiches : proposer la page suivante (annoter un livre page après page)
function afterReview(n,label){
  closeSheet();photoTot+=n;
  if(photoQ.length){if(n)toast(photoTot+" fiche"+(photoTot>1?"s":"")+" créée"+(photoTot>1?"s":"")+" — photo suivante…",2500);nextPhoto();return}
  if(photoN>1){n=photoTot;photoN=0}
  if(photoBook){const b=photoBook;photoBook="";go("#/l/"+b);toast(n+" annotation"+(n>1?"s":"")+" ajoutée"+(n>1?"s":"")+" à la fiche de lecture.",3500);return}
  const d=document.createElement("div");d.className="ov";d.id="sh";
  d.innerHTML=`<div class="sheet" role="dialog" aria-label="Fiches créées"><div class="h"></div><h2 class="ct">${n} fiche${n>1?"s":""} créée${n>1?"s":""}</h2><p class="mu" style="font-size:15px">Rangée${n>1?"s":""} dans ${esc(label)}</p>
<div class="acts"><button class="btn" data-o="done">Terminer</button><button class="btn pri" data-o="next">${ic("cam",20)}Page suivante</button></div></div>`;
  d.onclick=e=>{
    if(e.target===d){closeSheet();return}
    const b=e.target.closest("[data-o]");if(!b)return;
    closeSheet();if(b.dataset.o==="next")pickPhoto("auto");
  };
  document.body.append(d);
}

/* ===== Import groupé : toutes les photos sont lues à la suite, en arrière-plan, puis validées sur un seul écran =====
   Photos et avancement sont gardés sur le téléphone (base « memo-lot ») : si Android ferme l'appli, l'import reprend où il en était. */
let B=null,_ldb=null,wakeL=null;
const ldb=()=>_ldb||(_ldb=new Promise((ok,ko)=>{const r=indexedDB.open("memo-lot",1);r.onupgradeneeded=()=>r.result.createObjectStore("x",{keyPath:"id"});r.onsuccess=()=>ok(r.result);r.onerror=()=>ko(r.error)}));
const ldo=async(mode,fn)=>{const d=await ldb();return new Promise((ok,ko)=>{const t=d.transaction("x",mode),q=fn(t.objectStore("x"));t.oncomplete=()=>ok(q&&q.result);t.onerror=t.onabort=()=>ko(t.error)})};
const pl=(n,w)=>n+" "+w+(n>1?"s":"");
async function batchSave(){if(!B)return;const{files,run,step,halt,again,...st}=B;try{await ldo("readwrite",s=>s.put({id:"st",...st}))}catch(e){}}
// L'appli peut se fermer d'un coup en pleine lecture (mémoire du téléphone) : la photo en cours est notée avant, effacée après.
// Fermée deux fois sur la même photo : elle est mise de côté au lieu de bloquer tout l'import.
async function batchMark(file,done){
  const L=B,j=L&&L.run?L.files.indexOf(file):-1;if(j<0)return;
  if(done){if(L.rd===j){L.rd=-1;L.rdN=0}return}
  L.rdN=L.rd===j?(L.rdN||0)+1:1;L.rd=j;
  if(L.rdN>2)throw Object.assign(new Error("lecture interrompue deux fois"),{twice:1});
  await batchSave();
}
// étape en cours, affichée dans le bandeau : on voit que la lecture avance
function batchStep(m){if(!B||!B.run)return;B.step=String(m||"").replace(/ \(1re fois[^)]*\)/,"");const e=document.getElementById("lotS");if(e)e.textContent=B.step||"Préparation…"}
async function batchClear(){const L=B;B=null;photoR.clear();wake(false);batchBar();if(L&&L.run)ocrAbort();
  try{if(L&&L.book&&location.hash==="#/l/"+L.book&&!document.getElementById("rv"))redraw()}catch(e){}
  try{await ldo("readwrite",s=>s.clear())}catch(e){}}
function wake(on){ // écran allumé pendant la lecture (Android met la page en pause quand il s'éteint)
  if(!on){if(wakeL){wakeL.release().catch(()=>{});wakeL=null}return}
  if(!wakeL&&navigator.wakeLock)navigator.wakeLock.request("screen").then(l=>{wakeL=l;l.addEventListener("release",()=>{if(wakeL===l)wakeL=null})}).catch(()=>{});
}
document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible"&&B&&B.run)wake(true)});
async function batchStart(fs,tid){
  const book=photoBook;photoBook="";
  if(B&&B.book!==book){toast("Un autre import est en attente : termine-le d'abord.",4500);if(!B.run)openBatch();return}
  if(!B)B={book,bk:book?{...db.sources.find(s=>s.id===book)}:null,tid,files:[],n:0,k:0,pg:0,cards:[],miss:[],skips:{},ms:0};
  const from=B.n;B.files.push(...fs);B.n=B.files.length;batchSave();batchRun();
  try{if(book&&location.hash==="#/l/"+book)redraw()}catch(e){}
  // copie des photos sur le téléphone, une par une
  const L=B;for(let i=from;i<L.n&&B===L;i++)try{await ldo("readwrite",s=>s.put({id:"f"+i,f:new Blob([L.files[i]],{type:L.files[i].type||"image/jpeg"})}))}catch(e){break}
}
// extrait de la photo en face du passage, pour vérifier d'un coup d'œil
function passCrop(R,p){
  try{
    const L=[...p.lines],C=R.cols.find(c=>c.lines.includes(L[0]))||R.cols[0],lh=C.lh,x0=Math.max(0,Math.min(...L.map(l=>l.x0))-1.8*lh),x1=Math.min(R.cv.width,Math.max(...L.map(l=>l.x1))+1.8*lh),y0=Math.max(0,Math.min(...L.map(l=>l.y0))-0.5*lh),y1=Math.min(R.cv.height,Math.max(...L.map(l=>l.y1))+0.5*lh);
    return shrink(R.cv,x0,y0,x1-x0,y1-y0,900);
  }catch(e){return""}
}
function shrink(cv,x,y,w,h,max){const k=Math.min(1,max/w),c=document.createElement("canvas");c.width=Math.max(1,Math.round(w*k));c.height=Math.max(1,Math.round(h*k));c.getContext("2d").drawImage(cv,x,y,w,h,0,0,c.width,c.height);return c.toDataURL("image/jpeg",.6)}
async function batchRun(){
  const L=B;if(!L||L.run)return;L.run=1;L.halt="";L.step="";wake(true);batchBar();
  while(B===L&&L.k<L.n){
    const i=L.k,f=L.files[i],t0=Date.now();
    try{
      const R=await photoRead(f);if(B!==L)return;
      if(i in L.skips){R.skip=1;if(L.skips[i])R.page=L.skips[i]}
      else if(+R.page&&+R.page<=L.pg)R.page="";
      if(!R.cols.length)throw new Error("texte illisible");
      await joinNext(R,L.files.slice(i+1),batchStep);if(B!==L)return;
      for(let j=i+1;j<L.n;j++){const q=photoR.get(L.files[j]);if(!q)break;const N=await q.catch(()=>null);if(!N||!N.skip)break;L.skips[j]=N.page||""}
      L.pg=Math.max(L.pg,+R.page||0);
      const ps=passOf(R);
      for(const p of ps){const d=pasDoubt(p);L.cards.push({i,t:p.text,pg:p.pg||R.page||"",d:d.join(", "),on:d.length?0:1,j:p.suite?1:0,imgs:[passCrop(R,p),...(p.suite?R.join.imgs:[])].filter(Boolean)})}
      const fgs=(R.figs||[]).filter(f=>f.m);
      for(const f of fgs)L.cards.push({i,k:"sch",t:f.cap||"",pg:R.page||"",d:"",on:1,j:0,imgs:[figCrop(R,f,1400)].filter(Boolean)});
      if(!ps.length&&!fgs.length&&!R.skip)L.miss.push({i,why:"aucune annotation repérée",img:shrink(R.cv,0,0,R.cv.width,R.cv.height,300)});
    }catch(e){if(B!==L)return;
      e=e||{};photoR.delete(f);
      if(e.load){ // lecteur de texte absent : rien n'est perdu, l'import attend
        const m=String(e.message||"lecteur de texte indisponible");L.run=0;L.rd=-1;L.rdN=0;L.step="";L.halt=m.charAt(0).toUpperCase()+m.slice(1)+". Touche « Reprendre » une fois la connexion revenue.";wake(false);batchBar();batchSave();return}
      if(e.mute&&!L.again){L.again=1;batchStep("Le lecteur de texte ne répondait plus : je le relance…");continue} // une seconde chance, avec un moteur neuf
      L.miss.push({i,why:e.twice?"lecture interrompue deux fois : ouvre cette photo seule":e.mute?"le lecteur de texte s’est arrêté deux fois sur cette photo":"photo illisible",img:""})}
    L.again=0;photoR.delete(f);L.k++;L.ms+=Date.now()-t0;L.step="";lsSet("memoPhotoMs",String(Math.round(L.ms/L.k)));batchBar();await batchSave();
  }
  if(B!==L)return;
  L.run=0;wake(false);batchBar();
  if(!document.getElementById("rv")&&!document.getElementById("sh")&&!document.getElementById("bk")&&location.hash===(L.book?"#/l/"+L.book:"#/")){try{if(L.book)redraw()}catch(e){}openBatch()}
}
// bandeau au-dessus des onglets
function batchBar(){
  let d=document.getElementById("lot");document.body.classList.toggle("haslot",!!B);
  if(!B){if(d)d.remove();return}
  if(!d){d=document.createElement("div");d.id="lot";d.className="noprint";d.setAttribute("role","status");document.body.append(d);
    d.onclick=e=>{const b=e.target.closest("[data-l]");if(!b)return;
      if(b.dataset.l==="open")openBatch();
      else if(b.dataset.l==="go")batchRun();
      else ask({title:"Arrêter l’import ?",text:"Les photos déjà lues seront oubliées.",ok:"Arrêter",danger:1}).then(y=>{if(y)batchClear()})}}
  const L=B,mode=L.halt?"halt":L.k<L.n?"run":"done";
  if(mode==="run"){
    if(d.dataset.m!=="run"){d.dataset.m="run";d.dataset.k="";d.innerHTML=`<div class="lt"><b></b><small id="lotS"></small><i><u></u></i><small id="lotC" hidden></small></div><button class="btn" data-l="stop">Arrêter</button>`}
    const n=L.cards.length,ms=L.k?L.ms/L.k*(L.n-L.k):0,left=ms<50000?"encore moins d’une minute":"encore "+Math.round(ms/60000)+" min environ",c=d.querySelector("#lotC");
    d.querySelector("b").textContent=`Photo ${Math.min(L.n,L.k+1)} sur ${L.n}`;
    d.querySelector("#lotS").textContent=L.step||"Préparation…";
    c.hidden=!L.k;c.textContent=L.k?(n?pl(n,"annotation")+" trouvée"+(n>1?"s":""):"Pas encore d’annotation")+", "+left:"";
    // la barre avance d'elle-même pendant la lecture d'une photo (durée estimée d'après les précédentes), même quand le téléphone calcule
    if(d.dataset.k!==L.k+"/"+L.n){d.dataset.k=L.k+"/"+L.n;
      const u=d.querySelector("u"),a=L.k/L.n,still=matchMedia("(prefers-reduced-motion:reduce)").matches,T=Math.min(600,Math.max(8,Math.round(1.5*(L.k?L.ms/L.k:+lsGet("memoPhotoMs")||40000)/1000)));
      u.style.transition="none";u.style.transform=`scaleX(${a})`;
      if(!still){u.getBoundingClientRect();u.style.transition=`transform ${T}s cubic-bezier(.15,.55,.35,1)`;u.style.transform=`scaleX(${(L.k+.92)/L.n})`}}
    return;
  }
  d.dataset.m=mode;
  d.innerHTML=mode==="halt"?`<div class="lt"><b>Import en pause</b><small>${esc(L.halt)}</small></div><div class="col"><button class="btn pri" data-l="go">Reprendre</button><button class="btn gh" data-l="stop">Arrêter</button></div>`
    :`<div class="lt"><b>${L.cards.length||!L.miss.length?pl(L.cards.length,"annotation")+" à valider":pl(L.miss.length,"photo")+" à vérifier"}</b><small>${pl(L.n,"photo")} lue${L.n>1?"s":""}${L.miss.length?", "+L.miss.length+" sans annotation":""}</small></div><button class="btn pri" data-l="open">Vérifier</button>`;
}
// écran unique de validation
function openBatch(){
  const L=B;if(!L)return;const old=document.getElementById("rv");if(old)old.remove();
  if(L.book&&!db.sources.some(s=>s.id===L.book)){if(L.bk&&L.bk.title){db.sources.push(L.bk);save()}else L.book=""} // livre disparu entre-temps : remis, ou à choisir
  const lastT=lsGet("memoLastType")||"arg",bad=L.cards.filter(c=>c.d).length,d=document.createElement("div");d.id="rv";d.className="lotv";
  d.innerHTML=`<div class="in"><header class="tbar"><button class="back" data-r="close">${ic("back",22)}<span>Plus tard</span></button></header>
<h1 class="ser">${pl(L.cards.length,"annotation")} dans ${pl(L.n,"photo")}</h1><p class="sub">${L.cards.some(c=>c.j)?"Celles à cheval sur deux pages sont réunies. ":""}Corrige si besoin, puis crée tout d’un coup.</p>
${bad?`<div class="note">${ic("warn",20)}<div class="sp"><b>${bad} à vérifier.</b> Un mot est douteux : ${bad>1?"elles sont décochées":"elle est décochée"}.</div></div>`:""}
${L.book?"":`<button class="btn pri fw" data-r="book" style="margin-top:18px">${ic("bookp",20)}Choisir le livre de ces pages</button>`}
<div id="btP" style="margin-top:8px">${L.cards.map((c,i)=>`<div class="pas" data-i="${i}"><div class="row"><label class="chk" style="flex:1"><input type="checkbox"${c.on?" checked":""}><b>${c.k==="sch"?"Dessin":"Annotation "+(i+1)}</b></label><label class="chk" style="flex:none;gap:8px">p. <input class="bpg" value="${esc(c.pg)}" placeholder="n°" aria-label="Page" inputmode="numeric"></label></div>
${c.d?`<p class="mu warn">À vérifier (${esc(c.d)}). Corrige, puis coche.</p>`:""}${c.j?'<p class="mu">À cheval sur deux pages.</p>':""}
${c.k==="sch"?`<p class="mu">Repéré par ton trait de crayon. Il sera gardé en image, comme un schéma.</p>${c.imgs.map(u=>`<img class="fgi" src="${u}" alt="Dessin repéré sur la page">`).join("")}`:""}
<textarea rows="${Math.min(16,Math.max(2,Math.ceil(c.t.length/36)))}" aria-label="${c.k==="sch"?"Titre du dessin":"Texte de l’annotation "+(i+1)}"${c.k==="sch"?' placeholder="Titre du dessin"':""}>${esc(c.t)}</textarea>
${c.imgs.length&&c.k!=="sch"?`<details${c.d?" open":""}><summary>Voir la photo</summary>${c.imgs.map(u=>`<img src="${u}" alt="Extrait de la page" loading="lazy">`).join("")}</details>`:""}</div>`).join("")}</div>
${L.miss.length?`<div class="hd"><h2>Photos sans annotation</h2></div><div class="list">${L.miss.map((m,i)=>`<div class="li">${m.img?`<img src="${m.img}" alt="" style="width:46px;border-radius:4px">`:""}<span class="sp"><b>Photo ${m.i+1}</b><small>${esc(m.why)}</small></span><button class="btn s" data-r="miss" data-i="${i}">Ouvrir</button></div>`).join("")}</div>`:""}
<div class="hd"><h2>Classement</h2></div>
<label class="lbl" for="btS" style="margin-top:0">Source</label><select id="btS">${srcOpts(L.book||lsGet("memoLastSrcId")||"").replace(/<option value="__new">.*?<\/option>/,"")}</select>
<div class="g2"><div><label class="lbl" for="btT">Type</label><select id="btT">${TYPES.map(x=>`<option value="${x[0]}"${x[0]===lastT?" selected":""}>${x[1]}</option>`).join("")}</select></div><div><label class="lbl" for="btD">Classer dans</label><select id="btD"><option value="__auto">Automatique</option>${allSubs().map(x=>`<option value="${x.sub.id}"${x.sub.id===L.tid?" selected":""}>${esc(x.theme.name)} › ${esc(x.sub.name)}</option>`).join("")}</select></div></div>
<button class="btn gh dg" data-r="drop" style="margin:14px 0 0 -10px">Effacer ce qui reste</button>
<div class="stick"><button class="btn pri" data-r="ok" id="btOk">Créer</button></div></div>`;
  document.body.append(d);document.body.style.overflow="hidden";
  const keep=()=>{d.querySelectorAll("#btP .pas").forEach(e=>{const c=L.cards[+e.dataset.i];c.t=e.querySelector("textarea").value;c.on=e.querySelector("input[type=checkbox]").checked?1:0;c.pg=e.querySelector(".bpg").value.trim()});batchSave()};
  const shut=()=>{d.remove();document.body.style.overflow=""};
  const count=()=>{const n=d.querySelectorAll("#btP input[type=checkbox]:checked").length,b=d.querySelector("#btOk");b.textContent=n?"Créer "+pl(n,"fiche"):"Créer";b.disabled=!n;d.querySelectorAll("#btP .pas").forEach(x=>x.classList.toggle("off",!x.querySelector("input[type=checkbox]").checked))};
  count();d.onchange=e=>{if(e.target.type==="checkbox")count();if(e.target.closest("#btP"))keep()};
  d.onclick=async e=>{
    const b=e.target.closest("[data-r]");if(!b)return;const r=b.dataset.r;
    if(r==="close"){keep();shut();return}
    if(r==="book"){pickBook(id=>{L.book=id;L.bk={...db.sources.find(s=>s.id===id)};d.querySelector("#btS").innerHTML=srcOpts(id).replace(/<option value="__new">.*?<\/option>/,"");b.textContent="Livre choisi : "+(L.bk.title||"");b.classList.remove("pri");batchSave()});return}
    if(r==="drop"){if(await ask({title:"Effacer cet import ?",text:"Les fiches déjà créées restent.",ok:"Effacer",danger:1})){shut();batchClear()}return}
    if(r==="miss"){keep();const m=L.miss.splice(+b.dataset.i,1)[0];batchSave();shut();photoBook=L.book;photoN=0;photoQ=[];scanPhoto(L.files[m.i],L.tid);return}
    keep();const on=L.cards.filter(c=>c.on&&(c.t.trim()||c.k==="sch"&&c.imgs.length));if(!on.length)return;
    // sans numéro de page : gardée à sa place, juste après la dernière page connue (ou avant la suivante)
    const num=c=>{const m=String(c.pg||"").match(/\d+/g);return m?+m[m.length-1]:0};
    L.cards.forEach((c,i)=>{if(num(c)){delete c.near;return}const a=L.cards.slice(0,i).reverse().find(num),z=L.cards.slice(i+1).find(num);c.near=a?num(a)+.6+i/1000:z?+String(z.pg).match(/\d+/)[0]-.4+i/1000:undefined});
    const t=d.querySelector("#btT").value,sid=d.querySelector("#btS").value,to=d.querySelector("#btD").value,all=on.map(c=>c.t).join(" ");let dest="";
    const T0=Date.now(); // dates croissantes dans l'ordre du livre : deux annotations d'une même page restent dans l'ordre
    for(const c of[...on].reverse()){dest=to==="__auto"?commitPlace(planPlace({text:c.t,all,src:sid})):to;const f=findSub(dest);let im=null;
      if(c.k==="sch"){try{im=[await keepImg(c.imgs[0])]}catch(e){toast("Dessin non enregistré : image illisible.");continue}}
      if(f)f.sub.items.unshift(newItem({type:im?"sch":t,text:c.t.trim()||"Dessin sans titre",...(im?{imgs:im}:{}),src:sid,page:c.pg,t:new Date(T0+on.indexOf(c)).toISOString(),...(c.near?{near:c.near}:{})}))}
    lsSet("memoLastType",t);lsSet("memoLastSrcId",sid);save();shut();const bk=L.book||sid;if(on.some(c=>c.k==="sch"))flushImages();
    // rien ne se perd : ce qui n'est pas coché et les photos sans annotation restent en attente
    L.cards=L.cards.filter(c=>!on.includes(c));const left=L.cards.length+L.miss.length;
    if(left){batchBar();batchSave()}else await batchClear();
    if(bk){if(location.hash==="#/l/"+bk)route();else go("#/l/"+bk)}else go("#/t/"+dest);
    toast(pl(on.length,"annotation")+" ajoutée"+(on.length>1?"s":"")+(bk?" à la fiche de lecture.":".")+(left?" Il en reste "+left+" à vérifier.":""),4500);
  };
}
// reprise d'un import interrompu
(async()=>{try{
  const st=await ldo("readonly",s=>s.get("st")),fs=await ldo("readonly",s=>s.getAll());if(B||!fs.length)return;
  const f=fs.filter(x=>/^f\d+$/.test(x.id)).sort((a,b)=>a.id.slice(1)-b.id.slice(1)).map(x=>x.f);
  if(!st){if(f.length)await ldo("readwrite",s=>s.clear());return}
  if(f.length<=st.k&&!st.cards.length){await ldo("readwrite",s=>s.clear());return}
  const{id,...r}=st;B={...r,files:f,n:Math.max(st.k,f.length)};if(B.k<B.n){toast("Import repris à la photo "+(B.k+1)+" sur "+B.n+".",4000);batchRun()}else batchBar();
}catch(e){}})();
