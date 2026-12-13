"use strict";

const archive = window.ARCHIVE;
const get = (id) => document.getElementById(id);
const filters = ["section", "round", "group", "status"];
const search = get("search");
const gallery = get("results");
const viewer = get("viewer");
const size = 60;
const sections = ["Generated designs", "Design boards", "Catalogue artwork", "Reference material", "Research references", "Research sources", "Films"];
const roundOrder = ["Phase 2 · TV-led refinement", "Phase 2 · round 2 and later", "Phase 2 · round 1 and pilots", "Studio V2 · whole room", "Studio V2 · 120-design catalogue", "November bedroom kit"];

function node(tag, text, className) {
  const elem = document.createElement(tag);
  if (text) elem.textContent = text;
  if (className) elem.className = className;
  return elem;
}

function link(label, href) {
  const elem = node("a", label);
  elem.href = href;
  if (/^https?:/i.test(href)) {
    elem.target = "_blank";
    elem.rel = "noopener noreferrer";
  }
  return elem;
}

function ordered(values, order) {
  const position = (value) => {
    const index = order.indexOf(value);
    return index === -1 ? order.length : index;
  };
  return [...new Set(values.filter(Boolean))].sort((a, b) => position(a) - position(b) || a.localeCompare(b, undefined, {numeric: true}));
}

function option(value, label = value) {
  const elem = node("option", label);
  elem.value = value;
  return elem;
}

const state = {};
let page = 1;
let renderedHash;
let editingSearch = false;
const records = archive?.records || [];
const searchable = records.map((r) => [r.title, r.theme, r.job, r.section, r.round, r.group, r.status, r.wave, r.revision, r.credit, r.source, r.detail, r.note]
  .filter(Boolean).join(" ").toLowerCase());

function galleryHash(number = page) {
  return "#" + new URLSearchParams({...state, q: search.value, page: String(number)});
}

function syncFromLocation() {
  if (location.hash === renderedHash) return;
  const saved = new URLSearchParams(location.hash.slice(1));
  for (const key of filters) state[key] = saved.get(key) ?? (key === "section" ? "Generated designs" : "");
  search.value = saved.get("q") || "";
  const requestedPage = Number(saved.get("page"));
  page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  editingSearch = false;
  update();
}

function options() {
  let subset = records;
  for (const key of filters) {
    const values = ordered(subset.map((r) => r[key]), key === "section" ? sections : key === "round" ? roundOrder : []);
    const select = get(key);
    select.replaceChildren(option("", key === "status" ? "Any status" : "All"));
    if (!values.includes(state[key])) state[key] = "";
    select.append(...values.map((value) => option(value)));
    select.value = state[key];
    if (state[key]) subset = subset.filter((r) => r[key] === state[key]);
  }
}

function image(src, alt) {
  const elem = node("img");
  elem.src = src;
  elem.alt = alt;
  elem.decoding = "async";
  return elem;
}

function preview(r) {
  get("viewer-title").textContent = r.title;
  const body = get("viewer-body");
  body.replaceChildren();
  if (r.media === "image" || r.preview) body.append(image(r.preview || r.url, r.title));
  if (r.media === "video") {
    const player = node("video");
    player.src = r.url;
    player.controls = true;
    body.append(player);
  }
  const info = [r.round, r.group, r.wave, r.revision, r.attempt != null ? "Attempt " + r.attempt : null, r.status].filter(Boolean);
  body.append(node("p", info.join(" · ")));
  if (r.detail || r.note) body.append(node("p", r.detail || r.note));
  if (r.repair) body.append(node("p", "Repair of " + r.repair));
  body.append(node("p", r.source));
  if (r.url) body.append(link(r.media === "link" ? "Visit original source" : "Open full gallery file", r.url));
  if (r.inspection) body.append(node("p", r.inspection));
  if (r.refs?.length || r.links?.length) {
    body.append(node("h3", "References for this item"));
    const list = node("ul");
    for (const ref of r.refs || []) {
      const item = node("li");
      item.append(ref.url ? link(ref.label, ref.url) : node("span", ref.label));
      list.append(item);
    }
    for (const url of r.links || []) {
      const item = node("li");
      item.append(link(new URL(url).hostname, url));
      list.append(item);
    }
    body.append(list);
  }
  if (r.review?.length) {
    body.append(node("h3", "Review notes"));
    const list = node("ul");
    list.append(...r.review.map((s) => node("li", s)));
    body.append(list);
  }
  if (r.aliases?.length) {
    const paths = node("details");
    paths.append(node("summary", "Other saved copies"), ...r.aliases.map((s) => node("p", s)));
    body.append(paths);
  }
  viewer.showModal();
}

function makeCard(r) {
  const card = node("article", "", "card");
  const visual = node("button", "", "visual");
  visual.type = "button";
  visual.setAttribute("aria-label", "Preview " + r.title + (r.attempt != null ? ", attempt " + r.attempt : ""));
  const thumb = r.thumb || (r.media === "image" ? r.url : "");
  if (thumb) {
    const previewImage = image(thumb, "");
    previewImage.loading = "lazy";
    visual.append(previewImage);
  } else {
    visual.textContent = {video: "Play film", document: "Preview document", link: r.credit || "View source"}[r.media] || "View item";
  }
  visual.addEventListener("click", () => preview(r));
  const copy = node("div", "", "card-copy");
  const tag = node("span", r.attempt != null ? "Attempt " + String(r.attempt).padStart(2, "0") + " · " + r.status : r.status, "status");
  tag.dataset.status = r.status;
  const h = node("h3");
  const name = node("button", r.title, "heading-link");
  name.type = "button";
  name.addEventListener("click", () => preview(r));
  h.append(name);
  copy.append(tag, h, node("p", [r.round, r.wave, r.revision].filter(Boolean).join(" · ")));
  if (r.job || r.credit) copy.append(node("p", r.job || r.credit));
  card.append(visual, copy);
  return card;
}

