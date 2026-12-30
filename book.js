/* ===== Livres : choisir un livre par photo (code-barres ISBN, couverture) ou par recherche — catalogues gratuits BnF + Open Library ===== */
const OLB="https://openlibrary.org";
// ISBN-13 (978/979) ou ISBN-10 valides → ISBN-13, sinon ""
function isbnOk(s){
  s=String(s||"").replace(/[^0-9Xx]/g,"");
  if(s.length===13&&/^97[89]\d+$/.test(s)){let t=0;for(let i=0;i<12;i++)t+=(+s[i])*(i%2?3:1);return (10-t%10)%10===+s[12]?s:""}
  if(s.length===10&&/^\d{9}[\dXx]$/.test(s)){
    let t=0;for(let i=0;i<9;i++)t+=(+s[i])*(10-i);
    const v=(11-t%11)%11;if((v===10?"X":String(v))!==s[9].toUpperCase())return"";
    const b="978"+s.slice(0,9);let u=0;for(let i=0;i<12;i++)u+=(+b[i])*(i%2?3:1);return b+((10-u%10)%10);
  }
  return"";
}
/* --- décodeur EAN-13 (utilisé quand le navigateur n'a pas BarcodeDetector, ex. Chrome sous Windows) --- */
const EAN_L=["3211","2221","2122","1411","1132","1231","1114","1312","1213","3112"];
const EAN_G=EAN_L.map(s=>[...s].reverse().join(""));
const EAN_P=["LLLLLL","LLGLGG","LLGGLG","LLGGGL","LGLLGG","LGGLLG","LGGGLL","LGLGLG","LGLGGL","LGGLGL"];
function eanDigit(r,tab){
  const s=r[0]+r[1]+r[2]+r[3];if(s<=0)return null;
  let best=-1,bd=1e9;
  for(let d=0;d<10;d++){let e=0;for(let i=0;i<4;i++)e+=Math.abs(r[i]*7/s-(+tab[d][i]));if(e<bd){bd=e;best=d}}
  return bd<1.7?[best,bd]:null;
}
function eanFromRuns(r){
  const m=(r[0]+r[1]+r[2])/3;if(m<1)return"";
  let tot=0;for(let i=0;i<59;i++)tot+=r[i];if(Math.abs(tot/m-95)>16)return"";
  let par="";const ds=[];
  for(let k=0;k<6;k++){
    const q=r.slice(3+4*k,7+4*k),a=eanDigit(q,EAN_L),b=eanDigit(q,EAN_G);
    if(!a&&!b)return"";
    if(a&&(!b||a[1]<=b[1])){par+="L";ds.push(a[0])}else{par+="G";ds.push(b[0])}
  }
  const f=EAN_P.indexOf(par);if(f<0)return"";
  for(let k=0;k<6;k++){const a=eanDigit(r.slice(32+4*k,36+4*k),EAN_L);if(!a)return"";ds.push(a[0])}
  const s=f+ds.join("");let t=0;for(let i=0;i<12;i++)t+=(+s[i])*(i%2?3:1);
  return (10-t%10)%10===+s[12]?s:"";
}
function scanLine(v){
  const n=v.length,B=4,nb=Math.ceil(n/B),mn=new Float32Array(nb).fill(255),mx=new Float32Array(nb);
  for(let i=0;i<n;i++){const k=(i/B)|0;if(v[i]<mn[k])mn[k]=v[i];if(v[i]>mx[k])mx[k]=v[i]}
  const hw=Math.max(8,Math.round(n/16/B)),lo=new Float32Array(nb),hi=new Float32Array(nb);
  for(let k=0;k<nb;k++){let a=255,b=0;for(let j=Math.max(0,k-hw);j<=Math.min(nb-1,k+hw);j++){if(mn[j]<a)a=mn[j];if(mx[j]>b)b=mx[j]}lo[k]=a;hi[k]=b}
  const runs=[];let cur=-1,len=0;
  for(let i=0;i<n;i++){
    const k=(i/B)|0,c=(hi[k]-lo[k]>30&&v[i]<(hi[k]+lo[k])/2)?1:0;
    if(c===cur)len++;else{if(cur>=0)runs.push([cur,len]);cur=c;len=1}
  }
  runs.push([cur,len]);
  for(let i=0;i+59<=runs.length;i++){
    if(runs[i][0]!==1)continue;
    const r=[];for(let k=0;k<59;k++)r.push(runs[i+k][1]);
    const g=Math.max(r[0],r[1],r[2])/Math.max(1,Math.min(r[0],r[1],r[2]));if(g>2.4)continue;
    let s=eanFromRuns(r)||eanFromRuns(r.slice().reverse());
    if(s&&/^97[89]/.test(s))return s;
  }
  return"";
}
function scanEAN(cv){
  const tries=[];
  for(const maxS of [2000,1100]){
    const sc=Math.min(1,maxS/Math.max(cv.width,cv.height)),W=Math.round(cv.width*sc),H=Math.round(cv.height*sc);
    const c=document.createElement("canvas");c.width=W;c.height=H;const x=c.getContext("2d",{willReadFrequently:true});x.drawImage(cv,0,0,W,H);
    const px=x.getImageData(0,0,W,H).data,g=new Float32Array(W*H);
    for(let i=0;i<W*H;i++)g[i]=0.299*px[i*4]+0.587*px[i*4+1]+0.114*px[i*4+2];
    tries.push({g,W,H});
  }
  for(const {g,W,H} of tries){
    for(let k=0;k<70;k++){const y=Math.floor(H*(0.04+0.92*k/69)),s=scanLine(g.subarray(y*W,y*W+W));if(s)return s}
    for(let k=0;k<70;k++){const x=Math.floor(W*(0.04+0.92*k/69)),v=new Float32Array(H);for(let y=0;y<H;y++)v[y]=g[y*W+x];const s=scanLine(v);if(s)return s}
  }
  return"";
}
async function detectISBN(cv){
  if("BarcodeDetector" in window){
    try{const bd=new BarcodeDetector({formats:["ean_13"]});for(const b of await bd.detect(cv)){const i=isbnOk(b.rawValue);if(i)return i}}catch(e){}
  }
  return scanEAN(cv);
}
/* --- Open Library --- */
const olData=(v,isbn)=>({title:v.title||"",author:(v.authors||[]).map(a=>a.name).filter(Boolean).slice(0,2).join(", "),year:(String(v.publish_date||"").match(/\d{4}/)||[""])[0],isbn,subjects:(v.subjects||[]).map(s=>s.name||s).slice(0,15),url:v.url?String(v.url).replace(/^http:/,"https:"):""});
const olDoc=d=>({title:d.title||"",author:(d.author_name||[]).slice(0,2).join(", "),year:d.first_publish_year||"",isbn:(d.isbn||[]).map(isbnOk).find(Boolean)||"",subjects:(d.subject||[]).slice(0,15),url:""});
async function olJson(u){const r=await fetch(u,{signal:tmo(15000)});if(!r.ok)throw new Error("HTTP "+r.status);return r.json()}
async function olISBN(isbn){
  try{const j=await olJson(OLB+"/api/books?bibkeys=ISBN:"+isbn+"&format=json&jscmd=data"),v=j["ISBN:"+isbn];if(v&&v.title)return olData(v,isbn)}catch(e){if(e instanceof TypeError)throw e}
  const j=await olJson(OLB+"/search.json?isbn="+isbn+"&limit=1&fields=title,author_name,first_publish_year,isbn,subject");
  const d=j.docs&&j.docs[0];return d&&d.title?{...olDoc(d),isbn}:null;
}
async function olSearch(w){
  for(const n of [8,4]){
    const j=await olJson(OLB+"/search.json?q="+encodeURIComponent(w.slice(0,n).join(" "))+"&limit=8&fields=title,author_name,first_publish_year,isbn,subject,language");
    const docs=(j.docs||[]).filter(d=>d.title);
    if(docs.length)return docs.map(olDoc);
    if(w.length<=n)break;
  }
  return[];
}
/* --- BnF : catalogue général (dépôt légal, donc presque tous les livres parus en France) --- */
const BNF="https://catalogue.bnf.fr/api/SRU?version=1.2&operation=searchRetrieve&recordSchema=dublincore&maximumRecords=20&query=";
// « Vallerie, Yann (1984-....). Auteur du texte » → « Yann Vallerie »
const bnfName=c=>{c=c.replace(/\s*\(.*$/,"").replace(/\.\s+\p{Lu}\p{Ll}{3,}.*$/u,"").trim();const m=c.match(/^([^,]+),\s*(.+)$/);return m?m[2]+" "+m[1]:c};
async function bnfQuery(q){
  const ac=new AbortController(),tm=setTimeout(()=>ac.abort(),15000);
  try{
    const r=await fetch(BNF+encodeURIComponent(q),{signal:ac.signal});if(!r.ok)throw new Error("HTTP "+r.status);
    const x=new DOMParser().parseFromString(await r.text(),"text/xml");
    return[...x.getElementsByTagNameNS("*","dc")].map(d=>{
      const g=k=>[...d.getElementsByTagNameNS("http://purl.org/dc/elements/1.1/",k)].map(e=>e.textContent.replace(/[\u0080-\u009f]/g,"").trim()),ids=g("identifier"),cr=g("creator"),au=cr.filter(c=>/auteur/i.test(c));
      return{title:(g("title")[0]||"").replace(/\s+\/\s.*$/,"").replace(/\s*\[Texte imprimé\]/i,"").replace(/\s*\(\[[^\]]*\]\).*$/,"").replace(/\s*;\s*\[.*$/,"").replace(/^(\p{L}{1,2}['’])\s+/u,"$1").trim(),author:[...new Set((au.length?au:cr).map(bnfName))].slice(0,2).join(", "),year:(String(g("date")[0]||"").match(/\d{4}/)||[""])[0],isbn:ids.map(i=>/isbn/i.test(i)?isbnOk(i.replace(/isbn/i,"")):"").find(Boolean)||"",subjects:g("subject").slice(0,15),url:(ids.find(i=>/^https?:/.test(i))||"").replace(/^http:/,"https:")};
    }).filter(b=>b.title);
  }finally{clearTimeout(tm)}
}
async function bnfISBN(isbn){
  let q='bib.isbn adj "'+isbn+'"';
  if(isbn.startsWith("978")){const b=isbn.slice(3,12);let t=0;for(let i=0;i<9;i++)t+=(+b[i])*(10-i);const v=(11-t%11)%11;q+=' or bib.isbn adj "'+b+(v===10?"X":v)+'"'}
  const r=await bnfQuery(q);return r.length?{...r[0],isbn}:null;
}
async function bnfSearch(w){
  const all=x=>'(bib.anywhere all "'+x.join(" ")+'")',doc=' and (bib.doctype any "a")';
  w=w.slice(0,8);
  const r=await bnfQuery(all(w)+doc);if(r.length||w.length<3)return r;
  // rien : un ou deux mots sont peut-être mal lus, on accepte qu'ils manquent
  const v=w.slice(0,6),c=[];
  for(let i=0;i<v.length;i++){c.push(v.filter((_,k)=>k!==i));if(v.length>4)for(let j=i+1;j<v.length;j++)c.push(v.filter((_,k)=>k!==i&&k!==j))}
  return bnfQuery("("+c.map(all).join(" or ")+")"+doc);
}
// les deux catalogues à la fois ; une panne de l'un n'empêche pas l'autre de répondre
async function bothCat(a,b){
  const r=await Promise.allSettled([a,b]);
  if(r.every(x=>x.status==="rejected"))throw r.find(x=>x.reason instanceof TypeError)?.reason||r[0].reason;
  return r.map(x=>x.status==="fulfilled"?x.value:null);
}
async function lookupISBN(isbn){
  const o=olISBN(isbn),n=bnfISBN(isbn); // Open Library a trouvé : on n'attend la BnF (plus lente) que 4 s de plus
  const[a,b]=await bothCat(o,Promise.race([n,o.then(v=>v?new Promise(r=>setTimeout(()=>r(null),4000)):n,()=>n)]));
  return a&&b?{...a,title:b.title,author:b.author||a.author,year:b.year||a.year,subjects:[...b.subjects,...a.subjects]}:a||b;
}
const bkToks=s=>String(s||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().match(/[a-z0-9]{2,}/g)||[];
async function searchBooks(q){
  const w=String(q).replace(/["«»()]/g," ").trim().split(/\s+/).filter(x=>/[\p{L}\p{N}]/u.test(x));
  if(!w.length)return[];
  const[a,b]=await bothCat(olSearch(w),bnfSearch(w)),qs=new Set(bkToks(q)),cov=(t,s)=>t.length?t.filter(x=>s.has(x)).length/t.length:0,seen=new Map();
  for(const x of [...(b||[]),...(a||[])]){
    const main=bkToks(x.title.split(/\s[:;.]\s|\.\s/)[0]),au=bkToks(x.author),k=main.join(" ")+"|"+(au[au.length-1]||""),o=seen.get(k);
    if(o){for(const f of ["isbn","year","author"])if(!o[f])o[f]=x[f];if(/[(\[]/.test(o.title)&&!/[(\[]/.test(x.title))o.title=x.title;continue}
    seen.set(k,{...x,_s:2*cov([...qs],new Set([...bkToks(x.title),...au]))+cov(main,qs)+(au.some(t=>t.length>2&&qs.has(t))?1:0)});
  }
  return[...seen.values()].sort((x,y)=>y._s-x._s).slice(0,8).map(({_s,...x})=>x);
}
/* --- thème déduit des sujets du livre (sans IA : mots-clés) --- */
const THEMES_FR=[
  ["Économie",/econom|labou?r\b|travail|work\b|emploi|chomage|unemploy|business|financ|commerce|capital|entreprise|management|salaire|wage/i],
  ["Politique",/politi|democra|government|gouvern|election|etat\b|state\b|parti/i],
  ["Histoire",/histor|guerre|war\b|revolution|empire/i],
  ["Philosophie",/philosoph|ethic|ethique|morale|metaphys/i],
  ["Droit",/\blaw\b|droit|juridi|legal|justice/i],
  ["Sociologie",/sociolog|social|societe|society|culture/i],
  ["Psychologie",/psycholog|psychan|cognit|emotion/i],
  ["Éducation",/educat|enseign|school|ecole|pedagog/i],
  ["Écologie",/ecolog|environment|climat|nature|energy|energie|sustainab|durable/i],
  ["Sciences",/scien|physic|physique|biolog|chimi|chemis|mathemat|astronom/i],
  ["Technologie",/techno|comput|inform|numerique|digital|internet|artificial|intelligence|robot/i],
  ["Santé",/health|sante|medic|medecine/i],
  ["Religion",/relig|theolog|christ|islam|bible/i],
  ["Littérature",/fiction|roman|novel|poetry|poesie|litter|literar/i]
];
function themeFromSubjects(subs){
  const s=(subs||[]).join(" | ").normalize("NFD").replace(/[̀-ͯ]/g,"");
  for(const [n,re] of THEMES_FR)if(re.test(s))return n;
  return"";
}
// thème d'un livre sans sujets au catalogue : celui dont les mots reviennent le plus dans ses annotations
function guessTheme(t){
  t=String(t||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();let best="",n=1;
  for(const[th,re]of[["Politique",/\b(politi\w*|republi\w*|democra\w*|gouverne\w*|elections?|elus?|etat|municipa\w*|citoyen\w*|identitair\w*)\b/g],["Histoire",/\b(histor\w*|guerres?|revolution\w*|empires?|siecles?|roi|rois)\b/g],["Philosophie",/\b(philosoph\w*|ethique\w*|morale\w*|metaphys\w*|verite|raison|vertus?)\b/g],["Droit",/\b(droits?|juridi\w*|juges?|tribuna\w*|lois?|penal\w*)\b/g],["Psychologie",/\b(psycho\w*|cognit\w*|emotion\w*|inconscient\w*|cerveau)\b/g],["Écologie",/\b(ecolog\w*|climat\w*|environnement\w*|biodivers\w*|durables?)\b/g],["Économie",/\b(econom\w*|marches?|capital\w*|monnaie\w*|inflation|croissance)\b/g],["Religion",/\b(dieu|relig\w*|eglises?|foi|chretien\w*|islam\w*|bible)\b/g],["Sciences",/\b(scien\w*|physique|biolog\w*|mathemat\w*|experience\w*)\b/g]]){const k=(t.match(re)||[]).length;if(k>n){n=k;best=th}}
  return best;
}
function bookSource(b){
  const t=(b.title||"").trim();if(!t)return"";
  const id="s_"+hash32(t);
  let s=db.sources.find(x=>(b.isbn&&x.isbn===b.isbn)||x.id===id);
  if(!s){
    const nid=newSource({title:t,author:b.author||"",year:String(b.year||""),kind:"Livre",url:b.url||"",isbn:b.isbn||"",cat:themeFromSubjects(b.subjects),note:""});
    save();return nid; // enregistré tout de suite : sans ça, le livre disparaissait à la fermeture de l'appli
  }
  let ch=0;
  for(const [k,v] of [["author",b.author],["year",String(b.year||"")],["isbn",b.isbn],["cat",themeFromSubjects(b.subjects)],["url",b.url]])if(v&&!s[k]){s[k]=v;ch=1}
  if(s.kind!=="Livre"&&!s.kind){s.kind="Livre";ch=1}
  if(ch){s.u=now();save()}
  return s.id;
}
/* --- fenêtre « Choisir un livre » --- */
function pickBook(done){
  const old=document.getElementById("bk");if(old)old.remove();
  const d=document.createElement("div");d.className="ov";d.id="bk";
  const recent=db.sources.filter(s=>s.kind==="Livre").sort((a,b)=>(b.u||"").localeCompare(a.u||"")).slice(0,5);
  d.innerHTML=`<div class="sheet" role="dialog" aria-label="Choisir un livre"><div class="h"></div><h2 class="ct">Quel livre ?</h2>
<div class="duo"><button class="tile pri" data-b="cam">${ic("cam",27)}<span><b>Photographier</b><small>Le code-barres au dos, sinon la couverture</small></span></button><button class="tile" data-b="gal">${ic("img",27)}<span><b>Choisir une photo</b><small>Déjà dans le téléphone</small></span></button></div>
<div class="srch"><input id="bkQ" placeholder="Titre, auteur ou ISBN" enterkeyhint="search" aria-label="Rechercher un livre" style="padding-left:0"><button class="btn pri s" data-b="find" style="flex:none">Chercher</button></div>
<p class="hint" id="bkSt" role="status" style="margin:0"></p>
<div id="bkL" class="stack" style="margin:0;gap:8px"></div></div>`;
  document.body.append(d);
  let list=[],scanned="",cover=null,shot=null; // shot : photo de la couverture, gardée comme couverture du livre choisi // scanned : ISBN lu mais absent des catalogues ; cover : titre et auteur lus sur la couverture
  const st=m=>{d.querySelector("#bkSt").textContent=m||""};
  const draw=(items,head)=>{
    list=items;
    d.querySelector("#bkL").innerHTML=(head&&items.length?`<h3 class="lbt" style="margin:4px 0 0">${esc(head)}</h3>`:"")+items.map((b,i)=>`<button class="opt" data-b="pick" data-i="${i}">${bookCover({title:b.title},"xs")}<span><b>${esc(b.title)}</b><small>${esc([b.author,b.year].filter(Boolean).join(", "))}</small></span></button>`).join("");
  };
  const keepShot=id=>{const s=db.sources.find(x=>x.id===id),c=shot;if(!s||!c||s.cover)return;
    c.toBlob(async bl=>{try{const blob=await compress(bl),k=uid();await idbPut({id:k,blob,up:0,t:Date.now()});if(!s.cover){s.cover=k;s.u=now();save();flushImages();if(typeof redraw==="function"&&!document.getElementById("rv"))redraw()}}catch(e){}},"image/jpeg",.9)};
  const pick=b=>{if(scanned)b={...b,isbn:scanned};const id=bookSource(b);if(!id){st("Titre manquant.");return}keepShot(id);d.remove();ocrSay=null;done(id,b)};
  draw(recent.map(s=>({title:s.title,author:s.author,year:s.year,isbn:s.isbn||"",subjects:[],_id:s.id})),"Déjà dans ta bibliothèque");
  // jamais bloqué : on peut toujours créer le livre avec ce qui a été lu ou tapé
  const mine=()=>{
    const q=d.querySelector("#bkQ").value.trim();if(!q||isbnOk(q))return;
    const c=cover&&cover.q===q?cover:{title:q,author:""};
    d.querySelector("#bkL").insertAdjacentHTML("beforeend",`<button class="opt" data-b="new" data-t="${esc(c.title)}" data-u="${esc(c.author)}"><span class="ico">${ic("edit",24)}</span><span><b>Créer « ${esc(c.title)} »</b><small>${esc(c.author?c.author+", ":"")}${list.length?"si aucun ne correspond":"sans passer par un catalogue"}</small></span></button>`);
  };
  const find=async()=>{
    const q=d.querySelector("#bkQ").value.trim();if(!q)return;
    st("Recherche (BnF et Open Library)…");
    try{
      const i=isbnOk(q),r=i?await lookupISBN(i):await searchBooks(q);
      const items=Array.isArray(r)?r:(r?[r]:[]);
      draw(items);mine();st(items.length?"Touche le bon livre.":i?"ISBN absent des catalogues. Tape le titre.":"Rien trouvé. Essaie avec moins de mots, ou crée le livre ci-dessous.");
    }catch(e){draw([]);mine();st(e instanceof TypeError?(isbnOk(q)?"Pas de connexion internet. Tape le titre pour créer le livre.":"Catalogues injoignables. Tu peux créer le livre ci-dessous."):"Recherche impossible : "+e.message)}
  };
  const photo=async f=>{
    try{
      st("Lecture de la photo…");
      const bmp=await createImageBitmap(f),sc=Math.min(1,2400/Math.max(bmp.width,bmp.height));
      const cv=document.createElement("canvas");cv.width=Math.round(bmp.width*sc);cv.height=Math.round(bmp.height*sc);
      cv.getContext("2d").drawImage(bmp,0,0,cv.width,cv.height);if(bmp.close)bmp.close();
      const isbn=await detectISBN(cv);
      if(isbn){
        st("Code-barres lu (ISBN "+isbn+"), recherche du livre…");
        const b=await lookupISBN(isbn);
        if(b){pick(b);return}
        scanned=isbn;draw([]);st("ISBN "+isbn+" lu, mais absent des catalogues. Photographie la couverture ou tape le titre : je garde l’ISBN.");return;
      }
      st("Pas de code-barres lu. Lecture de la couverture…");ocrSay=st;
      cover=await coverQuery(cv);shot=cv;ocrSay=null;const q=cover.q;
      if(!q){st("Rien de lisible. Reprends la photo (couverture bien éclairée) ou tape le titre.");return}
      d.querySelector("#bkQ").value=q;draw([]);
      st("Couverture lue : « "+q+" ». Recherche (BnF et Open Library)…");
      let off=false;const items=await searchBooks(q).catch(()=>{off=true;return[]});
      draw(items);mine();st(items.length?"Couverture lue. Touche le bon livre.":off?"Couverture lue, mais catalogues injoignables. Touche Chercher pour réessayer, ou crée le livre ci-dessous.":"Couverture lue, mais livre absent des catalogues. Corrige le texte, ou crée le livre ci-dessous.");
    }catch(e){ocrSay=null;st(e instanceof TypeError?"Pas de connexion internet.":"Échec : "+e.message)}
  };
  d.onclick=e=>{
    if(e.target===d){d.remove();return}
    const b=e.target.closest("[data-b]");if(!b)return;
    const k=b.dataset.b;
    if(k==="find")find();
    else if(k==="cam"||k==="gal")askFile(k==="cam",false,fs=>photo(fs[0]));
    else if(k==="new")pick({title:b.dataset.t,author:b.dataset.u,subjects:[]});
    else if(k==="pick"){
      const it=list[+b.dataset.i];if(!it)return;
      if(it._id){keepShot(it._id);d.remove();ocrSay=null;done(it._id,it)}else pick(it);
    }
  };
  d.querySelector("#bkQ").onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();find()}};
}
// lit la couverture : ne garde que les mots sûrs (les dessins donnent des mots inventés, à faible confiance)
const EDIT_RE=/\b(gallimard|folio|poche|flammarion|seuil|points|pocket|albin michel|grasset|fayard|hachette|odile jacob|laffont|actes sud|puf|la decouverte|plon|denoel|perrin|tallandier|j'ai lu|editions?|collection|prix|preface|traduit|best-?seller)\b/;
async function coverQuery(cv){
  const wk=await getOcr();
  let ls=[];
  {
    for(const S of [1500,2400]){
      const sc=Math.min(1,S/Math.max(cv.width,cv.height)),c=document.createElement("canvas");c.width=Math.round(cv.width*sc);c.height=Math.round(cv.height*sc);c.getContext("2d").drawImage(cv,0,0,c.width,c.height);
      const d=(await ocrAt(wk,11,c)).data||{},raw=d.lines&&d.lines.length?d.lines:(d.blocks||[]).flatMap(b=>b.paragraphs.flatMap(p=>p.lines));
      ls=raw.map(l=>{
        const ws=(l.words||[]).map(w=>({t:String(w.text).replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu,""),c:w.confidence,h:(w.bbox.y1-w.bbox.y0)/c.height,y:w.bbox.y0/c.height,y1:w.bbox.y1/c.height,x:w.bbox.x0/c.width,x1:w.bbox.x1/c.width})).filter(w=>w.c>=60&&/^(\p{L}[\p{L}\p{N}'’.-]*|\p{N}{2,4})$/u.test(w.t)&&(w.t.length>1||/^[àayôo]$/i.test(w.t)));
        return ws.length?{t:ws.map(w=>w.t).join(" "),n:ws.length,c:Math.min(...ws.map(w=>w.c)),x:Math.min(...ws.map(w=>w.x)),x1:Math.max(...ws.map(w=>w.x1)),h:med(ws.map(w=>w.h)),y:Math.min(...ws.map(w=>w.y)),y1:Math.max(...ws.map(w=>w.y1))}:null;
      }).filter(l=>l&&/\p{L}{3}|\p{N}{3}/u.test(l.t));
      if(ls.length>1||cv.width<=c.width)break;
    }
    // petites lignes (souvent l'auteur) : relues seules, agrandies, sur la photo d'origine
    for(const l of ls.filter(l=>l.h<.035&&l.n<=6).slice(0,6)){
      const H=(l.y1-l.y)*cv.height,m=H*.6,x=Math.max(0,l.x*cv.width-m),y=Math.max(0,l.y*cv.height-m),w=Math.min(cv.width-x,(l.x1-l.x)*cv.width+2*m),h=Math.min(cv.height-y,H+2*m),k=H<38?Math.min(4,56/H):1,z=document.createElement("canvas");
      z.width=Math.round(w*k);z.height=Math.round(h*k);const g=z.getContext("2d");g.imageSmoothingQuality="high";g.drawImage(cv,x,y,w,h,0,0,z.width,z.height);
      const d=(await ocrAt(wk,7,z)).data||{},ws=(d.words&&d.words.length?d.words:(d.blocks||[]).flatMap(b=>b.paragraphs.flatMap(p=>p.lines.flatMap(l=>l.words)))).map(w=>({t:String(w.text).replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu,""),c:w.confidence})).filter(w=>w.t);
      if(ws.length===l.n&&Math.min(...ws.map(w=>w.c))>l.c-10)l.t=ws.map(w=>w.t).join(" ");
    }
  }
  if(!ls.length)return{q:"",title:"",author:""};
  const plain=t=>t.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/’/g,"'"),ok=ls.filter(l=>!EDIT_RE.test(plain(l.t)));
  const use=(ok.length?ok:ls).sort((a,b)=>a.y-b.y),big=use.reduce((m,l)=>l.h>m.h?l:m),bi=use.indexOf(big);
  // titre : la ligne aux plus grandes lettres, et ses voisines de taille proche
  let i=bi,j=bi;const near=(a,b)=>Math.min(a.h,b.h)>.65*big.h&&b.y-a.y1<1.6*big.h;
  while(i>0&&near(use[i-1],use[i]))i--;while(j<use.length-1&&near(use[j],use[j+1]))j++;
  const title=use.slice(i,j+1).map(l=>l.t).join(" "),rest=use.filter((_,k)=>k<i||k>j);
  // auteur : une autre ligne de 2 à 4 mots commençant tous par une majuscule (hors particules)
  const name=rest.filter(l=>l.n>=2&&l.n<=4&&!/\p{N}/u.test(l.t)&&l.t.split(" ").every(w=>/^\p{Lu}/u.test(w)||/^(de|du|des|la|le|van|von|d')$/i.test(w))).sort((a,b)=>b.h-a.h)[0];
  const author=name?name.t:"";
  return{q:(title+" "+(author||(title.split(" ").length<3&&rest.length?rest.sort((a,b)=>b.h-a.h)[0].t:""))).trim().split(" ").slice(0,9).join(" "),title,author};
}
