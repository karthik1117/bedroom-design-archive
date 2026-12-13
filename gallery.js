"use strict";
const {cards, records, stats} = window.ARCHIVE;
const byId = id => document.getElementById(id);
const collator = new Intl.Collator("en", {numeric:true, sensitivity:"base"});
const fields = {area:"Area", theme:"Theme", colour:"Colour family", finish:"Plain or mixed", band:"Independent score", owner:"Owner’s verdict", role:"Selection", collection:"Collection"};
const bands = ["90+", "80–89", "70–79", "Below 70", "Reviewed without a mark", "Not reviewed"];
const defaults = {tab:"", view:"all", sort:"score", size:"24", page:"1", q:""};
const state = {};
let matches = [], sequence = [], position = 0, comparing = false, timer;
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
const newest = (a,b) => chronology(b.tab)-chronology(a.tab) || sortName(a,b);
const bestFirst = (a,b) => (b.assessment?.score ?? -1)-(a.assessment?.score ?? -1) || newest(a,b);
cards.forEach(c => {
  c.roundNumber=tabNumber(c.tab);
  const score=c.assessment?.score;
  c.band=bands[score==null ? (c.assessment ? 4 : 5) : score>=90 ? 0 : score>=80 ? 1 : score>=70 ? 2 : 3];
  c.colour=c.families?.length ? c.families : ["Unspecified"];
  c.role=c.role || "Unmarked";
  c.collection=[...new Set(c.members.map(i=>records[i].section))];
  c.text=[c.job,c.title,c.area,c.theme,c.tab,c.notes,c.summary,c.structure,c.quote,c.colour.join(" "),
    ...c.members.map(i=>records[i].source+" "+records[i].title)].join(" ").toLowerCase();
});
const bestSet=new Set();
const areas=[...new Set(cards.map(c=>c.area))].sort(collator.compare);
for (const area of areas) {
  const ranked=cards.filter(c=>c.design && c.area===area && c.assessment?.score!=null).sort(bestFirst);
  ranked.slice(0,3).forEach(c=>bestSet.add(c));
}
cards.filter(c=>c.role!=="Unmarked").forEach(c=>bestSet.add(c));
const dimensions=["tab",...Object.keys(fields)];
const values=(c,k)=>Array.isArray(c[k])?c[k]:[c[k]];
const choices=Object.fromEntries(dimensions.map(k=>[k,[...new Set(cards.flatMap(c=>values(c,k)))].sort(collator.compare)]));
choices.tab.sort((a,b)=>chronology(b)-chronology(a)||collator.compare(a,b));
choices.band=bands;
function hash() {
  const p=new URLSearchParams();
  for(const k of Object.keys(state)) if(state[k] && String(state[k])!==defaults[k]) p.set(k,state[k]);
  return p.size ? "#"+p : "";
}
function change(update, page=false, replace=false) {
  clearTimeout(timer);
  Object.assign(state, update);
  if (!page) state.page="1";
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
  for(const [k,allowed] of Object.entries({view:["all","best"],sort:["score","new","name"],size:["24","48","96"]})) {
    if(allowed.includes(p.get(k)))state[k]=p.get(k);
  }
  state.q=p.get("q")||"";state.page=String(Math.max(1,parseInt(p.get("page"),10)||1));
  byId("q").value=state.q;render();
}
function controls() {
  for(const [key,label] of Object.entries(fields)) {
    const l=el("label",label), s=el("select");s.id=key;
    s.onchange=()=>change({[key]:s.value});l.append(s);byId("filters").append(l);
  }
  for(const key of ["sort","size"])byId(key).onchange=e=>change({[key]:e.target.value});
  byId("q").oninput=e=>{clearTimeout(timer);const q=e.target.value;timer=setTimeout(()=>change({q}),170)};
  byId("reset").onclick=()=>{byId("q").value="";change({...defaults,...Object.fromEntries(dimensions.map(k=>[k,""]))})};
  byId("best").onclick=()=>change({view:"best"});byId("browse").onclick=()=>change({view:"all"});
  byId("compare").onclick=showPair;
}
function facets() {
  const counts=Object.fromEntries(dimensions.map(k=>[k,new Map()]));
  const totals=Object.fromEntries(dimensions.map(k=>[k,0]));
  const tokens=state.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  matches=[];
  for (const c of (state.view==="best"?bestSet:cards)) {
    if(!tokens.every(t=>c.text.includes(t)))continue;
    const failed=dimensions.filter(k=>state[k]&&!values(c,k).includes(state[k]));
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
  byId("filter-summary").textContent="Filters"+(Object.keys(fields).some(k=>state[k])?" · "+Object.keys(fields).filter(k=>state[k]).length+" active":"");
  byId("tabs").replaceChildren(...["",...choices.tab].map(v=>{
    const n=v?(counts.tab.get(v)||0):totals.tab;
    const b=button((v||"All")+" ("+n+")",()=>change({tab:v}));
    b.disabled=!n && state.tab!==v;
    if(state.tab===v)b.setAttribute("aria-current","page");
    return b;
  }));
}
function pager(nav, pages) {
  const jump=n=>{change({page:String(n)},true);byId("heading").focus();byId("heading").scrollIntoView()};
  const p=Number(state.page);
  const prev=button("Previous",()=>jump(p-1));prev.disabled=p===1;
  const next=button("Next",()=>jump(p+1));next.disabled=p===pages;
  const nums=el("span",null,"page-numbers");
  const indexes=[...new Set([1,p-1,p,p+1,pages])].filter(n=>n>=1&&n<=pages).sort((a,b)=>a-b);
  indexes.forEach((n,i)=>{
    if(i&&n>indexes[i-1]+1)nums.append("…");
    const b=button(String(n),()=>jump(n),"page-number");if(n===p)b.setAttribute("aria-current","page");nums.append(b);
  });
  const form=el("form",null,"page-jump"),label=el("label","Go to page "),input=el("input");
  input.type="number";input.min="1";input.max=String(pages);input.value=String(p);input.required=true;
  label.append(input);form.append(label,el("button","Go"));form.onsubmit=e=>{e.preventDefault();jump(Number(input.value))};
  nav.hidden=pages<2;nav.replaceChildren(prev,nums,next,form);
}
function cardElement(c) {
  const r=records[c.hero], article=el("article",null,"card");
  const open=()=>showEntry(c.hero);
  const visual=button("",open,"visual");visual.setAttribute("aria-label","Open "+c.title);
  const src=r.thumb || (r.media==="image"?r.url:r.preview);
  visual.append(src?img(src,c.title,true):el("span",r.media==="link"?"Research source":r.media==="note"?"Design notes":r.media));
  const copy=el("div",null,"card-copy");
  copy.append(el("span",c.tab+" · "+c.area,"tag"));
  const h=el("h3");h.append(button(c.title,open,"heading-link"));copy.append(h);
  if(c.design)copy.append(el("span",mark(c.assessment),"score"));
  if(c.assessment)copy.append(el("p",c.assessment.verdict));
  if(c.role!=="Unmarked")copy.append(el("strong"," · "+c.role,"tag"));
  if(c.owner!=="No recorded verdict")copy.append(el("p",c.owner));
  if(c.design)copy.append(el("p",[c.job,c.theme!==c.title?c.theme:"",c.colours.join(", ")].filter(Boolean).join(" · ")));
  if(c.members.length>1)copy.append(el("p",c.members.length+" saved files"));
  article.append(visual,copy);return article;
}
function render() {
  facets();
  const cmp=state.sort==="name"?sortName:state.sort==="new"?newest:bestFirst;
  matches.sort((a,b)=>(state.view==="best"?collator.compare(a.area,b.area):0)||cmp(a,b));
  sequence=matches.flatMap(c=>c.members.map(i=>({c,i})));
  const pages=Math.max(1,Math.ceil(matches.length/Number(state.size)));
  state.page=String(Math.min(pages,Number(state.page)));
  byId("sort").value=state.sort;byId("size").value=state.size;
  byId("best").setAttribute("aria-pressed",state.view==="best");byId("browse").setAttribute("aria-pressed",state.view!=="best");
  byId("best-note").hidden=state.view!=="best";
  byId("heading").textContent=state.view==="best"?"Best so far":state.tab||"All work";
  byId("count").textContent=matches.length.toLocaleString()+" cards · Page "+state.page+" of "+pages;
  const start=(Number(state.page)-1)*Number(state.size);const nodes=[];
  let area="";
  for(const c of matches.slice(start,start+Number(state.size))) {
    if(state.view==="best" && area!==c.area){area=c.area;nodes.push(el("h3",area,"area-heading"))}
    nodes.push(cardElement(c));
  }
  byId("results").replaceChildren(...(nodes.length?nodes:[el("p","No matches. Reset the filters to browse all work.")]));
  document.querySelectorAll(".paging").forEach(nav=>pager(nav,pages));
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
function showPair() {
  if(chosen.length!==2)return;
  comparing=true;byId("viewer-title").textContent="Compare images";
  const pair=el("div",null,"pair");
  for(const i of chosen) {
    const c=cards.find(x=>x.members.includes(i)),r=records[i],col=el("div");
    col.append(figure(r,c.title+" · "+nameOf(r.source)),external("Open full image",r.preview||r.url),reviewNode(r.assessment));
    col.append(button("Remove image",()=>{chosen.splice(chosen.indexOf(i),1);compareStatus();dialog.close()}));pair.append(col);
  }
  body.replaceChildren(pair);if(!dialog.open)dialog.showModal();dialog.scrollTop=0;
}
function step(delta) {
  const n=position+delta;if(n>=0&&n<sequence.length)showEntry(sequence[n].i);
}
function showEntry(i) {
  position=sequence.findIndex(x=>x.i===i);if(position<0)return;
  comparing=false;
  const {c}=sequence[position],r=records[i];
  byId("viewer-title").textContent=c.title;
  const actions=el("div",null,"actions");
  const prev=button("Previous file",()=>step(-1)),next=button("Next file",()=>step(1));
  prev.disabled=position===0;next.disabled=position===sequence.length-1;actions.append(prev,next);
  if(r.media==="image"||r.preview){
    const b=button(chosen.includes(i)?"Remove from comparison":"Select for comparison",()=>toggle(i));
    b.disabled=chosen.length===2&&!chosen.includes(i);actions.append(b);
  }
  if(chosen.length===2)actions.append(button("Compare both",showPair));
  body.replaceChildren(actions);
  if(c.members.length>1) {
    const l=el("label","Files in this design "),s=el("select");s.id="member";
    for(const j of c.members){const m=records[j];s.append(option(j,nameOf(m.source)+" · "+(m.assessment?mark(m.assessment):m.status)))}
    s.value=String(i);s.onchange=()=>showEntry(Number(s.value));l.append(s);body.append(l);
  }
  if(r.media==="image"||r.preview)body.append(figure(r,nameOf(r.source)));
  if(r.media==="video"){const v=el("video");v.controls=true;v.src=r.url;body.append(v)}
  if(r.url)body.append(external(r.media==="link"?"Visit research source":"Open full file",r.url));
  body.append(el("p",[c.job,c.tab,c.area,c.theme,c.colours.join(", "),c.finish!=="Unspecified"?c.finish:""].filter(Boolean).join(" · ")));
  if(c.role!=="Unmarked"||c.quote)body.append(el("p",[c.role!=="Unmarked"?c.role:"",c.owner!=="No recorded verdict"?c.owner:"",c.quote?"“"+c.quote+"”":""].filter(Boolean).join(" · ")));
  if(c.summary||c.structure)body.append(el("p",[c.summary,c.structure].filter(Boolean).join(" · ")));
  if(c.best && Object.keys(c.best).length)body.append(el("p","Selected views · "+Object.entries(c.best).map(([v,n])=>v+" — "+n).join(" · ")));
  if(c.design)body.append(disclose("Review of this file",reviewNode(r.assessment),true));
  if(r.status && !["Unreviewed","Source"].includes(r.status) && r.status!==r.assessment?.verdict)body.append(el("p","Archive status · "+r.status));
  if(c.conceptReview)body.append(disclose("Review of the design as a whole",reviewNode(c.conceptReview),true));
  if(c.themeRank)body.append(disclose("Theme ranking",el("p",c.themeRank.theme+" · "+c.themeRank.mark+"/100 · "+c.themeRank.scope+". "+c.themeRank.limitation)));
  if(c.proposal)body.append(disclose("Theme proposal review",el("p","Council marks: "+c.proposal.marks.join(" / ")+" out of 100. "+c.proposal.decision+". "+c.proposal.reason)));
  if(c.notes){
    const block=el("div",null,"note");let offset=0;
    for(const match of c.notes.matchAll(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g)){
      block.append(c.notes.slice(offset,match.index),external(match[1],match[2]));offset=match.index+match[0].length;
    }
    block.append(c.notes.slice(offset));body.append(disclose("Design notes",block,r.media==="note"));
  }
  if(r.attemptFaults) {
    const notes=Array.isArray(r.attemptFaults)?r.attemptFaults:[r.attemptFaults],ul=el("ul");
    for(const note of notes)ul.append(el("li",typeof note==="string"?note:JSON.stringify(note)));
    body.append(disclose("Faults recorded during generation",ul));
  }
  if(r.detail||r.note)body.append(el("p",r.detail||r.note));
  const refs=el("ul");
  for(const x of r.refs||[]){const li=el("li");li.append(x.url?external(x.label,x.url):el("span",x.label));refs.append(li)}
  for(const url of r.links||[]){const li=el("li");li.append(external(url,url));refs.append(li)}
  if(refs.children.length)body.append(disclose("Sources and references",refs));
  body.append(el("p",r.source));
  if(!dialog.open)dialog.showModal();dialog.scrollTop=0;
}
byId("close").onclick=()=>dialog.close();
dialog.addEventListener("close",()=>body.replaceChildren());
dialog.addEventListener("keydown",e=>{
  if(comparing||["SELECT","INPUT"].includes(e.target.tagName))return;
  if(["ArrowLeft","ArrowRight"].includes(e.key)){e.preventDefault();step(e.key==="ArrowLeft"?-1:1)}
});
let touch;
body.addEventListener("touchstart",e=>{touch=[e.changedTouches[0].clientX,e.changedTouches[0].clientY]}, {passive:true});
body.addEventListener("touchend",e=>{
  if(!touch||comparing)return;const dx=e.changedTouches[0].clientX-touch[0],dy=e.changedTouches[0].clientY-touch[1];touch=null;
  if(Math.abs(dx)>50&&Math.abs(dx)>1.4*Math.abs(dy))step(dx<0?1:-1);
},{passive:true});
byId("overview").textContent=cards.filter(c=>c.design).length.toLocaleString()+" designs · "+stats.visualEntries.toLocaleString()+" saved files · "+stats.referenceEntries.toLocaleString()+" research entries";
byId("filter-panel").open=window.innerWidth>680;
controls();window.addEventListener("hashchange",restore);window.addEventListener("popstate",restore);restore();