function goToPage(number) {
  page = number;
  editingSearch = false;
  update({recordHistory: true});
  const heading = get("heading");
  heading.focus({preventScroll: true});
  heading.scrollIntoView();
}

const pagers = [...document.querySelectorAll(".paging")].map((nav) => {
  nav.append(get("page-controls").content.cloneNode(true));
  const previous = nav.querySelector("[data-previous]");
  const next = nav.querySelector("[data-next]");
  const numbers = nav.querySelector("[data-page-numbers]");
  const jump = nav.querySelector("select");
  previous.addEventListener("click", () => goToPage(page - 1));
  next.addEventListener("click", () => goToPage(page + 1));
  jump.addEventListener("change", () => goToPage(Number(jump.value)));
  return {nav, previous, next, numbers, jump};
});

function updatePagination(pages) {
  const shown = [...new Set([1, page - 2, page - 1, page, page + 1, page + 2, pages])]
    .filter((number) => number >= 1 && number <= pages)
    .sort((a, b) => a - b);
  for (const {nav, previous, next, numbers, jump} of pagers) {
    nav.hidden = pages < 2;
    previous.disabled = page === 1;
    next.disabled = page === pages;
    if (jump.options.length !== pages) {
      jump.replaceChildren(...Array.from({length: pages}, (_, index) => option(index + 1, "Page " + (index + 1))));
    }
    jump.value = page;
    numbers.replaceChildren();
    for (const [index, number] of shown.entries()) {
      if (index && number > shown[index - 1] + 1) {
        const gap = node("span", "…", "page-gap");
        gap.setAttribute("aria-hidden", "true");
        numbers.append(gap);
      }
      if (number === page) {
        const current = node("span", String(number), "page-number");
        current.setAttribute("aria-current", "page");
        current.setAttribute("aria-label", "Page " + number);
        numbers.append(current);
        continue;
      }
      const anchor = link(String(number), galleryHash(number));
      anchor.className = "page-number";
      anchor.setAttribute("aria-label", "Page " + number);
      anchor.addEventListener("click", (event) => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        goToPage(number);
      });
      numbers.append(anchor);
    }
  }
}

function update({recordHistory = false} = {}) {
  options();
  const tokens = search.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const matches = records.filter((r, index) =>
    filters.every((key) => !state[key] || r[key] === state[key]) &&
    tokens.every((token) => searchable[index].includes(token)));
  matches.sort((a, b) => {
    const position = (value) => roundOrder.includes(value) ? roundOrder.indexOf(value) : roundOrder.length;
    return position(a.round) - position(b.round) || a.round.localeCompare(b.round, undefined, {numeric: true}) ||
      a.group.localeCompare(b.group, undefined, {numeric: true}) ||
      (a.job || a.title).localeCompare(b.job || b.title, undefined, {numeric: true}) ||
      (a.attempt || 0) - (b.attempt || 0);
  });
  const pages = Math.max(1, Math.ceil(matches.length / size));
  page = Math.max(1, Math.min(page, pages));
  gallery.replaceChildren(...matches.slice((page - 1) * size, page * size).map(makeCard));
  if (!matches.length) gallery.append(node("p", "No files match these filters."));
  get("heading").textContent = state.section || "All collections";
  get("count").textContent = matches.length.toLocaleString() + " matches" +
    (pages > 1 ? " · Page " + page + " of " + pages : "");
  updatePagination(pages);
  renderedHash = galleryHash();
  if (renderedHash !== location.hash) {
    if (recordHistory) history.pushState(null, "", renderedHash);
    else history.replaceState(null, "", renderedHash);
  }
}

if (archive) {
  const info = [
    [archive.stats.visualEntries, "saved visual entries"],
    [archive.stats.uniqueMedia, "unique visual files"],
    [archive.stats.referenceEntries, "research catalogue entries"],
  ];
  get("overview").replaceChildren(...info.map(([n, label]) => {
    const line = node("span");
    line.append(node("strong", n.toLocaleString()), " " + label);
    return line;
  }));
}
for (const [i, key] of filters.entries()) {
  get(key).addEventListener("change", () => {
    state[key] = get(key).value;
    for (const other of filters.slice(i + 1)) state[other] = "";
    page = 1;
    editingSearch = false;
    update({recordHistory: true});
  });
}
search.addEventListener("input", () => {
  page = 1;
  update({recordHistory: !editingSearch});
  editingSearch = true;
});
search.addEventListener("blur", () => { editingSearch = false; });
window.addEventListener("popstate", syncFromLocation);
window.addEventListener("hashchange", syncFromLocation);
get("close").addEventListener("click", () => viewer.close());
viewer.addEventListener("click", (event) => { if (event.target === viewer) viewer.close(); });
viewer.addEventListener("close", () => get("viewer-body").replaceChildren());
const zipIndex = get("zip-index");
zipIndex.hidden = !archive?.archives.length;
zipIndex.addEventListener("toggle", () => {
  const list = get("archives");
  if (!zipIndex.open || list.children.length) return;
  for (const pack of archive.archives) {
    const entry = node("details");
    entry.append(node("summary", pack.name + " · " + Object.keys(pack.members).length + " visual files"));
    entry.addEventListener("toggle", () => {
      if (!entry.open || entry.querySelector("ul")) return;
      const files = node("ul");
      for (const [label, url] of Object.entries(pack.members)) {
        const item = node("li");
        item.append(link(label, url));
        files.append(item);
      }
      entry.append(files);
    });
    list.append(entry);
  }
});
syncFromLocation();
