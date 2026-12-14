"use strict";
const {cards, records, stats} = window.ARCHIVE;
const byId = id => document.getElementById(id);
const collator = new Intl.Collator("en", {numeric:true, sensitivity:"base"});
const fields = {theme:"Theme", colour:"Colour family", finish:"Plain or mixed", band:"Independent score", owner:"Owner’s verdict", role:"Selection", collection:"Collection"};
const kinds = {designs:"Designs", refs:"Reference pictures", links:"Research links and notes", best:"Best so far", picks:"My picks", all:"Everything"};
const bands = ["90+", "80–89", "70–79", "Below 70", "Reviewed without a mark", "Not reviewed"];
const defaults = {kind:"all", layout:"cards", every:"", sort:"new", q:""};
const state = {};
let matches = [], sequence = [], tiles = [], shown = 0, lastArea = "", position = 0, comparing = false, stripCard = null, dirty = false, timer;
const chosen = [];
const nameOf = path => path.split("/").pop();
function el(tag, text, cls) {
  const e = document.createElement(tag);
  if (text != null) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}
function button(label, click, cls) {
  const b = el("button",label,cls); b.type = "button"; b.onclick = click; return b;
}
function external(label, url) {
  const a = el("a",label); a.href=url;
  if (/^https?:/.test(url)) { a.target="_blank"; a.rel="noopener noreferrer"; }
  return a;
}
function option(value,label) { const o=el("option",label); o.value=value; return o; }
function img(src, alt, lazy=false) {
  const i=el("img"); i.alt=alt; i.decoding="async"; if(lazy)i.loading="lazy"; i.src=src; return i;
}
function mark(a) {
  if (!a) return "Not reviewed";
  if (a.score == null) return "Reviewed without a mark";
  return a.mark+"/"+a.maximum+(a.maximum===100 ? "" : " ("+a.score+"%)");
}
const small = r => r.thumb || (r.media==="image" ? r.url : r.preview);
const large = r => r.media==="image" ? r.url : r.preview;
const tabNumber = s => Number(/^Round (\d+)$/.exec(s)?.[1] || 0);
const sortName = (a,b) => collator.compare(a.title,b.title);
function chronology(tab) {
  if(tabNumber(tab))return 100+tabNumber(tab);
  if(tab.startsWith("Phase 2"))return 6;
  if(tab.startsWith("Studio V2"))return 5;
  if(tab.startsWith("Wardrobe toolkit"))return 4;
  if(tab.startsWith("November"))return 3;
  return tab.includes("superseded")?2:1;
}
const scoreOf = c => c.assessment?.score ?? -1;
const newest = (a,b) => chronology(b.tab)-chronology(a.tab) || scoreOf(b)-scoreOf(a) || sortName(a,b);
const bestFirst = (a,b) => scoreOf(b)-scoreOf(a) || newest(a,b);

// Picks live in this browser only.
let picks = new Set();
try { picks = new Set(JSON.parse(localStorage.getItem("bedroom-picks") || "[]")); } catch (e) {}
function savePicks() { try { localStorage.setItem("bedroom-picks", JSON.stringify([...picks])); } catch (e) {} }
function togglePick(c) { picks.has(c.key) ? picks.delete(c.key) : picks.add(c.key); savePicks(); }
const narrow = window.matchMedia("(max-width: 680px)");
const pickLabel = c => picks.has(c.key) ? (narrow.matches ? "♥ Picked" : "♥ In my picks") : (narrow.matches ? "♡ Pick" : "♡ Add to my picks");

cards.forEach(c => {
  const hero=records[c.hero];
  c.roundNumber=tabNumber(c.tab);
  const score=c.assessment?.score;
  c.band=bands[score==null ? (c.assessment ? 4 : 5) : score>=90 ? 0 : score>=80 ? 1 : score>=70 ? 2 : 3];
  c.colour=c.families?.length ? c.families : ["Unspecified"];
  c.role=c.role || "Unmarked";
  c.collection=[...new Set(c.members.map(i=>records[i].section))];
  c.key=c.job || hero.source;
  c.kind=c.design ? "designs" : (small(hero) || hero.media==="video") ? "refs" : "links";
  c.text=[c.job,c.title,c.area,c.theme,c.tab,c.notes,c.summary,c.structure,c.quote,c.colour.join(" "),
    ...c.members.map(i=>records[i].source+" "+records[i].title)].join(" ").toLowerCase();
});
// The chosen views of a design come first, then every other attempt.
function ordered(c) {
  if(c.order)return c.order;
  c.views=new Map();
  for(const [view,file] of Object.entries(c.best||{})) {
    const i=c.members.find(j=>records[j].source.endsWith(c.job+"/"+file)) ?? c.members.find(j=>nameOf(records[j].source)===file);
    if(i!=null && !c.views.has(i))c.views.set(i,view.replace(/_/g," "));
  }
  return c.order=[...new Set([c.hero,...c.views.keys(),...c.members])];
}
const bestSet=new Set();
const areas=[...new Set(cards.map(c=>c.area))].sort(collator.compare);
for (const area of areas) {
  const ranked=cards.filter(c=>c.design && c.area===area && c.assessment?.score!=null).sort(bestFirst);
  ranked.slice(0,3).forEach(c=>bestSet.add(c));
}
cards.filter(c=>c.role!=="Unmarked").forEach(c=>bestSet.add(c));
const inKind=(c,k)=>k==="all" || (k==="best" ? bestSet.has(c) : k==="picks" ? picks.has(c.key) : c.kind===k);
const dimensions=["tab","area",...Object.keys(fields)];
const values=(c,k)=>Array.isArray(c[k])?c[k]:[c[k]];
const choices=Object.fromEntries(dimensions.map(k=>[k,[...new Set(cards.flatMap(c=>values(c,k)))].sort(collator.compare)]));
choices.tab.sort((a,b)=>chronology(b)-chronology(a)||collator.compare(a,b));
choices.band=bands;
function hash() {
  const p=new URLSearchParams();
  for(const k of Object.keys(state)) if(state[k] && String(state[k])!==defaults[k]) p.set(k,state[k]);
  return p.size ? "#"+p : "";
}
function change(update, replace=false) {
  clearTimeout(timer);
  Object.assign(state, update);
  render();
  const target=location.pathname+location.search+hash();
  if(location.hash!==hash()) history[replace?"replaceState":"pushState"](null,"",target);
}
function restore() {
  clearTimeout(timer);
  const p=new URLSearchParams(location.hash.slice(1));
  if(["section","round","group","status"].some(k=>p.has(k))) {
    location.replace("collections.html"+location.hash); return;
  }
  Object.assign(state,defaults);
  for(const k of dimensions) state[k]=choices[k].includes(p.get(k))?p.get(k):"";
  for(const [k,allowed] of Object.entries({kind:Object.keys(kinds),layout:["cards","photos"],every:["1"],sort:["new","score","name"]})) {
    if(allowed.includes(p.get(k)))state[k]=p.get(k);
  }
  if(p.get("view")==="best")state.kind="best";
  if(!location.hash)state.kind="designs";
  if(p.has("open") && !p.has("kind"))state.kind="all";
  state.q=p.get("q")||"";
  byId("q").value=state.q;render();
  const wanted=p.get("open") && matches.find(c=>c.key===p.get("open"));
  if(wanted)showEntry(wanted.hero);else if(dialog.open)dialog.close();
}
function reset() {
  byId("q").value="";
  change({...defaults,kind:"designs",...Object.fromEntries(dimensions.map(k=>[k,""]))});
}
function controls() {
  for(const [key,label] of Object.entries(fields)) {
    const l=el("label",label), s=el("select");s.id=key;
    s.onchange=()=>change({[key]:s.value});l.append(s);byId("filters").append(l);
  }
  byId("sort").onchange=e=>change({sort:e.target.value});
  byId("other").onchange=e=>change({tab:e.target.value});
  byId("q").oninput=e=>{clearTimeout(timer);const q=e.target.value;timer=setTimeout(()=>change({q}),170)};
  byId("reset").onclick=reset;
  byId("layout-cards").onclick=()=>change({layout:"cards"});
  byId("layout-photos").onclick=()=>change({layout:"photos"});
  byId("every").onchange=e=>change({every:e.target.checked?"1":""});
  byId("compare").onclick=showPair;
  byId("more").onclick=more;
  byId("copy-picks").onclick=copyPicks;
  byId("clear-picks").onclick=()=>{
    if(!picks.size || !confirm("Remove all "+picks.size+" picks from this browser?"))return;
    picks.clear();savePicks();render();
  };
  byId("top").onclick=()=>window.scrollTo({top:0,behavior:"smooth"});
  window.addEventListener("scroll",()=>{
    byId("top").hidden=window.scrollY<900;
    const b=byId("more");
    if(!b.hidden && b.getBoundingClientRect().top<window.innerHeight+1200)more();
  },{passive:true});
}
function chip(label,count,pressed,click) {
  const b=button(label+" ",click,"chip");b.append(el("span",count.toLocaleString(),"n"));
  b.setAttribute("aria-pressed",pressed);return b;
}
function facets() {
  const counts=Object.fromEntries(dimensions.map(k=>[k,new Map()]));
  const totals=Object.fromEntries(dimensions.map(k=>[k,0]));
  const kindCounts=Object.fromEntries(Object.keys(kinds).map(k=>[k,0]));
  const tokens=state.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  matches=[];
  for (const c of cards) {
    if(!tokens.every(t=>c.text.includes(t)))continue;
    const failed=dimensions.filter(k=>state[k]&&!values(c,k).includes(state[k]));
    if(!failed.length)for(const k in kindCounts)if(inKind(c,k))kindCounts[k]++;
    if(!inKind(c,state.kind))continue;
    if(!failed.length)matches.push(c);
    for(const k of failed.length>1 ? [] : failed.length ? failed : dimensions) {
      totals[k]++;
      for(const v of values(c,k))counts[k].set(v,(counts[k].get(v)||0)+1);
    }
  }
  for(const k of Object.keys(fields)) {
    const s=byId(k);
    s.replaceChildren(option("","All ("+totals[k]+")"),...choices[k].map(v=>{
      const count=counts[k].get(v)||0;
      const o=option(v,v+" ("+count+")");o.disabled=!count && state[k]!==v;return o;
    }));s.value=state[k];
  }
  const active=Object.keys(fields).filter(k=>state[k]).length;
  byId("filter-summary").textContent="More filters"+(active?" · "+active+" active":"");
  byId("kinds").replaceChildren(...Object.entries(kinds).map(([k,label])=>chip(label,kindCounts[k],state.kind===k,()=>change({kind:k}))));
  const live=(k,v)=>(counts[k].get(v)||0) || state[k]===v;
  byId("areas").replaceChildren(chip("All areas",totals.area,!state.area,()=>change({area:""})),
    ...choices.area.filter(v=>live("area",v)).map(v=>chip(v,counts.area.get(v)||0,state.area===v,()=>change({area:state.area===v?"":v}))));
  const rounds=choices.tab.filter(v=>tabNumber(v) && live("tab",v)), others=choices.tab.filter(v=>!tabNumber(v) && live("tab",v));
  byId("tabs").replaceChildren(chip("All rounds",totals.tab,!state.tab,()=>change({tab:""})),
    ...rounds.map(v=>chip(v,counts.tab.get(v)||0,state.tab===v,()=>change({tab:state.tab===v?"":v}))));
  byId("other").replaceChildren(option("","Choose… ("+others.length+")"),...others.map(v=>option(v,v+" ("+(counts.tab.get(v)||0)+")")));
  byId("other").value=others.includes(state.tab)?state.tab:"";
  byId("other").parentElement.hidden=!others.length;
}
function heart(c) {
  const b=button("",e=>{e.stopPropagation();togglePick(c);paint();facets();if(state.kind==="picks")render()},"heart");
  const paint=()=>{b.textContent=picks.has(c.key)?"♥":"♡";b.setAttribute("aria-pressed",picks.has(c.key));b.setAttribute("aria-label",(picks.has(c.key)?"Remove from":"Add to")+" my picks: "+c.title)};
  paint();return b;
}
function cardElement(c) {
  const r=records[c.hero], article=el("article",null,"card");
  const open=()=>showEntry(c.hero);
  const visual=button("",open,"visual");visual.setAttribute("aria-label","Open "+c.title);
  const src=small(r);
  visual.append(src?img(src,c.title,true):el("span",r.media==="link"?"Research source":r.media==="note"?"Design notes":r.media));
  const copy=el("div",null,"card-copy");
  copy.append(el("span",c.tab+" · "+c.area,"tag"));
  const h=el("h3");h.append(button(c.title,open,"heading-link"));copy.append(h);
  if(c.design)copy.append(el("span",mark(c.assessment),"score"));
  if(c.assessment)copy.append(el("p",c.assessment.verdict));
  if(c.role!=="Unmarked")copy.append(el("strong"," · "+c.role,"tag"));
  if(c.owner!=="No recorded verdict")copy.append(el("p",c.owner+(c.quote?" · “"+c.quote+"”":""),"owner"));
  if(c.design)copy.append(el("p",[c.job,c.theme!==c.title?c.theme:"",c.colours.join(", ")].filter(Boolean).join(" · ")));
  if(c.members.length>1)copy.append(el("p",c.members.length+" pictures and files"));
  article.append(visual,heart(c),copy);return article;
}
function tileElement({c,i}) {
  const r=records[i], b=button("",()=>showEntry(i),"tile");
  const view=ordered(c) && c.views.get(i), score=(state.every ? r.assessment : c.assessment)?.score;
  b.append(img(small(r),c.title+" · "+nameOf(r.source),true));
  const cap=el("span",null,"cap");cap.append(el("b",(c.job?c.job+" · ":"")+c.title));
  const sub=[state.every?(view||nameOf(r.source).replace(/\.\w+$/,"").replace(/_/g," ")):c.tab,score!=null?Math.round(score)+"/100":""].filter(Boolean).join(" · ");
  if(sub)cap.append(el("small",sub));
  b.append(cap);return b;
}
function more() {
  if(shown>=tiles.length)return;
  const photos=state.layout==="photos", nodes=[];
  for(const item of tiles.slice(shown,shown+(photos?90:36))) {
    if(photos){nodes.push(tileElement(item));continue}
    if(state.kind==="best" && lastArea!==item.area){lastArea=item.area;nodes.push(el("h3",lastArea,"area-heading"))}
    nodes.push(cardElement(item));
  }
  shown=Math.min(tiles.length,shown+(photos?90:36));
  byId("results").append(...nodes);
  byId("more").hidden=shown>=tiles.length;
  byId("more").textContent="Show more ("+(tiles.length-shown).toLocaleString()+" left)";
}
function picksText() {
  return cards.filter(c=>picks.has(c.key)).sort(newest).map(c=>[c.job,c.title,c.tab,c.area].filter(Boolean).join(" · ")).join("\n");
}
function copyPicks() {
  const box=byId("picks-text"), done=()=>{byId("copy-picks").textContent="Copied";setTimeout(()=>byId("copy-picks").textContent="Copy my picks",1600)};
  box.select();
  if(navigator.clipboard?.writeText)navigator.clipboard.writeText(box.value).then(done,()=>document.execCommand("copy")&&done());
  else if(document.execCommand("copy"))done();
}
function render() {
  facets();
  const cmp=state.sort==="name"?sortName:state.sort==="score"?bestFirst:newest;
  matches.sort((a,b)=>(state.kind==="best"?collator.compare(a.area,b.area):0)||cmp(a,b));
  sequence=matches.flatMap(c=>ordered(c).map(i=>({c,i})));
  const photos=state.layout==="photos";
  const pictures=sequence.filter(x=>small(records[x.i]));
  tiles=!photos ? matches : state.every ? pictures : matches.filter(c=>small(records[c.hero])).map(c=>({c,i:c.hero}));
  byId("sort").value=state.sort;byId("every").checked=!!state.every;
  byId("every-label").hidden=!photos;
  byId("layout-cards").setAttribute("aria-pressed",!photos);byId("layout-photos").setAttribute("aria-pressed",photos);
  byId("best-note").hidden=state.kind!=="best";
  byId("picks-bar").hidden=state.kind!=="picks";byId("picks-text").value=picksText();
  byId("heading").textContent=[kinds[state.kind],state.area,state.tab].filter(Boolean).join(" · ");
  const noun=state.kind==="designs"||state.kind==="best"?"designs":"cards";
  byId("count").textContent=matches.length.toLocaleString()+" "+noun+" · "+pictures.length.toLocaleString()+" pictures"+(photos&&!state.every?" · showing one picture for each":"");
  const results=byId("results");
  results.className=photos?"grid wall":"grid";results.replaceChildren();shown=0;lastArea="";
  if(!tiles.length) {
    const empty=el("p",state.kind==="picks"&&!picks.size?"No picks yet. Tap the heart on any card or in the viewer to add one. ":"Nothing matches these filters. ","empty");
    empty.append(button("Reset the filters",reset));results.append(empty);byId("more").hidden=true;
  } else more();
}
const dialog=byId("viewer"),body=byId("viewer-body");
function disclose(title,content,open=false) {
  const d=el("details");d.open=open;d.append(el("summary",title),content);return d;
}
function reviewNode(a) {
  const block=el("div");block.append(el("p",mark(a)+(a?" · "+a.scope+" · "+a.verdict:"")));
  if(a){const ul=el("ul");ul.append(...a.faults.map(s=>el("li",s)));block.append(ul,el("small",a.source))}
  return block;
}
function compareStatus(){
  const b=byId("compare");b.textContent="Compare images ("+chosen.length+"/2)";b.disabled=chosen.length!==2;
}
function toggle(i) {
  const at=chosen.indexOf(i);
  if(at!==-1)chosen.splice(at,1);
  else if(chosen.length<2)chosen.push(i);
  compareStatus();showEntry(i);
}
function figure(r,label) {
  const f=el("figure");f.append(img(r.preview||r.url,label),el("figcaption",label));return f;
}
function mode(pair) {
  comparing=pair;byId("pairs").hidden=!pair;byId("show").hidden=pair;byId("info").hidden=pair;byId("pick").hidden=pair;
  body.classList.toggle("comparing",pair);
}
function showPair() {
  if(chosen.length!==2)return;
  mode(true);byId("viewer-title").textContent="Compare images";byId("viewer-count").textContent="";
  const pair=byId("pairs");pair.replaceChildren();
  for(const i of chosen) {
    const c=cards.find(x=>x.members.includes(i)),r=records[i],col=el("div");
    col.append(figure(r,c.title+" · "+nameOf(r.source)),external("Open full image",r.preview||r.url),reviewNode(r.assessment));
    col.append(button("Remove image",()=>{chosen.splice(chosen.indexOf(i),1);compareStatus();dialog.close()}));pair.append(col);
  }
  if(!dialog.open)dialog.showModal();body.scrollTop=0;
}
function step(delta) {
  const n=position+delta;if(n>=0&&n<sequence.length)showEntry(sequence[n].i);
}
function jump(delta) {
  const at=matches.indexOf(sequence[position].c)+delta;
  if(at>=0&&at<matches.length)showEntry(matches[at].hero);
}
function strip(c,i) {
  const box=byId("strip"), order=ordered(c);
  if(stripCard!==c) {
    stripCard=c;box.replaceChildren();box.hidden=order.length<2;
    for(const j of order) {
      const m=records[j], view=c.views.get(j), b=button("",()=>showEntry(j),view?"picked":"");
      b.dataset.i=j;
      const src=small(m);
      b.append(src?img(src,nameOf(m.source),true):el("span",m.media==="note"?"Notes":m.media,"blank"));
      const label=view||nameOf(m.source).replace(/\.\w+$/,"").replace(/_/g," ");
      b.append(el("span",label+(m.assessment?.score!=null?" · "+m.assessment.mark:""),"label"));
      box.append(b);
    }
  }
  for(const b of box.children) {
    const on=Number(b.dataset.i)===i;b.setAttribute("aria-current",on);
    if(on)box.scrollTo({left:b.offsetLeft-(box.clientWidth-b.offsetWidth)/2,behavior:"auto"});
  }
}
function showEntry(i) {
  position=sequence.findIndex(x=>x.i===i);if(position<0)return;
  mode(false);
  const {c}=sequence[position],r=records[i],order=ordered(c),view=c.views.get(i);
  byId("viewer-title").textContent=(c.job?c.job+" · ":"")+c.title;
  byId("viewer-count").textContent=[c.tab,c.area,order.length>1?"Picture "+(order.indexOf(i)+1)+" of "+order.length:"",
    (state.kind==="designs"?"Design ":"Card ")+(matches.indexOf(c)+1).toLocaleString()+" of "+matches.length.toLocaleString()].filter(Boolean).join(" · ");
  const pick=byId("pick");pick.textContent=pickLabel(c);pick.setAttribute("aria-pressed",picks.has(c.key));
  pick.onclick=()=>{togglePick(c);dirty=true;pick.textContent=pickLabel(c);pick.setAttribute("aria-pressed",picks.has(c.key))};

  const stage=byId("stage");stage.replaceChildren();
  const src=large(r);
  if(src)stage.append(img(src,c.title+" · "+nameOf(r.source)));
  else if(r.media==="video"){const v=el("video");v.controls=true;v.src=r.url;stage.append(v)}
  else {
    const blank=el("div",null,"blank");
    blank.append(el("p",r.media==="link"?"Research source without a saved picture":r.media==="note"?"Design notes only. No picture was drawn.":"Document"));
    if(r.url)blank.append(external(r.media==="link"?"Visit research source":"Open the file",r.url));
    stage.append(blank);
  }
  const prev=button("‹",()=>step(-1),"nav prev"),next=button("›",()=>step(1),"nav next");
  prev.setAttribute("aria-label","Previous picture");next.setAttribute("aria-label","Next picture");
  prev.disabled=position===0;next.disabled=position===sequence.length-1;
  stage.append(prev,next);
  const after=sequence[position+1];
  if(after && large(records[after.i]))new Image().src=large(records[after.i]);
  strip(c,i);

  const actions=byId("actions");actions.replaceChildren();
  const at=matches.indexOf(c), back=button("« Previous design",()=>jump(-1)), on=button("Next design »",()=>jump(1));
  back.disabled=at<=0;on.disabled=at>=matches.length-1;actions.append(back,on);
  if(r.url)actions.append(external(r.media==="link"?"Visit research source":"Open full size",r.url));
  if(r.media==="image"||r.preview){
    const b=button(chosen.includes(i)?"Remove from comparison":"Select for comparison",()=>toggle(i));
    b.disabled=chosen.length===2&&!chosen.includes(i);actions.append(b);
  }
  if(chosen.length===2)actions.append(button("Compare both",showPair));

  const info=byId("info");info.replaceChildren();
  info.append(el("p",[view?"View: "+view:"",nameOf(r.source)].filter(Boolean).join(" · "),"file"));
  if(c.design)info.append(el("p",mark(c.assessment)+(c.assessment?" · "+c.assessment.verdict:""),"score big"));
  info.append(el("p",[c.theme!==c.title?c.theme:"",c.colours.join(", "),c.finish!=="Unspecified"?c.finish:""].filter(Boolean).join(" · ")));
  if(c.role!=="Unmarked"||c.quote||c.owner!=="No recorded verdict")info.append(el("p",[c.role!=="Unmarked"?c.role:"",c.owner!=="No recorded verdict"?c.owner:"",c.quote?"“"+c.quote+"”":""].filter(Boolean).join(" · "),"owner"));
  if(c.summary||c.structure)info.append(el("p",[c.summary,c.structure].filter(Boolean).join(" · ")));
  if(c.design)info.append(disclose("Review of this picture",reviewNode(r.assessment),true));
  if(r.status && !["Unreviewed","Source"].includes(r.status) && r.status!==r.assessment?.verdict)info.append(el("p","Archive status · "+r.status));
  if(c.conceptReview)info.append(disclose("Review of the design as a whole",reviewNode(c.conceptReview),true));
  if(c.themeRank)info.append(disclose("Theme ranking",el("p",c.themeRank.theme+" · "+c.themeRank.mark+"/100 · "+c.themeRank.scope+". "+c.themeRank.limitation)));
  if(c.proposal)info.append(disclose("Theme proposal review",el("p","Council marks: "+c.proposal.marks.join(" / ")+" out of 100. "+c.proposal.decision+". "+c.proposal.reason)));
  if(c.notes){
    const block=el("div",null,"note");let offset=0;
    for(const match of c.notes.matchAll(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g)){
      block.append(c.notes.slice(offset,match.index),external(match[1],match[2]));offset=match.index+match[0].length;
    }
    block.append(c.notes.slice(offset));info.append(disclose("Design notes",block,r.media==="note"));
  }
  if(r.attemptFaults) {
    const notes=Array.isArray(r.attemptFaults)?r.attemptFaults:[r.attemptFaults],ul=el("ul");
    for(const note of notes)ul.append(el("li",typeof note==="string"?note:JSON.stringify(note)));
    info.append(disclose("Faults recorded during generation",ul));
  }
  if(r.detail||r.note)info.append(el("p",r.detail||r.note));
  if(r.credit)info.append(el("p","Credit · "+r.credit));
  const refs=el("ul");
  for(const x of r.refs||[]){const li=el("li");li.append(x.url?external(x.label,x.url):el("span",x.label));refs.append(li)}
  for(const url of r.links||[]){const li=el("li");li.append(external(url,url));refs.append(li)}
  if(refs.children.length)info.append(disclose("Sources and references",refs));
  info.append(el("p",r.source,"path"),el("p","Keys: ← → pictures · N and P designs · F my picks · Esc close","keys"));
  if(!dialog.open)dialog.showModal();
  info.scrollTop=0;body.scrollTop=0;
  address(c.key);
}
// The address names the open design, so a copied link opens the same one.
function address(key) {
  const base=hash(), link=key ? (base ? base+"&" : "#")+"open="+encodeURIComponent(key) : base;
  try { history.replaceState(null,"",location.pathname+location.search+link); } catch (e) {}
}
byId("close").onclick=()=>dialog.close();
dialog.addEventListener("close",()=>{
  byId("stage").replaceChildren();byId("pairs").replaceChildren();address("");
  if(dirty){dirty=false;render()}
});
dialog.addEventListener("keydown",e=>{
  if(comparing||e.metaKey||e.ctrlKey||e.altKey||["SELECT","INPUT","TEXTAREA"].includes(e.target.tagName))return;
  const key=e.key.toLowerCase();
  if(["arrowleft","arrowright"].includes(key)){e.preventDefault();step(key==="arrowleft"?-1:1)}
  else if(key==="n")jump(1);
  else if(key==="p")jump(-1);
  else if(key==="f")byId("pick").click();
});
let touch;
byId("stage").addEventListener("touchstart",e=>{touch=[e.changedTouches[0].clientX,e.changedTouches[0].clientY]}, {passive:true});
byId("stage").addEventListener("touchend",e=>{
  if(!touch||comparing)return;const dx=e.changedTouches[0].clientX-touch[0],dy=e.changedTouches[0].clientY-touch[1];touch=null;
  if(Math.abs(dx)>50&&Math.abs(dx)>1.4*Math.abs(dy))step(dx<0?1:-1);
},{passive:true});
byId("overview").textContent=cards.filter(c=>c.design).length.toLocaleString()+" designs · "+stats.visualEntries.toLocaleString()+" pictures and files · "+stats.referenceEntries.toLocaleString()+" research entries";
byId("filter-panel").open=false;
controls();window.addEventListener("hashchange",restore);window.addEventListener("popstate",restore);restore();
