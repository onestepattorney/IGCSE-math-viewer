"use strict";
const $ = (id) => document.getElementById(id);
let questions = [], topics = {}, current = null, shown = [];

const lsGet = (k) => { try { return JSON.parse(localStorage.getItem(k)) || {}; } catch { return {}; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
// Manual tag edits (Tag editor) and "review later" marks, both kept in this browser's localStorage.
const OKEY = "igcse.overrides.v1", FKEY = "igcse.flags.v1";
const TAX = 1;  // taxonomy version stamped on every tag edit, so edits made under an older subtopic list can be found later
let overrides = lsGet(OKEY), flags = lsGet(FKEY), current_r = null, rShown = [];
const PAGE = 200;  // list rows rendered at a time
let listLimit = PAGE, rListLimit = PAGE;

// ---- assets: local relative paths, or (link mode) fetched on demand from the private repo via the GitHub API ----
const REMOTE = window.IGCSE_REMOTE || null;
const TKEY = "igcse.token", CACHE = "igcse-assets-v2"; // v2: images were squeezed for the videos (2026-11); drop the old copies
if (window.caches) caches.delete("igcse-assets-v1").catch(() => {});
const getToken = () => { try { return localStorage.getItem(TKEY) || ""; } catch { return ""; } };
// Sign-in mode (REMOTE.kind === "supabase", the public viewer): invited Google accounts only (the IGCSE list, shared
// Supabase project with the IB app); files come from the private bucket "igcse-content". Same design as the IB viewer.
const SBMODE = !!(REMOTE && REMOTE.kind === "supabase");
const SB = SBMODE && window.supabase ? window.supabase.createClient(REMOTE.url, REMOTE.key, { auth: { flowType: "pkce" } }) : null;
const me = { email: "", name: "", teacher: false, id: "" };
let sbSession = null;
const connected = () => SBMODE ? !!sbSession : !!getToken();
class AssetError extends Error {}
function apiUrl(rel) {
  return `${REMOTE.apiBase}/repos/${REMOTE.owner}/${REMOTE.repo}/contents/${(REMOTE.base || "") + rel}?ref=${encodeURIComponent(REMOTE.ref)}`;
}
function explain(status, res) {
  if (status === 401) return "GitHub rejected the token (expired, revoked or mistyped). Create a new one and reconnect.";
  if (status === 403) return res && res.headers.get("x-ratelimit-remaining") === "0"
    ? "GitHub API rate limit reached. Wait a while and retry." : "The token has no read access to this repository (needs Contents: Read-only for IGCSE-math).";
  if (status === 404) return "File not found in the repository. Check the branch/path in data/config.js, and that the token can see the private repo.";
  return `GitHub returned HTTP ${status}.`;
}
async function loadAsset(rel, fresh) { // -> Blob; fresh: always ask again (video scripts change), no cache
  const cache = fresh || typeof caches === "undefined" ? null : await caches.open(CACHE).catch(() => null);
  const key = SBMODE ? "https://cache.local/sb/" + rel : apiUrl(rel).replace(/^https:\/\/[^/]+/, "https://cache.local");
  const hit = cache && await cache.match(key);
  if (hit) return hit.blob();
  if (SBMODE) {
    if (!SB) throw new AssetError("The sign-in library did not load. Check your connection and reload the page.");
    let r;
    try { r = await SB.storage.from(REMOTE.bucket).download(rel); } catch { throw new AssetError("Network error while loading the file."); }
    if (r.error || !r.data) {
      const st = r.error && (r.error.statusCode || r.error.status);
      throw new AssetError(String(st) === "400" || String(st) === "404" ? "This file is not available for your account." : "Couldn't load the file. Sign in again or retry.");
    }
    if (cache) cache.put(key, new Response(r.data.slice(), { headers: { "content-type": r.data.type || "application/octet-stream" } })).catch(() => {});
    return r.data;
  }
  const token = getToken();
  if (!token) throw new AssetError("Not connected: add a GitHub token first.");
  let res;
  try { res = await fetch(apiUrl(rel), { headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github.raw+json" } }); }
  catch { throw new AssetError("Network error while contacting GitHub."); }
  if (!res.ok) throw new AssetError(explain(res.status, res));
  const blob = await res.blob();
  if (cache) cache.put(key, new Response(blob.slice(), { headers: { "content-type": blob.type || "application/octet-stream" } })).catch(() => {});
  return blob;
}
const imgTokens = new WeakMap();
function setImage(img, rel) {
  if (!rel) { img.removeAttribute("src"); return; }
  if (!REMOTE) { img.src = rel; return; }
  const n = (imgTokens.get(img) || 0) + 1; imgTokens.set(img, n);
  img.removeAttribute("src"); img.alt = "Loading…"; img.classList.add("loading"); img.classList.remove("failed");
  loadAsset(rel).then((b) => {
    if (imgTokens.get(img) !== n) return;
    if (img._url) URL.revokeObjectURL(img._url);
    img._url = URL.createObjectURL(b); img.src = img._url; img.classList.remove("loading");
  }).catch((e) => {
    if (imgTokens.get(img) !== n) return;
    img.classList.remove("loading"); img.classList.add("failed");
    img.alt = "Couldn't load: " + e.message; img.title = "Click to retry"; img.onclick = () => { img.onclick = null; setImage(img, rel); };
  });
}
function prefetch(rels) { if (REMOTE && connected()) rels.filter(Boolean).forEach((r) => loadAsset(r).catch(() => {})); }

// Sign-in card (Supabase mode). A Google account on no list is refused when it signs up (Auth hook) and comes back
// here with an error; an account that exists (e.g. an IB student) but is not on the IGCSE list is caught by is_igcse_member.
function urlAuthError() {
  const qs = new URLSearchParams(location.search), hs = new URLSearchParams(location.hash.slice(1));
  const d = qs.get("error_description") || hs.get("error_description") || qs.get("error") || hs.get("error");
  if (d) history.replaceState(null, "", location.pathname);
  return d ? d.replace(/\+/g, " ") : "";
}
async function signOut() {
  if (typeof caches !== "undefined") await caches.delete(CACHE).catch(() => {});
  if (SB) await SB.auth.signOut().catch(() => {});
  location.replace(location.pathname);
}
async function signInCard() {
  const card = $("connect"), msg = $("c-msg");
  $("c-github").hidden = true; $("c-signin").hidden = false;
  if (!SB) { card.hidden = false; msg.textContent = "The sign-in library did not load. Check your connection and reload the page."; return new Promise(() => {}); }
  const err = urlAuthError();
  const { data } = await SB.auth.getSession().catch(() => ({ data: {} }));
  sbSession = data && data.session;
  if (sbSession) {
    const [mem, tea] = await Promise.all(["is_igcse_member", "is_teacher"].map((f) => SB.rpc(f).then((r) => r.data, () => null)));
    const u = sbSession.user || {}, md = u.user_metadata || {};
    me.email = u.email || ""; me.name = md.full_name || md.name || ""; me.teacher = !!tea; me.id = u.id;
    if (mem) { SB.from("profiles").update({ last_seen: new Date().toISOString() }).eq("user_id", u.id).then(() => {}, () => {}); return; }
    card.hidden = false; $("c-google").hidden = true; $("c-out").hidden = false;
    msg.textContent = `${me.email} is not on the list for this app. Ask your teacher to add it, or sign out and use another Google account.`;
    $("c-out").onclick = signOut;
    return new Promise(() => {});
  }
  card.hidden = false;
  if (err) msg.textContent = /not invited|signups? not allowed|signup/i.test(err) ? "This Google account is not invited. Ask your teacher to add it, then sign in again." : "Sign-in failed: " + err;
  $("c-google").onclick = async () => {
    msg.textContent = "Opening Google…";
    const { error } = await SB.auth.signInWithOAuth({ provider: "google", options: { redirectTo: location.origin + location.pathname } });
    if (error) msg.textContent = "Sign-in failed: " + error.message;
  };
  return new Promise(() => {}); // the page reloads after Google
}
async function connectCard() { // returns when connected (local mode: immediately)
  if (SBMODE) return signInCard();
  if (!REMOTE || getToken()) return;
  const card = $("connect"); card.hidden = false;
  await new Promise((done) => {
    $("c-test").onclick = async () => {
      const t = $("c-token").value.trim(), msg = $("c-msg");
      if (!t) { msg.textContent = "Paste your token first."; return; }
      msg.textContent = "Testing…";
      try {
        const res = await fetch(apiUrl("data/topics.json"), { headers: { Authorization: "Bearer " + t, Accept: "application/vnd.github.raw+json" } });
        if (!res.ok) { msg.textContent = explain(res.status, res); return; }
        try { localStorage.setItem(TKEY, t); } catch {}
        $("c-token").value = ""; card.hidden = true; done();
      } catch { msg.textContent = "Network error while contacting GitHub."; }
    };
  });
}

// ---- courses, papers, topics ----
// Core and Extended (0580) share topic and subtopic ids ("M"); Additional Maths (0606) has its own list ("A").
// Filter values are "<group>:<id>" so the two lists never mix.
const COURSES = ["Core", "Extended", "Additional"];
const PAPERS = { Core: [1, 3], Extended: [2, 4], Additional: [1, 2], "": [1, 2, 3, 4] };
const SESSION = { Mar: "Mar", Jun: "Jun", Nov: "Nov", Spec: "Specimen" };
const group = (course) => (course === "Additional" ? "A" : "M");
const qKey = (q, id) => `${group(q.course)}:${id}`;
const findSub = (course, id) => {
  for (const t of topics[course] || []) for (const s of t.subtopics) if (s.id === id) return s;
  return null;
};
const subName = (course, id) => (findSub(course, id) || {}).name || null;
const topicName = (course, id) => ((topics[course] || []).find((t) => t.id === id) || {}).name || null;
const subOptions = (q) => { // subtopics a question may use: its course's list (Core has no Extended-only items)
  const t = (topics[q.course] || []).find((x) => x.id === (q._topic || q.topic));
  return t ? t.subtopics : [];
};
function applyOverride(q) {
  if (!q.orig) q.orig = { topic: q.topic, subtopic: q.subtopic, extra: q.extra || [], difficulty: q.difficulty, reviewed: !!q.reviewed };
  const o = overrides[q.id];
  q.topic = q.orig.topic; q.subtopic = q.orig.subtopic; q.extra = q.orig.extra; q.difficulty = q.orig.difficulty;
  q.reviewed = q.orig.reviewed; q.edited = false;
  if (o) {
    if (o.topic) { q.topic = o.topic; q.subtopic = o.subtopic; q.extra = o.extra || []; q.difficulty = o.difficulty; q.edited = true; }
    if (o.reviewed) q.reviewed = true;
  }
  q.topic_name = topicName(q.course, q.topic); q.subtopic_name = subName(q.course, q.subtopic);
}

// Difficulty is stored 1-5 in the data; the app shows three levels.
const TIER_NAMES = ["", "Easy", "Medium", "Hard"];
const tier = (d) => (d == null ? 0 : d <= 2 ? 1 : d === 3 ? 2 : 3);
const tierToDiff = (t, cur) => (tier(cur) === t ? cur : [null, 2, 3, 4][t]);  // keep the stored value when the level is unchanged
const tierPill = (q) => (q.difficulty ? `<span class="tier t${tier(q.difficulty)}">${TIER_NAMES[tier(q.difficulty)]}</span>` : "");
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const label = (q) => `${q.year} ${SESSION[q.month] || q.month} ${q.course} P${q.paper}${q.variant ? " V" + q.variant : ""} Q${q.q}`;
const NOT_SORTED = "Not sorted into a topic yet";
const isMarked = (q) => !!flags[q.id];
const isNarrow = () => window.matchMedia("(max-width: 800px)").matches;
const typing = (e) => /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName);

function setOptions(sel, html, values, keep = "") {
  const prev = sel.value;
  sel.innerHTML = '<option value="">All</option>' + html;
  sel.value = values.includes(prev) ? prev : keep;
}
function fillSelect(sel, items, keep = "") {
  setOptions(sel, items.map(([v, t]) => `<option value="${v}">${esc(t)}</option>`).join(""), items.map(([v]) => v), keep);
}
const fillPapers = (sel, course) => fillSelect(sel, PAPERS[course || ""].map((p) => [String(p), `Paper ${p}`]));

// The list/viewer panels: on a wide screen the list collapses to the left; on a phone it swaps with the viewer.
function placePanel(split) { // phone: the open list is a box under the toolbar that never covers the whole screen
  const side = split.querySelector(".side"), bar = split.querySelector(".toolbar");
  if (!isNarrow() || !split.classList.contains("list-open") || !bar) { side.style.top = side.style.maxHeight = ""; return; }
  let r = bar.getBoundingClientRect();
  if (r.top > innerHeight * 0.45) { bar.scrollIntoView({ block: "start" }); r = bar.getBoundingClientRect(); }
  side.style.top = r.bottom + 4 + "px";
  side.style.maxHeight = Math.max(160, Math.min(innerHeight * 0.5, innerHeight - r.bottom - 16)) + "px";
}
function openList(split, open) { split.classList.toggle(isNarrow() ? "list-open" : "collapsed", isNarrow() ? open : !open); placePanel(split); }
function toggleList(split) { openList(split, isNarrow() ? !split.classList.contains("list-open") : split.classList.contains("collapsed")); }
function showViewer(split) { split.classList.remove("list-open"); placePanel(split); window.scrollTo(0, 0); }
function setPosition(bar, labelEl, idx, n, fallback) { // "3 / 12" and a thin progress line under the toolbar
  labelEl.textContent = idx >= 0 ? `${idx + 1} / ${n}` : fallback;
  bar.style.width = idx >= 0 && n ? `${(100 * (idx + 1)) / n}%` : "0";
}
document.addEventListener("pointerdown", (e) => { // tap outside the open list box closes it
  for (const sp of document.querySelectorAll(".split.list-open")) {
    if (isNarrow() && !e.target.closest(".side") && !e.target.closest("#list-toggle, #r-list-toggle")) { sp.classList.remove("list-open"); placePanel(sp); }
  }
});
for (const ev of ["scroll", "resize"]) window.addEventListener(ev, () => document.querySelectorAll(".split.list-open").forEach(placePanel), { passive: true });

// ---------------- practice: filters ----------------
const FILTER_IDS = ["f-course", "f-topic", "f-subtopic", "f-paper", "f-video", "f-diff", "f-year", "f-month", "f-status", "f-var"];

// Topic and subtopic lists follow the course. With no course chosen, Mathematics (Extended names, which include
// everything Core has) and Additional Maths are listed as two groups.
function topicGroups(course) {
  if (course) return [[null, group(course), topics[course]]];
  return [["Mathematics (Core and Extended)", "M", topics.Extended], ["Additional Maths", "A", topics.Additional]];
}
function refreshTopicFilters() {
  const course = $("f-course").value, values = [];
  const html = topicGroups(course).map(([title, g, list]) => {
    const opts = list.map((t) => { values.push(`${g}:${t.id}`); return `<option value="${g}:${t.id}">${t.id}. ${esc(t.name)}</option>`; }).join("");
    return title ? `<optgroup label="${esc(title)}">${opts}</optgroup>` : opts;
  }).join("");
  setOptions($("f-topic"), html, values);
  fillPapers($("f-paper"), course);
  refreshSubtopics();
}
function refreshSubtopics() {
  const course = $("f-course").value, [g, tid] = $("f-topic").value.split(":");
  const list = course ? topics[course] : g === "A" ? topics.Additional : topics.Extended;
  const subs = tid ? list.filter((t) => t.id === tid).flatMap((t) => t.subtopics) : [];
  fillSelect($("f-subtopic"), subs.map((s) => [`${g}:${s.id}`, `${s.num || s.id} ${s.name}${s.ext_only && !course ? " (Extended only)" : ""}`]));
}

// The controls only edit a draft. The list is built from `applied`, which changes only when "Show questions" is pressed,
// so the list on screen always matches the filters it says it was built from.
const EMPTY_F = { course: "", paper: "", topic: "", sub: "", diff: 0, year: "", month: "", variant: "", qnum: "", marked: false, status: "", video: "" };
let applied = null, appliedText = "";  // null until the first "Show questions"
const readDraft = () => ({
  course: $("f-course").value, paper: $("f-paper").value,
  topic: $("f-topic").value, sub: $("f-subtopic").value, diff: +$("f-diff").value,
  year: $("f-year").value, month: $("f-month").value, variant: $("f-var").value, qnum: $("f-qnum").value,
  marked: $("f-marked").checked, status: $("f-status").value, video: $("f-video").value,
});
const matcher = (f) => (q) =>
  (!f.course || q.course === f.course) && (!f.paper || String(q.paper) === f.paper) &&
  (!f.year || String(q.year) === f.year) && (!f.month || q.month === f.month) &&
  (!f.variant || String(q.variant) === f.variant) && (!f.qnum || String(q.q) === f.qnum) &&
  (!f.topic || (q.topic && qKey(q, q.topic) === f.topic)) && (!f.sub || (q.subtopic && qKey(q, q.subtopic) === f.sub)) &&
  (!f.diff || tier(q.difficulty) === f.diff) && (!f.marked || isMarked(q)) && (!f.status || statusIs(q, f.status)) && (!f.video || vHas(q));
const filtered = () => (sess ? sess.ids.map((id) => QBYID.get(id)).filter(Boolean) : applied ? questions.filter(matcher(applied)) : []);
function draftText() {
  const parts = FILTER_IDS.filter((id) => $(id).value).map((id) => $(id).selectedOptions[0].text);
  if ($("f-qnum").value) parts.push("Q" + $("f-qnum").value);
  if ($("f-marked").checked) parts.push("⚑ only");
  return parts.length ? parts.join(" · ") : "All questions";
}
function updateDraftUI() { // live count on the button + a line saying which filters the list shows
  const f = readDraft(), n = questions.filter(matcher(f)).length, b = $("apply");
  b.disabled = n === 0;
  b.textContent = n ? `Show ${n} question${n === 1 ? "" : "s"}` : "No questions match";
  const pending = JSON.stringify(f) !== JSON.stringify(applied || EMPTY_F), el = $("fb-summary");
  const mark = pending ? '<span class="pending">Not applied yet</span> · ' : "";  // first, so a phone's truncated line still shows it
  if (applied) el.innerHTML = `${mark}Showing: ${esc(appliedText)} — ${shown.length}`;
  else el.innerHTML = pending ? `${mark}press “Show”` : "Choose filters, then press “Show”.";
}
function setFiltersOpen(o) { $("filterbar").classList.toggle("open", o); $("fb-toggle").setAttribute("aria-expanded", String(o)); $("fb-toggle").innerHTML = o ? "Filters &#9652;" : "Filters &#9662;"; }
function clearViewer() {
  current = null; $("question").hidden = true; $("empty").hidden = false; $("now").textContent = "";
  setImage($("q-img"), null); setImage($("ms-img"), null); showMs(false); updateMarkUI();
}
function applyFilters({ first = false } = {}) {
  if (sess) { sess = null; $("practice").classList.remove("in-set"); $("sessbar").hidden = true; }
  applied = readDraft(); appliedText = draftText();
  clearViewer();  // the previous question belongs to the previous filters
  renderList(true);
  setFiltersOpen(false);
  if (first && shown.length) { openQuestion(shown[0]); return; }
  if (isNarrow()) requestAnimationFrame(() => openList($("p-body"), true)); else $("p-body").classList.remove("collapsed");
}
function resetFilterControls() {
  for (const id of FILTER_IDS) $(id).value = "";
  $("f-qnum").value = ""; $("f-marked").checked = false;
  refreshTopicFilters();
}
function clearAll() { // back to the state when Practice is first opened
  resetFilterControls();
  applied = null; appliedText = "";
  clearViewer();
  if (isNarrow()) { openList($("p-body"), false); setFiltersOpen(true); }
  renderList(true);
}

function renderList(reset) {
  shown = filtered();
  if (reset) listLimit = PAGE;
  const n = shown.length, idx = shown.findIndex((q) => current && q.id === current.id);
  $("count").textContent = !applied ? "No list yet" : `${n} question${n === 1 ? "" : "s"}` + (idx >= 0 ? ` · ${n - idx - 1} left after this one` : "");
  setPosition($("pos-bar"), $("list-label"), idx, n, applied ? `List (${n})` : "List");
  const rows = shown.slice(0, listLimit).map((q, i) =>
    `<li data-i="${i}" class="${current && current.id === q.id ? "sel" : ""}"><span class="r">${isMarked(q) ? '<span class="flag">⚑</span>' : ""}${q.marks}m</span>` +
    `${rdot(q)}${label(q)}<br><small>${q.subtopic ? esc(q.title || q.subtopic_name) : NOT_SORTED}${q.difficulty ? " · " + TIER_NAMES[tier(q.difficulty)] : ""}</small></li>`);
  if (n > listLimit) rows.push(`<li class="more" data-more>Show ${Math.min(PAGE, n - listLimit)} more (${n - listLimit} left)</li>`);
  $("list").innerHTML = rows.join("") || `<li class="muted">${applied ? "No questions match these filters." : "Choose filters above, then press “Show”."}</li>`;
  if (!current) $("empty").textContent = !applied ? "Choose filters above, then press “Show” to get a list of questions." : n ? `${n} question${n === 1 ? "" : "s"} found — pick one from the list.` : "No questions match these filters — loosen a filter and press “Show” again.";
  updateDraftUI();
  const sel = $("list").querySelector("li.sel"); if (sel) sel.scrollIntoView({ block: "nearest" });
}

function openQuestion(q) {
  current = q;
  $("sess-done").hidden = true;
  $("empty").hidden = true; $("question").hidden = false;
  setImage($("q-img"), q.img); setImage($("ms-img"), q.ms_img); setupVideo(q); showMs(false);
  const nx = shown[shown.findIndex((x) => x.id === q.id) + 1]; if (nx) prefetch([nx.img]);
  $("meta").innerHTML = `<b>${label(q)}</b> <span>${q.marks} mark${q.marks === 1 ? "" : "s"}</span>` +
    (q.topic_name ? ` <span>${esc(q.topic_name)} › ${esc(q.subtopic_name)}</span> ${tierPill(q)}` : ` <span>${NOT_SORTED}</span>`) +
    (q.edited ? ' <span class="badge edited">edited</span>' : "") + (SBMODE ? lastResult(q) : "");
  setupRate(q);
  $("now").innerHTML = `<b>${label(q)}</b> · ${esc(q.subtopic_name || NOT_SORTED)}${q.difficulty ? " · " + TIER_NAMES[tier(q.difficulty)] : ""}`;
  updateMarkUI();
  renderList(); renderSess();
  $("viewer").scrollTop = 0;
  showViewer($("p-body"));
}
function step(d) {
  if (!shown.length) return;
  const i = shown.findIndex((q) => current && q.id === current.id);
  if (sess && d > 0 && i === shown.length - 1) { finishSet(); return; }
  openQuestion(shown[i < 0 ? (d > 0 ? 0 : shown.length - 1) : (i + d + shown.length) % shown.length]);
}

// The mark scheme sits next to the question (below it on a phone). Mark scheme and Video are tabs: one open at a time;
// while both are closed a short "try the question first" box shows.
function closeOthers(keep) {
  if (keep !== "ms" && !$("ms-img").hidden) showMs(false);
  if (keep !== "vid" && !$("vid-panel").hidden) toggleVideo();
}
function showMs(on) {
  const none = !current || !current.ms_img;
  if (on) closeOthers("ms");
  $("ms-img").hidden = !on || none;
  $("ms-note").textContent = on && current && current.ms_note ? current.ms_note : ""; $("ms-note").hidden = !$("ms-note").textContent;
  $("toggle-ms").classList.toggle("on", !!on);
  updateCover();
}
function updateCover() {
  const none = !current || !current.ms_img, msOpen = !$("toggle-ms") || $("toggle-ms").classList.contains("on");
  $("ms-cover").innerHTML = none && msOpen ? esc((current && current.ms_note) || "No mark scheme for this question.") : "Try the question first, then open the <b>Mark scheme</b>.";
  $("ms-cover").hidden = !$("vid-panel").hidden || (!$("ms-img").hidden && !none);
}

// ---- video explanation (data/videos/<year>-<course>.js, loaded on demand; one script per question; the question image is highlighted, a board shows the maths) ----
const VLKEY = "igcse.video";
const vPref = () => { try { return JSON.parse(localStorage.getItem(VLKEY)) || {}; } catch { return {}; } };
const vSave = () => { try { localStorage.setItem(VLKEY, JSON.stringify({ lang: $("vid-lang").value, sub: $("vid-sub").value, rate: $("vid-rate").value, voice: $("vid-voice").checked })); } catch {} };
// Pausable timers: pausing freezes them (and the pen animations and the voice) so playback continues exactly where it stopped.
let vTimers = new Map(), vTid = 0, vPaused = false, vSpeech = null, vFrozen = [];
function vAfter(fn, ms) {
  const id = ++vTid, t = { fn, due: performance.now() + ms, left: ms, h: null }; vTimers.set(id, t);
  if (!vPaused) t.h = setTimeout(() => { vTimers.delete(id); fn(); }, ms);
  return id;
}
function vCancel(id) { const t = vTimers.get(id); if (t) { clearTimeout(t.h); vTimers.delete(id); } }
function vCancelAll() { for (const t of vTimers.values()) clearTimeout(t.h); vTimers.clear(); }
function vPause() {
  vPaused = true; const now = performance.now();
  for (const t of vTimers.values()) { clearTimeout(t.h); t.left = Math.max(0, t.due - now); }
  vFrozen = document.getAnimations().filter((a) => { const el = a.effect && a.effect.target; return a.playState === "running" && el && el.closest && el.closest("#vid-panel, #qwrap"); });
  vFrozen.forEach((a) => a.pause());
  if (vSpeech) vSpeech.pause();
  vSetPlay(false);
}
function vResume() {
  vPaused = false; const now = performance.now();
  for (const [id, t] of vTimers) { t.due = now + t.left; t.h = setTimeout(() => { vTimers.delete(id); t.fn(); }, t.left); }
  vFrozen.forEach((a) => a.play()); vFrozen = [];
  if (vSpeech) vSpeech.resume();
  vSetPlay(true);
}
let vInkT = [], vFlat = [], vScript = null, vTok = 0, vPlaying = false, vPos = { s: 0, i: 0 }, vTimer = null, vVoices = [];
const vOf = (q) => (window.IGCSE_VIDEOS && q && window.IGCSE_VIDEOS[q.id]) || null;
// Scripts live in one file per exam year and course (data/videos/<year>-<course>.js, e.g. 2024-Additional.js); only the
// id list data/videos/index.js is loaded with the page. A script file is added as a <script> (works from file://) on the
// first "Watch video" of that year and course. vFileState[key] = array of waiting callbacks while loading, true when loaded.
const vFileState = {};
const vHas = (q) => !!(vOf(q) || (q && window.IGCSE_VIDEO_IDS && window.IGCSE_VIDEO_IDS.includes(q.id)));
const vFileOf = (id) => { const p = id.split("-"); return `${p[0]}-${p[2]}`; };
function vLoadFile(id, done) {
  const key = vFileOf(id), st = vFileState[key];
  if (window.IGCSE_VIDEOS && window.IGCSE_VIDEOS[id]) return done(true);
  if (st === true) return done(false);
  if (Array.isArray(st)) { st.push(done); return; }
  const wait = vFileState[key] = [done];
  const finish = (ok) => { vFileState[key] = ok ? true : undefined; wait.forEach((f) => f(ok && !!(window.IGCSE_VIDEOS && window.IGCSE_VIDEOS[id]))); };
  if (REMOTE) { vRemoteScript(`data/videos/${key}.js`).then(() => finish(true), () => finish(false)); return; }
  const el = document.createElement("script");
  el.src = `data/videos/${key}.js`; el.onload = () => finish(true); el.onerror = () => { el.remove(); finish(false); };
  document.head.appendChild(el);
}
// Link mode: the scripts stay in the private repo (never in the public shell); the id list and the year-course files are
// fetched with the reader's token like the images and run as a blob <script>.
function vRemoteScript(rel) {
  return loadAsset(rel, true).then((b) => new Promise((ok, fail) => {
    const u = URL.createObjectURL(new Blob([b], { type: "text/javascript" })), el = document.createElement("script");
    el.src = u; el.onload = () => { URL.revokeObjectURL(u); ok(); }; el.onerror = () => { URL.revokeObjectURL(u); el.remove(); fail(); };
    document.head.appendChild(el);
  }));
}
function vLoadIndex() {
  if (!REMOTE || window.IGCSE_VIDEO_IDS || !connected()) return;
  vRemoteScript("data/videos/index.js").then(() => { if (vCurQ && !vScript) $("toggle-vid").hidden = !vHas(vCurQ); }).catch(() => {});
}
let vCurQ = null;
function setupVideo(q) {
  vCurQ = q; vStop(); vScript = vOf(q); vBuild();
  const btn = $("toggle-vid"); btn.hidden = !vHas(q); btn.disabled = false; btn.textContent = "Video"; btn.classList.remove("on");
  $("vid-panel").hidden = true; $("panes").classList.remove("vid-on"); document.body.classList.remove("vid-open"); vClearHl(); vInkClear(); updateCover();
}
function toggleVideo() {
  if (!vScript) {
    const q = vCurQ, btn = $("toggle-vid");
    if (!vHas(q) || btn.disabled) return;
    btn.disabled = true; btn.textContent = "Loading video…";
    vLoadFile(q.id, (ok) => {
      if (vCurQ !== q) return; // another question was opened meanwhile
      btn.disabled = false; vScript = vOf(q);
      if (!ok || !vScript) { btn.textContent = "Video could not be loaded"; return; }
      vBuild(); btn.textContent = "Video"; toggleVideo();
    });
    return;
  }
  const show = $("vid-panel").hidden;
  if (show) closeOthers("vid");
  $("vid-panel").hidden = !show;
  $("toggle-vid").classList.toggle("on", show);
  document.body.classList.toggle("vid-open", show); // phones: the bottom bar steps aside while the video plays
  $("panes").classList.toggle("vid-on", show); if (!show) $("qscroll").scrollTop = 0; else vFitQ(true); // the question stays on screen next to (phone: above) the board
  updateCover();
  if (show) { vPos = { s: 0, i: 0 }; vRender(0, 0); vSetPlay(false); vSceneLabel(); } else { vStop(); vClearHl(); vInkClear(); }
}
function vInitVoices() { if (window.speechSynthesis) vVoices = speechSynthesis.getVoices(); }
// Phones (iOS Safari above all) allow speech only when the first speak() runs inside the tap itself, and often give an
// empty voice list at first: vUnlockSpeech() speaks a silent utterance during the tap that starts playing, vVoice() asks
// for the list again, and the first sentence waits up to 1 s for it; with still no list only subtitles are shown.
const vBadVoices = new Set(); // voices that failed on this device (Android: a network voice may fail): skipped from then on
let vSpeechUnlocked = false, vVoicesWaited = false; // vVoicesWaited: waited once (up to 1 s) for the list
// Some phone browsers (Android) never list their voices but still speak with the system voice when only the language is
// set: then a "default voice" (no u.voice) is tried; if it does not start within 3 s or fails, only subtitles are shown.
const vDefaultBad = {};
function vDefaultVoice(lang) { return vDefaultBad[lang] ? null : { def: true, name: "", lang: lang === "ko" ? "ko-KR" : "en-US" }; }
function vUnlockSpeech() {
  if (vSpeechUnlocked || !window.speechSynthesis) return;
  try { const u = new SpeechSynthesisUtterance(" "); u.volume = 0; speechSynthesis.speak(u); vSpeechUnlocked = true; } catch {}
}
function vVoice(lang) {
  if (!vVoices.length) vInitVoices();
  const pre = lang === "ko" ? ["ko"] : ["en-US", "en-GB", "en"];
  for (const p of pre) { const v = vVoices.filter((x) => x.lang && x.lang.replace("_", "-").startsWith(p) && !vBadVoices.has(x.name)); if (v.length) return v.find((x) => !x.localService) || v[0]; }
  return null;
}
function vBuild() { // flat list of (scene, sentence) positions + chips
  vFlat = []; if (!vScript) return;
  vScript.scenes.forEach((sc, s) => sc.sentences.forEach((_, i) => vFlat.push({ s, i })));
  $("vid-seek").max = Math.max(0, vFlat.length - 1); $("vid-seek").value = 0;
  $("vid-chips").innerHTML = vScript.scenes.map((sc, s) => sc.chip ? `<button type="button" data-s="${s}"></button>` : "").join("");
  const first = []; vScript.scenes.forEach((_, s) => first.push(vFlat.findIndex((p) => p.s === s)));
  $("vid-ticks").innerHTML = first.slice(1).map((k) => `<i style="left:${vFlat.length > 1 ? (k / (vFlat.length - 1)) * 100 : 0}%"></i>`).join("");
  $("vid-chips").querySelectorAll("button").forEach((b) => (b.onclick = () => vSeekTo(+b.dataset.s, 0)));
}
function vIdx() { return vFlat.findIndex((p) => p.s === vPos.s && p.i === vPos.i); }
function vSeekTo(s, i) {
  const was = vPlaying; vStop(); vPos = { s, i }; vRender(s, i); vSceneLabel(); if (was) vRun();
}
const vLang = () => $("vid-lang").value;
const vSubLang = () => { const s = $("vid-sub").value; return s === "same" ? vLang() : s; };
function vShowCap(sent) {
  const sl = vSubLang(), cap = $("vid-cap");
  cap.classList.toggle("off", sl === "off");
  cap.textContent = sent ? (sent[sl === "off" ? vLang() : sl] || sent.en || "") : "";
}
function vClearHl() { $("vid-hl").hidden = true; vHlNow = null; }
function vBarH() { const t = $("random") && $("random").closest(".toolbar"); return t ? t.getBoundingClientRect().height : 0; } // sticky toolbar of the practice view
function vFitQ(open) { // size the question box: it stays on screen (sticky under the toolbar) next to / above the board
  const pn = $("panes"); if (!pn.classList.contains("vid-on")) return;
  const top = Math.round(vBarH()) + 4, phone = innerWidth <= 800, h3 = pn.querySelector(".pane h3"), hh = h3 ? h3.getBoundingClientRect().height + 6 : 0;
  pn.style.setProperty("--qtop", top + "px");
  if (open && !phone) { const y = pn.getBoundingClientRect().top + scrollY - top; if (scrollY < y) window.scrollTo(0, y); } // desktop: question and board start at the top together
  const qt = Math.max(pn.getBoundingClientRect().top, top); // where the question box starts on screen (the page may not scroll far enough)
  pn.style.setProperty("--qmax", Math.max(200, phone ? Math.round(innerHeight * 0.38) : Math.round(innerHeight - qt - hh - 12)) + "px");
  const p1 = pn.querySelector(".pane"); pn.style.setProperty("--vtop", (phone && p1 ? top + Math.round(p1.getBoundingClientRect().height) : top) + "px"); // the part header stays visible under the question box
}
addEventListener("resize", () => vFitQ()); addEventListener("scroll", () => vFitQ(), { passive: true });
let vHlNow = null; // image rows of the highlight on screen
function vFocus(y0, y1, smooth, must) { // must = [m0, m1]: rows that have to be visible if y0..y1 does not fit // scroll the question box (not the page) so image rows y0..y1 are in view
  const sc = $("qscroll"), img = $("q-img"); if (!sc || !$("panes").classList.contains("vid-on") || sc.scrollHeight <= sc.clientHeight + 2) return;
  const bar = [...document.querySelectorAll(".toolbar")].map((e) => e.getBoundingClientRect()).filter((r) => r.height && r.top <= 0.5 && r.bottom > 0).reduce((m, r) => Math.max(m, r.bottom), 0); // sticky bar covering the top
  const R = sc.getBoundingClientRect(), off = Math.max(0, bar - R.top); // part of the box hidden above
  const k = $("qwrap").clientHeight / vH(), a = vY(y0) * k, b = vY(y1) * k, top = sc.scrollTop + off, vh = Math.max(80, Math.min(R.bottom, innerHeight) - Math.max(R.top, bar));
  if (must && b - a > vh - 30) return vFocus(must[0], must[1], smooth);
  if (a >= top + 8 && b <= top + vh - 8) return;
  const to = (b - a > vh - 40 ? a - 20 : a - Math.max(20, (vh - (b - a)) * 0.3)) - off;
  sc.scrollTo({ top: Math.max(0, to), behavior: smooth ? "smooth" : "auto" });
}
// IGCSE question images are already squeezed (tools/squeeze_images.py): no rows are hidden at display time, so script
// rows are image rows (vY = identity; the IB app maps rows past its hidden bands here).
function vY(y) { return y; }
function vH() { return vScript.size[1]; }
function vInkY(it) { // top and bottom image rows a pen mark covers
  if (it.box) return [it.box[1], it.box[1] + it.box[3]]; if (it.p) { const ys = it.p.filter((_, i) => i % 2); return [Math.min(...ys), Math.max(...ys)]; }
  if (it.y1 !== undefined) return [it.y1, it.y2]; const s = it.size || 24; return it.t === "math" ? [it.y, it.y + s * 2] : [it.y - s, it.y + 4];
}
function vHl(box, smooth) {
  const el = $("vid-hl");
  if (!box || box === "none") { el.hidden = true; vHlNow = null; return; }
  const W = vScript.size[0], H = vH(), [x, y, w, h] = box; vHlNow = [y, y + h]; vFocus(y, y + h, smooth);
  el.style.left = (x / W * 100) + "%"; el.style.top = (vY(y) / H * 100) + "%"; el.style.width = (w / W * 100) + "%"; el.style.height = ((vY(y + h) - vY(y)) / H * 100) + "%"; el.hidden = false;
}
// Teacher's pen on the question image: an SVG in image pixels. Items: line, ul (underline), circle (box), brace, right (angle mark), text.
const SVGNS = "http://www.w3.org/2000/svg";
function vInkClear() { vInkT.forEach(vCancel); vInkT = []; $("vid-ink").innerHTML = ""; }
function vInkEl(it) {
  const mk = (n, a) => { const e = document.createElementNS(SVGNS, n); for (const k in a) e.setAttribute(k, a[k]); return e; };
  const col = it.c || "#e03131";
  if (it.t === "math") { // real maths (KaTeX) written in pen colour
    const W = 700, fo = mk("foreignObject", { x: it.anchor === "end" ? it.x - W : it.x, y: it.y, width: W, height: (it.size || 22) * 4, class: "ink-math" });
    const d = document.createElementNS("http://www.w3.org/1999/xhtml", "div"); d.style.fontSize = (it.size || 22) + "px"; d.style.color = col;
    if (it.anchor === "end") d.style.cssFloat = "right";
    vKatex(it.tex, d, false); fo.appendChild(d); return fo;
  }
  if (it.t === "text") {
    const t = mk("text", { x: it.x, y: it.y, fill: col, "font-size": it.size || 26, class: "ink-text" + (it.anchor ? "" : ""), "text-anchor": it.anchor || "start" });
    t.textContent = it.s; return t;
  }
  let d = "";
  if (it.t === "line") { d = `M${it.p[0]},${it.p[1]}`; for (let i = 2; i + 1 < it.p.length; i += 2) d += ` L${it.p[i]},${it.p[i + 1]}`; } // p: 2 or more points (a polyline draws a curve by hand)
  else if (it.t === "ul") { const y = it.y; d = `M${it.x1},${y} Q${(it.x1 + it.x2) / 2},${y + 4} ${it.x2},${y - 1}`; }
  else if (it.t === "circle") { const [x, y, w, h] = it.box, cx = x + w / 2, cy = y + h / 2, rx = w / 2 + 6, ry = h / 2 + 6;
    d = `M${cx + rx},${cy} A${rx},${ry} 0 1 1 ${cx + rx - 1},${cy - 6}`; }
  else if (it.t === "brace") { const { x, y1, y2 } = it, s = it.side === "right" ? 1 : -1, m = (y1 + y2) / 2, w = 14 * s;
    d = `M${x},${y1} q${w},0 ${w},12 L${x + w},${m - 10} q0,10 ${w},10 q${-w},0 ${-w},10 L${x + w},${y2 - 12} q0,12 ${-w},12`; }
  else if (it.t === "right") { const { x, y } = it, s = it.size || 16, dx = it.dx || 1, dy = it.dy || 1; d = `M${x + s * dx},${y} L${x + s * dx},${y + s * dy} L${x},${y + s * dy}`; }
  const p = mk("path", { d, fill: "none", stroke: col, "stroke-width": it.w || 3.5, "stroke-linecap": "round", "stroke-linejoin": "round" });
  if (it.dash) p.setAttribute("stroke-dasharray", "9 7");
  return p;
}
function vInkDraw(it, animate) {
  const svg = $("vid-ink"), el = vInkEl(it); svg.appendChild(el);
  if (!animate || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  if (el.tagName === "path" && !it.dash) {
    const L = el.getTotalLength(); el.style.strokeDasharray = L; el.style.strokeDashoffset = L;
    el.animate([{ strokeDashoffset: L }, { strokeDashoffset: 0 }], { duration: Math.min(900, 250 + L * 1.2), fill: "forwards", easing: "ease-in-out" });
  } else if (el.tagName === "foreignObject") vWrite(el.firstChild);
  else el.animate([{ clipPath: "inset(-20% 100% -20% 0)", opacity: .3 }, { clipPath: "inset(-20% 0 -20% 0)", opacity: 1 }], { duration: 700, fill: "forwards", easing: "ease-out" });
}
// "Writing": the maths appears from left to right behind a moving pen.
function vWrite(el) {
  if (!el || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const w = el.getBoundingClientRect().width || 200, ms = Math.max(450, Math.min(1600, w * 5));
  el.animate([{ clipPath: "inset(-40% 100% -40% -4%)" }, { clipPath: "inset(-40% -4% -40% -4%)" }], { duration: ms, easing: "linear", fill: "forwards" });
  const pen = document.createElement("span"); pen.className = "pen"; pen.textContent = "\u270E"; el.appendChild(pen);
  pen.animate([{ left: "0%", opacity: 1 }, { left: "100%", opacity: 1, offset: .95 }, { left: "100%", opacity: 0 }], { duration: ms, easing: "linear", fill: "forwards" }).onfinish = () => pen.remove();
}
function vKatex(tex, el, display) {
  try { window.katex ? katex.render(tex, el, { throwOnError: false, displayMode: display, trust: false }) : (el.textContent = tex); } catch { el.textContent = tex; }
}
function vInkSize() { if (vScript) $("vid-ink").setAttribute("viewBox", `0 0 ${vScript.size[0]} ${vScript.size[1]}`); }
function vFit() { // a part with a lot of working: grow the board (up to a limit) so it still fits in two columns
  const bd = $("vid-board"); if (getComputedStyle(bd).columnCount === "auto") return;
  let h = bd.clientHeight;
  while (bd.scrollWidth > bd.clientWidth + 2 && h < 760) { h += 40; bd.style.height = h + "px"; }
}
function vReveal(el) { // keep the newest line in view inside the board only (never scrolls the page)
  vFit();
  const bd = $("vid-board"), b = bd.getBoundingClientRect(), r = el.getBoundingClientRect();
  if (r.right > b.right - 4) bd.scrollLeft += r.right - b.right + 12;
  if (getComputedStyle(bd).overflowY !== "hidden" && r.bottom > b.bottom - 4) bd.scrollTop += r.bottom - b.bottom + 12;
}
// GDC screen on the board (Paper 2 only): a graph (curves, asymptotes, shading, marked points) and/or command lines with results.
function vFn(s) { try { return new Function("x", "with (Math) { return (" + s + "); }"); } catch { return () => NaN; } }
function vGdc(g) {
  const d = document.createElement("div"); d.className = "ln " + (g.sketch ? "sketch" : "gdc");
  d.innerHTML = g.sketch ? `<div class="sk-top">${esc(g.title || "Sketch")}</div>` : `<div class="gdc-top"><span>Calculator</span><span>${esc(g.title || "")}</span></div>`;
  const scr = document.createElement("div"); scr.className = "gdc-scr"; d.appendChild(scr);
  if (g.plot) scr.appendChild(vPlot(g));
  for (const [inp, out] of g.lines || []) {
    const row = document.createElement("div"); row.className = "gdc-row";
    const a = document.createElement("span"); vKatex(inp, a, false); row.appendChild(a);
    if (out !== undefined) { const b = document.createElement("span"); b.className = "out"; vKatex(out, b, false); row.appendChild(b); }
    scr.appendChild(row);
  }
  return d;
}
function vPlot(g) {
  const W = 230, H = 140, [x0, x1] = g.x, [y0, y1] = g.y, mk = (n, a) => { const e = document.createElementNS(SVGNS, n); for (const k in a) e.setAttribute(k, a[k]); return e; };
  const X = (x) => ((x - x0) / (x1 - x0)) * W, Y = (y) => H - ((y - y0) / (y1 - y0)) * H;
  const svg = mk("svg", { viewBox: `0 0 ${W} ${H}`, class: "gdc-plot" });
  const clip = "gp" + Math.random().toString(36).slice(2, 8);
  const defs = mk("defs", {}); const cp = mk("clipPath", { id: clip }); cp.appendChild(mk("rect", { x: 0, y: 0, width: W, height: H })); defs.appendChild(cp); svg.appendChild(defs);
  const G = mk("g", { "clip-path": `url(#${clip})` }); svg.appendChild(G);
  if (g.shade) { // region between top and bottom from a to b
    const T = vFn(g.shade.top), B = vFn(g.shade.bot), pts = [], N = 60, { a, b } = g.shade;
    for (let i = 0; i <= N; i++) { const x = a + ((b - a) * i) / N; pts.push(`${X(x)},${Y(T(x))}`); }
    for (let i = N; i >= 0; i--) { const x = a + ((b - a) * i) / N; pts.push(`${X(x)},${Y(B(x))}`); }
    G.appendChild(mk("polygon", { points: pts.join(" "), fill: "rgba(224,49,49,.28)", stroke: "none" }));
  }
  if (y0 < 0 && y1 > 0) G.appendChild(mk("line", { x1: 0, x2: W, y1: Y(0), y2: Y(0), class: "ax" }));
  if (x0 < 0 && x1 > 0) G.appendChild(mk("line", { x1: X(0), x2: X(0), y1: 0, y2: H, class: "ax" }));
  for (const v of g.vl || []) G.appendChild(mk("line", { x1: X(v), x2: X(v), y1: 0, y2: H, class: "asy" }));
  for (const c of g.plot) {
    const F = vFn(c.f), N = 300; let d = "", prev = null;
    for (let i = 0; i <= N; i++) {
      const x = x0 + ((x1 - x0) * i) / N, y = F(x), sy = Y(y);
      const ok = isFinite(y) && sy > -H * 3 && sy < H * 4 && !(prev !== null && Math.abs(sy - prev) > H * 1.2);
      d += ok ? `${prev === null ? "M" : "L"}${X(x).toFixed(1)},${sy.toFixed(1)} ` : ""; prev = ok ? sy : null;
    }
    G.appendChild(mk("path", { d, fill: "none", stroke: c.c || "#1d3a8a", "stroke-width": c.w || 1.8, "stroke-dasharray": c.dash ? "4 3" : "none" }));
  }
  for (const p of g.pts || []) {
    G.appendChild(mk("circle", { cx: X(p.x), cy: Y(p.y), r: 3.2, fill: "#e03131" }));
    if (p.t) { const tx = mk("text", { x: X(p.x) + (p.dx ?? 5), y: Y(p.y) + (p.dy ?? -5), class: "gl", "text-anchor": p.anchor || "start" }); tx.textContent = p.t; G.appendChild(tx); }
  }
  for (const l of g.labels || []) { const tx = mk("text", { x: X(l.x), y: Y(l.y), class: "gl gl2", "text-anchor": l.anchor || "start" }); tx.textContent = l.t; G.appendChild(tx); }
  return svg;
}
function vTex(tex) { const d = document.createElement("div"); d.className = "ln" + (tex.startsWith("\\quad") ? " cont" : ""); vKatex(tex, d, true); return d; } // "\\quad..." = continuation of the line above: keep it in the same column
// Board items: a maths line, the given facts of a part in one row, a "sol)" label, or a numbered step.
function vBoardAdd(t, board) {
  if (typeof t === "string") return board.appendChild(vTex(t));
  if (t.given) {
    let row = [...board.querySelectorAll(".given")].pop();
    if (!row || row.dataset.part !== t.given) {
      row = document.createElement("div"); row.className = "ln given"; row.dataset.part = t.given;
      row.innerHTML = `<b class="glabel">${esc(t.given)}</b>`; board.appendChild(row);
    } else if (!t.find) row.appendChild(Object.assign(document.createElement("span"), { className: "gsep", textContent: "," }));
    const piece = document.createElement("span"); piece.className = "gpiece" + (t.find ? " find" : ""); vKatex(t.add, piece, false);
    return row.appendChild(piece);
  }
  if (t.gdc) return board.appendChild(vGdc(t.gdc));
  if (t.grow !== undefined) { // a working that grows step by step (long / synthetic division): replaces the previous growing line
    const el = vTex(t.grow); el.dataset.grow = "1";
    const last = [...board.children].reverse().find((e) => e.dataset && e.dataset.grow);
    if (last && !t.fresh) { last.replaceWith(el); return el; }
    return board.appendChild(el);
  }
  const d = document.createElement("div");
  if (t.label) { d.className = "ln lbl"; d.textContent = t.label; }
  else if (t.step) { d.className = "ln step"; d.innerHTML = `<b>Step ${esc(t.step)}</b> `; const s = document.createElement("span"); vKatex(t.tex || "", s, false); d.appendChild(s); }
  return board.appendChild(d);
}
function vApply(sent, board, animate) { // acts of one sentence: board lines + highlight + pen
  if (sent.clear) { board.innerHTML = ""; board.style.height = ""; }
  if (sent.inkclear) vInkClear();
  if (sent.ink) {
    if (!animate) sent.ink.forEach((it) => vInkDraw(it, false));
    else sent.ink.forEach((it, k) => vInkT.push(vAfter(() => vInkDraw(it, true), 300 + k * 900)));
  }
  if (sent.hl !== undefined) vHl(sent.hl, animate);
  if ((!sent.hl || sent.hl === "none") && sent.ink && sent.ink.length) { const ys = sent.ink.map(vInkY), m0 = Math.min(...ys.map((r) => r[0])), m1 = Math.max(...ys.map((r) => r[1])); // the new pen marks, together with the highlight if both fit
    if (vHlNow && !$("vid-hl").hidden) vFocus(Math.min(m0, vHlNow[0]), Math.max(m1, vHlNow[1]), animate, [m0, m1]); else vFocus(m0, m1, animate); }
  (sent.tex || []).forEach((t, k) => {
    if (!animate) { vBoardAdd(t, board); return; }
    vAfter(() => { board.querySelector(".empty")?.remove(); const el = vBoardAdd(t, board); vReveal(el); vWrite(el); }, 250 + k * 1300);
  });
}
function vRender(s, i) { $("vid-note").hidden = true; // rebuild the state just before sentence i of scene s, then show its caption
  const board = $("vid-board"); board.innerHTML = ""; board.style.height = ""; vHl("none"); vInkClear(); vInkSize();
  const sc = vScript.scenes;
  for (let a = 0; a <= s; a++) for (let b = 0; b < (a < s ? sc[a].sentences.length : i); b++) { const t = sc[a].sentences[b]; vApply(t, board); }
  board.querySelectorAll(".ln").forEach((n) => (n.style.animation = "none"));
  if (!board.children.length) board.innerHTML = '<div class="empty">Notes will appear here.</div>';
  vFit(); board.scrollTop = getComputedStyle(board).overflowY === "hidden" ? 0 : board.scrollHeight; board.scrollLeft = board.scrollWidth;
  vShowCap(sc[s].sentences[i]);
}
function vSceneLabel() {
  const L = vLang(), sc = vScript.scenes[vPos.s];
  $("vid-scene").textContent = `${vPos.s + 1} / ${vScript.scenes.length} · ${sc.name[L] || sc.name.en}`;
  $("vid-part").innerHTML = sc.part ? `<b>${esc(sc.part[L] || sc.part.en)}</b>` + (sc.pq ? ` <span>${esc(sc.pq[L] || sc.pq.en)}</span>` : "") : "";
  $("vid-part").dataset.part = sc.part ? sc.part.en : "";
  $("vid-chips").querySelectorAll("button").forEach((b) => {
    const k = vScript.scenes[+b.dataset.s], c = k.chip === true ? k.name : k.chip; b.textContent = c[L] || c.en;
    b.classList.toggle("on", +b.dataset.s === vPos.s); b.setAttribute("aria-current", +b.dataset.s === vPos.s ? "true" : "false");
  });
  const k = vIdx(); if (k >= 0) $("vid-seek").value = k;
}
function vSetPlay(on) { vPlaying = on; $("vid-play").innerHTML = on ? "&#10074;&#10074;" : "&#9654;"; $("vid-play").setAttribute("aria-label", on ? "Pause" : "Play"); }
function vStop() { vCancelAll(); vInkT = []; vFrozen = []; vPaused = false; vSpeech = null; vTok++; vPlaying = false; if (window.speechSynthesis) speechSynthesis.cancel(); if ($("vid-play")) vSetPlay(false); }
function vSleep(ms, tok) { return new Promise((res) => vAfter(res, ms)).then(() => tok === vTok); }
// What the voice actually reads: the "say" text if the script has one, otherwise the subtitle with maths symbols spelled out.
// Trig names are read in full (a browser voice reads "sec" as "second"); f′ is read "f prime".
const V_SAY = {
  en: [[/([²³])d([a-z])\b/g, "$1 d $2"], [/([²³⁴])(?=[A-Za-zθπ(])/g, "$1 "], [/(\d)([a-z])(?![a-z])/g, "$1 $2"], [/⁻¹/g, " inverse"], [/ = /g, " equals "], [/ \+ /g, " plus "], [/ < /g, " is less than "], [/ > /g, " is greater than "], [/\bwhere a\b/g, "where ay"], [/\^\(([^)]*)\)/g, " to the power $1,"], [/\^(\w+)/g, " to the $1"], [/\bcosec\b|\bcsc\b/g, "cosecant"], [/\bsec\b/g, "secant"], [/\bcot\b/g, "cotangent"], [/\barctan\b/g, "arc tangent"], [/\barcsin\b/g, "arc sine"], [/\barccos\b/g, "arc cosine"], [/\b([Ss])in(?=\b|[²³⁻(θπ\d])/g, "$1ine "], [/\b([Cc])os(?=\b|[²³⁻(θπ\d])/g, "$1osine "], [/\b([Tt])an(?=\b|[²³⁻(θπ\d])/g, "$1angent "], [/\barc tan\b/g, "arc tangent"], [/\bsines\b/g, "sines"], [/\bln\b/g, "l n"],
       [/′′|″/g, " double prime"], [/′/g, " prime"], [/([A-Za-z])'(?=\()/g, "$1 prime"], [/√\(/g, "root of ("], [/√/g, "root "], [/²/g, " squared"], [/³/g, " cubed"], [/⁴/g, " to the 4"], [/ⁿ⁻¹/g, " to the n minus 1"], [/ⁿ/g, " to the n"], [/ᵀ/g, " to the T"],
       [/×/g, " times "], [/÷/g, " divided by "], [/−/g, " minus "], [/≤/g, " at most "], [/≥/g, " at least "], [/≠/g, " is not "], [/→/g, " goes to "], [/∞/g, "infinity"],
       [/∫/g, " the integral of "], [/θ/g, "theta"], [/π/g, "pi"], [/ω/g, "omega"], [/λ/g, "lambda"], [/μ/g, "mu"], [/σ/g, "sigma"], [/\|([^|]+)\|/g, "the modulus of $1"], [/(\w)\/(\w)/g, "$1 over $2"], [/\s*\/\s*/g, " over "], [/[₀]/g, " nought"]],
  ko: [[/\^\(([^)]*)\)/g, "의 $1 제곱"], [/\^(\w+)/g, "의 $1 제곱"], [/\bcosec\b|\bcsc\b/g, "코시컨트"], [/\bsec\b/g, "시컨트"], [/\bcot\b/g, "코탄젠트"], [/\barctan\b/g, "아크탄젠트"], [/\barcsin\b/g, "아크사인"], [/\btan\b/g, "탄젠트"], [/\bsin\b/g, "사인"], [/\bcos\b/g, "코사인"], [/\bln\b/g, "로그"],
       [/′′|″/g, " 이계도함수"], [/′/g, " 프라임"], [/([A-Za-z])'(?=\()/g, "$1 프라임"], [/√/g, "루트 "], [/²/g, " 제곱"], [/³/g, " 세제곱"], [/×/g, " 곱하기 "], [/÷/g, " 나누기 "], [/−/g, " 마이너스 "], [/≤/g, " 이하 "], [/≥/g, " 이상 "], [/≠/g, " 아님 "], [/→/g, " 에서 "],
       [/∫/g, " 적분 "], [/θ/g, "세타"], [/π/g, "파이"], [/ω/g, "오메가"], [/λ/g, "람다"], [/μ/g, "뮤"], [/σ/g, "시그마"], [/\|([^|]+)\|/g, "절댓값 $1"], [/(\w)\/(\w)/g, "$1 나누기 $2"], [/\s*\/\s*/g, " 나누기 "]],
};
const V_LETTER = { b: "bee", c: "see", d: "dee", e: "ee", f: "eff", g: "gee", h: "aitch", j: "jay", k: "kay", l: "el", m: "em", n: "en", o: "oh", p: "pee", q: "cue", r: "ar", s: "ess", t: "tee", u: "you", v: "vee", w: "double you", x: "ex", y: "why", z: "zed" };
const V_MATHWORD = "over|plus|minus|times|equals|squared|cubed|to the|root|and|by|than|is|of|at|with|into";
function vSayText(sent, lang) {
  let t = (sent.say && sent.say[lang]) || sent[lang] || sent.en;
  for (const [re, by] of V_SAY[lang] || V_SAY.en) t = t.replace(re, by);
  if (lang !== "ko") {
    t = t.replace(/(^|[^A-Za-z'’])([b-hj-z])(?![A-Za-z'’])/g, (m, pre, l) => pre + V_LETTER[l]);
    t = t.replace(/\b([Pp]arts?) a\b/g, "$1 ay").replace(/\b(and) a\b(?= (to|show|find|write|use))/g, "$1 ay");
    // "a" as a variable (next to a maths word or a number), not the article
    t = t.replace(new RegExp(`\\b(${V_MATHWORD}|\\d+) a\\b(?= (${V_MATHWORD}|over|[,.]|$))|\\ba\\b(?= (over|plus|minus|times|equals|squared|cubed|to the)\\b)|\\b(over|plus|minus|times|equals|root) a\\b(?! (?!(over|plus|minus|times|equals|squared|cubed|to|and|is)\\b)[a-z]{2,})`, "g"),
      (m) => m.replace(/\ba$/, "ay").replace(/^a\b/, "ay"));
  }
  return t.replace(/\s+/g, " ").trim();
}
function vSpeak(sent, tok) { // resolves true when the sentence is finished and still current
  const lang = vLang(), rate = parseFloat($("vid-rate").value) || 1;
  const text = vSayText(sent, lang);
  const est = Math.max(1500, text.length * (lang === "ko" ? 170 : 62)) / rate;
  let voice = $("vid-voice").checked && window.speechSynthesis ? vVoice(lang) : null;
  if (!voice && $("vid-voice").checked && window.speechSynthesis && !vVoices.length && !vVoicesWaited) { // list not ready yet (phones)
    vVoicesWaited = true;
    return (async () => { for (let k = 0; k < 10 && !vVoices.length; k++) { if (!(await vSleep(100, tok))) return false; vInitVoices(); } return vSpeak(sent, tok); })();
  }
  if (!voice && $("vid-voice").checked && window.speechSynthesis) voice = vDefaultVoice(lang);
  $("vid-note").hidden = !($("vid-voice").checked && !voice);
  $("vid-note").textContent = $("vid-voice").checked && !voice ? `No ${lang === "ko" ? "Korean" : "English"} voice was found on this device, so only subtitles are shown.` : "";
  if (!voice) return vSleep(est, tok);
  // Pause = stop the voice at the current word; resume = speak again from that word (speechSynthesis.pause() is unreliable across voices).
  return new Promise((res) => {
    let done = false, from = 0, gen = 0, fb = 0, started = false, sw = 0;
    const fin = (ok) => { if (!done) { done = true; vCancel(fb); vCancel(sw); if (vSpeech === ctl) vSpeech = null; res(ok); } };
    const noVoice = () => { // no voice works: subtitles only, timed like speech
      gen++; speechSynthesis.cancel();
      $("vid-note").hidden = false; $("vid-note").textContent = `No working ${lang === "ko" ? "Korean" : "English"} voice on this device, so only subtitles are shown.`;
      vCancel(fb); fb = vAfter(() => fin(tok === vTok), est);
    };
    const say = (start) => {
      if (!voice) return; // no voice left: the subtitles timer finishes the sentence
      const my = ++gen, u = new SpeechSynthesisUtterance(text.slice(start)); if (!voice.def) u.voice = voice; u.lang = voice.lang; u.rate = rate;
      u.onstart = () => { started = true; vCancel(sw); };
      u.onboundary = (e) => { if (my === gen && e.name !== "sentence") from = start + e.charIndex; };
      u.onend = () => { if (my === gen) fin(tok === vTok); };
      u.onerror = (e) => {
        if (my !== gen) return;
        if (e.error === "interrupted" || e.error === "canceled") { fin(false); return; } // stopped by pause or a jump
        if (voice.def) vDefaultBad[lang] = true; else vBadVoices.add(voice.name); // the voice failed: try the next one, else subtitles only
        voice = vVoice(lang) || vDefaultVoice(lang);
        if (voice) { vAfter(() => { if (!done && tok === vTok) say(from); }, 60); return; }
        noVoice();
      };
      speechSynthesis.speak(u);
    };
    const ctl = { pause() { gen++; vCancel(sw); speechSynthesis.cancel(); }, resume() { vAfter(() => { if (!done && tok === vTok) say(from); }, 60); } };
    vSpeech = ctl;
    fb = vAfter(() => fin(tok === vTok), est * 1.8 + 2000); // some voices never fire onend
    vAfter(() => { if (tok === vTok) say(0); else fin(false); }, 60);
    if (voice.def) sw = vAfter(() => { if (!started && !done && tok === vTok) { vDefaultBad[lang] = true; noVoice(); } }, 3000); // silent: never started
  });
}
async function vRun() {
  const tok = ++vTok; vSetPlay(true);
  if (window.speechSynthesis) speechSynthesis.cancel();
  vUnlockSpeech(); // still inside the tap/key press that started playing
  const sc = vScript.scenes;
  for (let s = vPos.s; s < sc.length; s++) {
    for (let i = s === vPos.s ? vPos.i : 0; i < sc[s].sentences.length; i++) {
      if (tok !== vTok) return;
      vPos = { s, i }; vSceneLabel();
      const sent = sc[s].sentences[i];
      if (i === 0 && s !== 0 && sent.clear === undefined) { /* keep the board across scenes unless asked to clear */ }
      vApply(sent, $("vid-board"), true); $("vid-board").querySelector(".empty")?.remove(); vShowCap(sent);

      if (!(await vSpeak(sent, tok))) return;
      if (sent.wait) {
        const cap = $("vid-cap");
        for (let t = sent.wait; t > 0; t--) { cap.textContent = (vSubLang() === "ko" ? "직접 풀어 보세요… " : "Try it yourself… ") + t; if (!(await vSleep(1000, tok))) return; }
        vShowCap(sent);
      }
    }
  }
  if (tok === vTok) { vSetPlay(false); vPos = { s: 0, i: 0 }; vRender(0, 0); vSceneLabel(); }
}
function vToggle() { if (vPaused) vResume(); else if (vPlaying) vPause(); else vRun(); }
function vJump(d) {
  const was = vPlaying; vStop();
  const n = vScript.scenes.length; vPos = { s: Math.min(n - 1, Math.max(0, vPos.s + d)), i: 0 };
  vRender(vPos.s, 0); vSceneLabel(); if (was) vRun();
}
function vStep(d) { // one sentence back / forward
  if (!vFlat.length) return;
  const k = Math.min(vFlat.length - 1, Math.max(0, vIdx() + d)), p = vFlat[k]; vSeekTo(p.s, p.i);
}
let vLastSub = "same";
function vCcUI() { const on = $("vid-sub").value !== "off"; $("vid-cc").setAttribute("aria-pressed", String(on)); $("vid-cc").classList.toggle("off", !on); }
function vCc() {
  const s = $("vid-sub");
  if (s.value === "off") s.value = vLastSub || "same"; else { vLastSub = s.value; s.value = "off"; }
  s.onchange();
}
function vKeys(e) { // while the video is open: Space, arrows and C control the video, not the question list
  if ($("vid-panel").hidden || $("practice").hidden || e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target, tag = t && t.tagName;
  if ((tag === "INPUT" && t.type !== "range" && t.type !== "checkbox") || tag === "TEXTAREA" || tag === "SELECT" || (t && t.isContentEditable)) return;
  const k = e.key;
  if (k === " " || k === "Spacebar") vToggle();
  else if (k === "ArrowRight") vStep(1);
  else if (k === "ArrowLeft") vStep(-1);
  else if (k === "c" || k === "C") vCc();
  else return;
  e.preventDefault(); e.stopPropagation();
}
function initVideoUI() {
  const p = vPref();
  if (p.lang) $("vid-lang").value = p.lang; else $("vid-lang").value = (navigator.language || "").startsWith("ko") ? "ko" : "en";
  if (p.sub) $("vid-sub").value = p.sub; vCcUI(); if (p.rate) $("vid-rate").value = p.rate; if (p.voice === false) $("vid-voice").checked = false;
  vInitVoices(); if (window.speechSynthesis) speechSynthesis.onvoiceschanged = vInitVoices;
  $("toggle-vid").onclick = toggleVideo; $("vid-play").onclick = () => { vToggle(); $("vid-play").blur(); };
  $("vid-prev").onclick = () => vJump(-1); $("vid-next").onclick = () => vJump(1);
  $("vid-cc").onclick = () => { vCc(); $("vid-cc").blur(); };
  window.addEventListener("keydown", vKeys, true);
  $("vid-seek").oninput = () => { const p = vFlat[+$("vid-seek").value]; if (p) vSeekTo(p.s, p.i); };
  for (const id of ["vid-lang", "vid-sub", "vid-rate", "vid-voice"]) $(id).onchange = () => {
    vSave(); vCcUI(); if (!vScript || $("vid-panel").hidden) return;
    const was = vPlaying; vStop(); vRender(vPos.s, vPos.i); vSceneLabel(); if (was) vRun();
  };
}


// ---- study record (sign-in mode): self-rating, review dates, review-later marks; one row per question in igcse_question_state ----
let qstate = {};  // qid -> { rating, cause, note, later, stage, due }
const RATING_NAMES = { got: "Got it", partly: "Partly", missed: "Missed" };
const CAUSE_NAMES = { concept: "Didn't know the method", careless: "Careless slip", misread: "Misread the question", time: "Ran out of time", calculator: "Calculator" };
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; // the device's own date
const today = () => ymd(new Date());
const addDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return ymd(d); };
const isDue = (st) => !!(st && st.rating && st.due && st.due <= today());
function statusIs(q, s) {
  const st = qstate[q.id];
  if (s === "new") return !st || !st.rating;
  if (s === "due") return isDue(st);
  return !!(st && st.rating === s);
}
// Weak-topic marks: per subtopic, how many questions were rated and how many are Missed/Partly now.
function tally(qs, st = qstate) {
  const r = { tried: 0, missed: 0, partly: 0 };
  for (const q of qs) { const x = st[q.id]; if (x && x.rating) { r.tried++; if (x.rating === "missed") r.missed++; else if (x.rating === "partly") r.partly++; } }
  r.score = r.tried ? (r.missed + r.partly / 2) / r.tried : 0;
  return r;
}
const isWeak = (r) => r.tried >= 2 && r.score >= 0.4;
function progLine(sq) {
  if (!SBMODE) return "";
  const r = tally(sq); if (!r.tried) return "";
  const bad = r.missed + r.partly, cls = isWeak(r) ? "weak" : bad === 0 && r.tried >= 3 ? "good" : "";
  return `<small class="prog ${cls}">${r.tried} tried${r.missed ? ` · ${r.missed} missed` : ""}${r.partly ? ` · ${r.partly} partly` : ""}</small>`;
}
function weakest(pool) { // the weakest subtopic of the course on screen, or null
  let best = null;
  for (const t of topics[bScope]) for (const s of t.subtopics) {
    const r = tally(pool.filter((q) => q.topic === t.id && q.subtopic === s.id));
    if (isWeak(r) && (!best || r.score > best.r.score || (r.score === best.r.score && r.tried > best.r.tried))) best = { t: t.id, s, r };
  }
  return best;
}
const rdot = (q) => { const st = qstate[q.id]; return st && st.rating ? `<span class="rdot ${st.rating}" title="${RATING_NAMES[st.rating]}"></span>` : ""; };
// Spaced review: Missed -> again tomorrow; Partly -> in 3 days; Got it -> 7, 21, 60 days as it keeps being right.
function schedule(prev, r) {
  if (r === "missed") return { stage: 0, due: addDays(1) };
  if (r === "partly") return { stage: 0, due: addDays(3) };
  const stage = prev && prev.rating ? Math.min((prev.stage || 0) + 1, 3) : 2;
  return { stage, due: addDays([3, 7, 21, 60][stage]) };
}
async function loadState() {
  if (!SB || !me.id) return;
  const r = await SB.from("igcse_question_state").select("qid,rating,cause,note,later,stage,due,updated_at");
  if (r.error) return;
  qstate = {}; for (const x of r.data || []) qstate[x.qid] = x;
  // review-later marks: the server is the record; marks made in this browser before sign-in mode are sent up once
  const up = Object.keys(flags).filter((id) => !(qstate[id] && qstate[id].later));
  for (const id of up) saveState(id, { later: true });
  for (const [id, x] of Object.entries(qstate)) if (x.later && !flags[id]) flags[id] = Date.now();
  for (const id of Object.keys(flags)) if (qstate[id] && qstate[id].later === false && !up.includes(id)) delete flags[id];
  lsSet(FKEY, flags);
}
async function saveState(qid, patch) {
  const row = { ...(qstate[qid] || {}), ...patch, qid };
  qstate[qid] = row;
  if (!SB || !me.id) return { error: null };
  return SB.from("igcse_question_state").upsert({ user_id: me.id, qid, rating: row.rating || null, cause: row.cause || null, note: row.note || null,
    later: !!row.later, stage: row.stage || 0, due: row.due || null, updated_at: new Date().toISOString() }, { onConflict: "user_id,qid" });
}
function rateText(st) {
  if (!st || !st.rating) return "";
  const d = st.due ? new Date(st.due + "T00:00:00") : null;
  if (isDue(st)) return `${RATING_NAMES[st.rating]} · review due now`;
  return `${RATING_NAMES[st.rating]} · next review ${d ? d.toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "—"}`;
}
function lastResult(q) { // "Missed on Nov 21 · Careless slip" above the question, so the same slip is remembered
  const st = qstate[q.id]; if (!st || !st.rating) return "";
  const d = st.updated_at ? new Date(st.updated_at).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "";
  return `<span class="last ${st.rating}">${RATING_NAMES[st.rating]}${d ? " on " + d : ""}${st.cause ? " · " + esc(CAUSE_NAMES[st.cause] || st.cause) : ""}${st.note ? " · “" + esc(st.note) + "”" : ""}</span>`;
}
function setupRate(q, open) {
  const show = SBMODE && !!me.id; $("rate").hidden = !show; $("rate-more").hidden = true;
  $("dock-keys").textContent = show ? "Keys: 1 2 3 rate · S mark scheme · V video" : "Keys: S mark scheme · V video · ← →";
  if (!show) return;
  const st = qstate[q.id] || {};
  $("rate").querySelectorAll("button[data-r]").forEach((b) => b.classList.toggle("on", b.dataset.r === st.rating));
  $("rate-more").querySelectorAll("button[data-c]").forEach((b) => b.classList.toggle("on", b.dataset.c === st.cause));
  // the reasons open right after "Missed"/"Partly" is pressed (setupRate(q, true)), not every time the question is opened
  $("rate-more").hidden = !(open && (st.rating === "missed" || st.rating === "partly"));
  $("rate-note").value = st.note || "";
  $("rate-state").textContent = rateText(st);
}
function initRateUI() {
  if (!SBMODE) return;
  $("f-status-wrap").hidden = false;
  $("dock").addEventListener("click", async (e) => {
    if (!current) return;
    const q = current, rb = e.target.closest("button[data-r]"), cb = e.target.closest("button[data-c]");
    if (rb) {
      const r = rb.dataset.r, prev = qstate[q.id] || {};
      const res = await saveState(q.id, { rating: r, ...schedule(prev, r), cause: r === "got" ? null : prev.cause, updated_at: new Date().toISOString() });
      if (!res.error) SB.from("igcse_attempts").insert({ user_id: me.id, qid: q.id, rating: r }).then(() => {}, () => {});
      if (sess && sess.ids.includes(q.id)) { sess.rated[q.id] = r; renderSess(); }
      if (current === q) { setupRate(q, true); if (res.error) $("rate-state").textContent = "Couldn't save: " + res.error.message; }
      renderList(); return;
    }
    if (cb) {
      const st = qstate[q.id] || {}, c = st.cause === cb.dataset.c ? null : cb.dataset.c;
      await saveState(q.id, { cause: c });
      if (current === q) setupRate(q, true);
    }
  });
  $("rate-note").addEventListener("change", () => { if (current) saveState(current.id, { note: $("rate-note").value.trim() }); });
}

// ---- review-later marks ----
function updateMarkUI() {
  const on = !!(current && isMarked(current));
  for (const id of ["mark", "mark2"]) {
    const b = $(id); b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on));
    b.innerHTML = on ? "&#9873; Marked" : "&#9873; Review later";
  }
}
function toggleMark() {
  if (!current) return;
  if (flags[current.id]) delete flags[current.id]; else flags[current.id] = Date.now();
  lsSet(FKEY, flags); updateMarkUI(); renderList();
  if (SBMODE) saveState(current.id, { later: !!flags[current.id] });
}

// ---------------- tag editor ----------------
const REVIEW_FILTERS = { edited: (q) => q.edited, all: () => true };
function rFiltered() {
  const f = $("r-filter").value, c = $("r-course").value, pp = $("r-paper").value, yr = $("r-year").value, mo = $("r-month").value;
  return questions.filter((q) => REVIEW_FILTERS[f](q) && (!c || q.course === c) &&
    (!pp || String(q.paper) === pp) && (!yr || String(q.year) === yr) && (!mo || q.month === mo));
}
function renderReviewList(reset) {
  rShown = rFiltered();
  if (reset) rListLimit = PAGE;
  const n = rShown.length, i = rShown.findIndex((q) => current_r && q.id === current_r.id);
  $("r-count").textContent = `${n} question${n === 1 ? "" : "s"}` + (i >= 0 ? ` · ${n - i - 1} left after this one` : "");
  setPosition($("r-pos-bar"), $("r-list-label"), i, n, `List (${n})`);
  const rows = rShown.slice(0, rListLimit).map((q, k) =>
    `<li data-i="${k}" class="${current_r && current_r.id === q.id ? "sel" : ""}"><span class="r">` +
    `${q.edited ? "edited" : ""}</span>${label(q)}<br>` +
    `<small>${esc(q.subtopic_name || NOT_SORTED)}${q.difficulty ? " · " + TIER_NAMES[tier(q.difficulty)] : ""}</small></li>`);
  if (n > rListLimit) rows.push(`<li class="more" data-more>Show ${Math.min(PAGE, n - rListLimit)} more (${n - rListLimit} left)</li>`);
  $("r-list").innerHTML = rows.join("") || '<li class="muted">Nothing to show with these filters.</li>';
  const sel = $("r-list").querySelector("li.sel"); if (sel) sel.scrollIntoView({ block: "nearest" });
}
function fillEditSubs(q, topic, sub, extra) {
  const opts = subOptions({ ...q, _topic: topic });
  $("e-sub").innerHTML = opts.map((s) => `<option value="${s.id}">${s.num || s.id} ${esc(s.name)}</option>`).join("");
  $("e-sub").value = opts.some((s) => s.id === sub) ? sub : (opts[0] || {}).id;
  const all = (topics[q.course] || []).flatMap((t) => t.subtopics);
  $("e-extra").innerHTML = all.map((s) => `<option value="${s.id}">${s.num || s.id} ${esc(s.name)}</option>`).join("");
  for (const o of $("e-extra").options) o.selected = (extra || []).includes(o.value);
}
function setDiffButtons(t) {
  $("e-diff").innerHTML = [1, 2, 3].map((n) => `<button type="button" data-t="${n}" class="${n === t ? "on" : ""}">${TIER_NAMES[n]}</button>`).join("");
}
const curTier = () => +(($("e-diff").querySelector("button.on") || {}).dataset || {}).t || null;
function openReview(q) {
  current_r = q;
  $("r-empty").hidden = true; $("r-detail").hidden = false;
  setImage($("r-q-img"), q.img); setImage($("r-ms-img"), q.ms_img);
  $("r-meta").innerHTML = `<b>${label(q)}</b> · ${q.marks} mark${q.marks === 1 ? "" : "s"} ` +
    (q.subtopic ? "" : `· ${NOT_SORTED} `) + (q.edited ? '<span class="badge edited">edited</span>' : "");
  $("r-note").textContent = q.review_note || "";
  $("r-now").innerHTML = `<b>${label(q)}</b> · ${esc(q.subtopic_name || NOT_SORTED)}`;
  const list = topics[q.course] || [];
  $("e-topic").innerHTML = list.map((t) => `<option value="${t.id}">${t.id}. ${esc(t.name)}</option>`).join("");
  $("e-topic").value = q.topic || (list[0] || {}).id;
  fillEditSubs(q, $("e-topic").value, q.subtopic, q.extra);
  setDiffButtons(tier(q.difficulty));
  $("r-saved").textContent = "";
  renderReviewList();
  $("r-main").scrollTop = 0;
  showViewer($("review"));
}
function saveOverride(patch) {
  const q = current_r; if (!q) return;
  overrides[q.id] = { ...(overrides[q.id] || {}), ...patch, ts: Date.now(), tax: TAX };
  lsSet(OKEY, overrides);
  applyOverride(q);
  renderList();
}
function reviewStep(d) {
  if (!rShown.length) return;
  const i = rShown.findIndex((q) => current_r && q.id === current_r.id);
  openReview(rShown[i < 0 ? (d > 0 ? 0 : rShown.length - 1) : (i + d + rShown.length) % rShown.length]);
}
function setupReview() {
  const refresh = () => renderReviewList(true);
  for (const id of ["r-filter", "r-paper", "r-year", "r-month"]) $(id).addEventListener("change", refresh);
  $("r-course").addEventListener("change", () => { fillPapers($("r-paper"), $("r-course").value); refresh(); });
  $("r-list").addEventListener("click", (e) => {
    if (e.target.closest("[data-more]")) { rListLimit += PAGE; renderReviewList(); return; }
    const li = e.target.closest("li[data-i]"); if (li) openReview(rShown[+li.dataset.i]);
  });
  $("r-list-toggle").onclick = () => toggleList($("review"));
  $("r-list-close").onclick = () => openList($("review"), false);
  $("e-topic").addEventListener("change", () => fillEditSubs(current_r, $("e-topic").value, null, []));
  $("e-diff").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) setDiffButtons(+b.dataset.t); });
  $("r-save").onclick = () => {
    const t = curTier() || tier(current_r.difficulty);
    if (!t) { $("r-saved").textContent = "Pick a difficulty first."; return; }
    const extra = [...$("e-extra").selectedOptions].map((o) => o.value).filter((v) => v !== $("e-sub").value).slice(0, 3);
    saveOverride({ topic: $("e-topic").value, subtopic: $("e-sub").value, extra, difficulty: tierToDiff(t, current_r.difficulty), reviewed: true });
    openReview(current_r);
    $("r-saved").textContent = "Saved.";
  };
  $("r-reset").onclick = () => { delete overrides[current_r.id]; lsSet(OKEY, overrides); applyOverride(current_r); openReview(current_r); renderList(); $("r-saved").textContent = "Reset to the original tags."; };
  $("r-prev").onclick = () => reviewStep(-1); $("r-next").onclick = () => reviewStep(1);
  $("edit-tags").onclick = () => {
    if (!current) return;
    $("r-filter").value = "all"; $("r-course").value = current.course; fillPapers($("r-paper"), current.course);
    $("r-paper").value = String(current.paper); $("r-year").value = String(current.year); $("r-month").value = current.month;
    $("settings").hidden = true; showView("review"); renderReviewList(true); openReview(current);
  };
  document.addEventListener("keydown", (e) => {
    if ($("review").hidden || !current_r || typing(e) || !$("settings").hidden) return;
    if (e.key === "ArrowRight") reviewStep(1);
    else if (e.key === "ArrowLeft") reviewStep(-1);
    else if (/^[1-3]$/.test(e.key)) setDiffButtons(+e.key);
  });
}

// ---------------- settings sheet ----------------
function openSettings() {
  $("review-stats").textContent = (canEditTags() ? `${questions.filter((q) => q.edited).length} tag edits by you · ` : "") + `${Object.keys(flags).length} questions marked ⚑`;
  $("tag-sec").hidden = !canEditTags();
  document.querySelectorAll(".tag-only").forEach((e) => { e.hidden = !canEditTags(); });
  const inPractice = !!(!$("practice").hidden && current);
  $("edit-tags").hidden = $("set-q-label").hidden = !inPractice;
  if (inPractice) $("set-q-label").textContent = `Open question: ${label(current)} — ` + (current.topic_name ? `${current.topic_name} › ${current.subtopic_name}` : NOT_SORTED);
  $("settings").hidden = false;
}
function setupSettings() {
  $("open-settings").onclick = openSettings;
  $("open-editor").onclick = () => { $("settings").hidden = true; showView("review"); };
  $("settings-close").onclick = () => { $("settings").hidden = true; };
  $("settings").addEventListener("click", (e) => { if (e.target === $("settings")) $("settings").hidden = true; });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") $("settings").hidden = true; });
  const afterChange = () => { questions.forEach(applyOverride); renderList(); renderReviewList(); if (!$("browse").hidden) renderBrowse(); openSettings(); };
  $("export-overrides").onclick = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify({ version: 1, taxonomy: TAX, exported_at: new Date().toISOString(), overrides, flags }, null, 1)], { type: "application/json" }));
    a.download = "tag_overrides.json"; a.click();
  };
  $("import-overrides").addEventListener("change", async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const data = JSON.parse(await f.text()), ids = new Set(questions.map((q) => q.id));
      const ov = Object.entries(data.overrides || {}).filter(([id]) => ids.has(id));
      const fl = Object.entries(data.flags || {}).filter(([id]) => ids.has(id));
      overrides = { ...overrides, ...Object.fromEntries(ov) }; lsSet(OKEY, overrides);
      flags = { ...flags, ...Object.fromEntries(fl) }; lsSet(FKEY, flags);
      afterChange();
      alert(`Imported ${ov.length} tag edits and ${fl.length} marks.`);
    } catch { alert("That file is not a valid export from this app."); }
    e.target.value = "";
  });
  $("clear-marks").onclick = () => { if (confirm("Remove all ⚑ review-later marks?")) { flags = {}; lsSet(FKEY, flags); updateMarkUI(); afterChange(); } };
  $("reset-overrides").onclick = () => {
    if (confirm("Discard all your tag edits? (Export first if you want to keep them.)")) { overrides = {}; lsSet(OKEY, overrides); afterChange(); }
  };
  if (window.IGCSE_VERSION) { $("version").textContent = "Version: " + window.IGCSE_VERSION; $("version").hidden = false; }
  $("conn-box").hidden = !REMOTE;
  if (SBMODE) {
    $("conn-who").hidden = false;
    $("conn-who").textContent = `Signed in as ${me.name ? me.name + " (" + me.email + ")" : me.email}${me.teacher ? " · teacher" : ""}`;
    $("disconnect").textContent = "Sign out"; $("disconnect").onclick = signOut;
  } else
  $("disconnect").onclick = () => { try { localStorage.removeItem(TKEY); } catch {} location.reload(); };
  $("clear-cache").onclick = () => caches.delete(CACHE).then(() => alert("Cached images cleared."));
}

const VIEWS = ["browse", "sub", "practice", "review", "teacher"];
const canEditTags = () => !SBMODE || me.teacher; // sign-in mode: the Tag editor is for teachers only
function showView(v) {
  if (!VIEWS.includes(v) || (v === "review" && !canEditTags()) || (v === "teacher" && !me.teacher) || (v === "sub" && !subCur)) v = "browse";
  document.querySelectorAll("nav button").forEach((x) => x.classList.toggle("active", x.dataset.view === (v === "sub" ? "browse" : v)));
  document.body.dataset.view = v;
  for (const id of VIEWS) $(id).hidden = id !== v;
  $("nav-review").hidden = v !== "review";  // the Tag editor tab only shows while you are in it
  try { localStorage.setItem("igcse.view", v); } catch {}
  if (v === "review") { renderReviewList(); if (!current_r && isNarrow()) openList($("review"), true); }
  if (v === "browse") renderBrowse();
  if (v === "teacher") renderTeacher();
  window.scrollTo(0, 0);
}

// ---------------- teacher screen (sign-in mode): students on the IGCSE list ----------------
const fmtDay = (iso) => iso ? new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "—";
function tMsg(text, kind) { const m = $("t-msg"); m.textContent = text || ""; m.className = "t-msg" + (kind ? " " + kind : ""); }
async function renderTeacher() {
  if (!SB || !me.teacher) return;
  const week = new Date(Date.now() - 7 * 864e5).toISOString();
  const [mem, prof, qs, at] = await Promise.all([
    SB.from("igcse_members").select("email,name,active,added_at").order("added_at", { ascending: true }),
    SB.from("profiles").select("user_id,email,name,created_at,last_seen"),
    SB.from("igcse_question_state").select("user_id,rating"),
    SB.from("igcse_attempts").select("user_id,at").gte("at", week),
  ]);
  const num = {}; const bump = (u, k) => { (num[u] = num[u] || { tried: 0, missed: 0, week: 0 })[k]++; };
  for (const x of qs.data || []) if (x.rating) { bump(x.user_id, "tried"); if (x.rating === "missed") bump(x.user_id, "missed"); }
  for (const x of at.data || []) bump(x.user_id, "week");
  if (mem.error) { tMsg("Couldn't load the student list: " + mem.error.message, "err"); return; }
  const byEmail = new Map((prof.data || []).map((p) => [p.email, p]));
  const rows = mem.data || [];
  $("t-empty").hidden = rows.length > 0;
  $("t-rows").innerHTML = rows.map((m) => {
    const p = byEmail.get(m.email) || {}, name = m.name || p.name || "";
    return `<tr data-email="${esc(m.email)}"><td class="who">${name ? `<b>${esc(name)}</b>` : ""}<span>${esc(m.email)}</span></td>` +
      `<td><span class="t-st ${m.active ? "on" : "off"}">${m.active ? "Active" : "Paused"}</span></td>` +
      ((n) => `<td class="num t-num" data-l="Tried">${n.tried}</td><td class="num t-num" data-l="Missed">${n.missed}</td><td class="num t-num" data-l="This week">${n.week}</td>`)(num[p.user_id] || { tried: 0, missed: 0, week: 0 }) +
      `<td class="dt">${p.created_at ? "First sign-in " + fmtDay(p.created_at) : "Not signed in yet"}</td>` +
      `<td class="dt">${p.last_seen ? "Last seen " + fmtDay(p.last_seen) : ""}</td>` +
      `<td class="act"><button data-act="${m.active ? "pause" : "resume"}">${m.active ? "Pause" : "Resume"}</button><button data-act="remove">Remove</button></td></tr>`;
  }).join("");
}
function setupTeacher() {
  if (!SBMODE || !me.teacher) return;
  $("nav-teacher").hidden = false;
  $("t-add").addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = $("t-email").value.trim().toLowerCase(), name = $("t-name").value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { tMsg("That does not look like an email address.", "err"); return; }
    const r = await SB.from("igcse_members").insert({ email, name: name || null });
    if (r.error) { tMsg(/duplicate|already|23505/i.test(r.error.message + (r.error.code || "")) ? `${email} is already on the list.` : "Couldn't add: " + r.error.message, "err"); return; }
    $("t-email").value = ""; $("t-name").value = "";
    tMsg(`Added ${email}. They can sign in now with that Google account.`, "ok"); renderTeacher();
  });
  $("t-rows").addEventListener("click", async (e) => {
    const who = e.target.closest("td.who"); if (who) { showStudent(who.closest("tr").dataset.email); return; }
    const b = e.target.closest("button[data-act]"); if (!b) return;
    const email = b.closest("tr").dataset.email, act = b.dataset.act;
    if (act === "remove" && !confirm(`Remove ${email}? They will not be able to sign in. Their study record is kept.`)) return;
    const q = SB.from("igcse_members");
    const r = act === "remove" ? await q.delete().eq("email", email) : await q.update({ active: act === "resume" }).eq("email", email);
    if (r.error) { tMsg("Couldn't change: " + r.error.message, "err"); return; }
    tMsg(act === "remove" ? `Removed ${email}.` : act === "pause" ? `Paused ${email}: they can't sign in until you resume.` : `Resumed ${email}.`, "ok");
    renderTeacher();
  });
}
async function showStudent(email) {
  document.querySelectorAll("#t-rows tr").forEach((r) => r.classList.toggle("sel", r.dataset.email === email));
  const prof = await SB.from("profiles").select("user_id,email,name").eq("email", email);
  const p = (prof.data || [])[0], box = $("t-detail"); box.hidden = false;
  $("t-d-name").textContent = (p && p.name) ? `${p.name} (${email})` : email;
  if (!p) { $("t-d-sum").textContent = "This student has not signed in yet."; $("t-d-subs").innerHTML = $("t-d-qs").innerHTML = $("t-d-causes").innerHTML = ""; box.scrollIntoView({ block: "start", behavior: "smooth" }); return; }
  const r = await SB.from("igcse_question_state").select("qid,rating,cause,note,due").eq("user_id", p.user_id);
  const st = {}; for (const x of r.data || []) st[x.qid] = x;
  const rated = Object.values(st).filter((x) => x.rating && QBYID.has(x.qid));
  const all = tally(rated.map((x) => QBYID.get(x.qid)), st);
  $("t-d-sum").textContent = `${all.tried} questions rated · ${all.missed} missed · ${all.partly} partly · ${all.tried - all.missed - all.partly} got it`;
  const subs = new Map(); // weakest subtopics first (course + subtopic number)
  for (const x of rated) { const q = QBYID.get(x.qid), k = `${q.course}|${q.subtopic}`; if (!subs.has(k)) subs.set(k, { q, list: [] }); subs.get(k).list.push(q); }
  const rows = [...subs.values()].map(({ q, list }) => ({ q, r: tally(list, st) })).sort((a, b) => b.r.score - a.r.score || b.r.tried - a.r.tried);
  const subLabel = (q) => { const s = findSub(q.course, q.subtopic); return `${q.course} ${s ? s.num || s.id : q.subtopic} ${q.subtopic_name || ""}`; };
  $("t-d-subs").innerHTML = rows.slice(0, 12).map(({ q, r }) => `<tr><td class="note" style="color:inherit">${esc(subLabel(q))}</td>` +
    `<td class="t-num">${r.tried}</td><td class="t-num">${r.missed}</td><td class="t-num">${r.partly}</td></tr>`).join("") || `<tr><td colspan="4" class="muted">No questions rated yet.</td></tr>`;
  const cc = {}; for (const x of rated) if (x.rating !== "got" && x.cause) cc[x.cause] = (cc[x.cause] || 0) + 1;
  const mx = Math.max(1, ...Object.values(cc));
  $("t-d-causes").innerHTML = Object.keys(CAUSE_NAMES).filter((k) => cc[k]).map((k) => `<div class="bar"><span>${CAUSE_NAMES[k]}</span><i style="width:${100 * cc[k] / mx}%"></i><span>${cc[k]}</span></div>`).join("") || '<p class="muted">No reasons given yet.</p>';
  const bad = rated.filter((x) => x.rating !== "got").sort((a, b) => (a.due || "").localeCompare(b.due || ""));
  $("t-d-qs").innerHTML = bad.map((x) => { const q = QBYID.get(x.qid);
    return `<tr><td>${label(q)}<br><span class="muted">${esc(q.subtopic_name || "")}</span></td><td><span class="rtag ${x.rating}">${RATING_NAMES[x.rating]}</span></td>` +
      `<td>${x.cause ? esc(CAUSE_NAMES[x.cause] || x.cause) : ""}</td><td class="note">${esc(x.note || "")}</td><td>${x.due ? fmtDay(x.due + "T00:00:00") : ""}</td></tr>`; }).join("") || `<tr><td colspan="5" class="muted">Nothing to review.</td></tr>`;
  box.scrollIntoView({ block: "start", behavior: "smooth" });
}

// ---------------- question sets (Start practice on a subtopic, Review today): progress bar, Exit, end summary ----------------
let QBYID = new Map(), sess = null; // sess: a question set being worked through { name, ids, rated: {qid: rating} }
const shuffle = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const coursePool = () => questions.filter((q) => q.course === bScope);
function startSet(name, qs, at = 0) {
  if (!qs.length) { alert("No questions for this set yet."); return; }
  sess = { name, ids: qs.map((q) => q.id), rated: {} };
  applied = { ...EMPTY_F }; appliedText = name;
  $("practice").classList.add("in-set"); $("sessbar").hidden = false; $("sess-name").textContent = name;
  showView("practice"); renderList(true);
  if (!isNarrow()) $("p-body").classList.add("collapsed");
  openQuestion(qs[Math.min(at, qs.length - 1)]);
}
function exitSet() { sess = null; $("practice").classList.remove("in-set"); $("sessbar").hidden = true; $("sess-done").hidden = true; clearAll(); }
function renderSess() {
  if (!sess) return;
  const i = sess.ids.indexOf(current && current.id);
  $("sess-name").textContent = `${sess.name} · ${i >= 0 ? i + 1 : "–"} of ${sess.ids.length}`;
  $("sess-prog").innerHTML = sess.ids.map((id) => `<i class="${sess.rated[id] || (current && current.id === id ? "cur" : "")}"></i>`).join("");
}
function finishSet() {
  const r = Object.values(sess.rated), n = (k) => r.filter((x) => x === k).length;
  clearViewer(); $("empty").hidden = true; $("sess-done").hidden = false;
  $("sess-sum").textContent = `${sess.ids.length} questions` + (SBMODE ? ` · ${n("got")} got it · ${n("partly")} partly · ${n("missed")} missed` + (r.length < sess.ids.length ? ` · ${sess.ids.length - r.length} not rated` : "") : "");
  $("sess-again").hidden = !(n("missed") + n("partly"));
  window.scrollTo(0, 0);
}
function setupSets() {
  $("sess-exit").onclick = () => { exitSet(); showView("browse"); };
  $("sess-home").onclick = () => { exitSet(); showView("browse"); };
  $("sess-again").onclick = () => { const ids = Object.entries(sess.rated).filter(([, r]) => r !== "got").map(([id]) => QBYID.get(id)); startSet("Again: " + sess.name, ids); };
}

// ---------------- subtopic page: this subtopic's questions, Easy -> Hard (no Learn notes in the IGCSE app) ----------------
let subCur = null; // { course, topic, sub, name, num }
const COURSE_NAMES = { Core: "Core (0580)", Extended: "Extended (0580)", Additional: "Additional Maths (0606)" };
function subQs() { const { course, topic, sub } = subCur; return questions.filter((q) => q.course === course && q.topic === topic && q.subtopic === sub); }
const subOrder = (qs) => qs.slice().sort((a, b) => (a.difficulty || 3) - (b.difficulty || 3) || b.year - a.year);
function openSub(topic, sub) {
  const s = findSub(bScope, sub);
  subCur = { course: bScope, topic, sub, name: s ? s.name : sub, num: s ? s.num || s.id : sub };
  $("sub-title").textContent = `${subCur.num} ${subCur.name}`;
  const qs = subQs(), r = tally(qs);
  $("sub-meta").textContent = `${COURSE_NAMES[bScope]} · ${qs.length} past-paper question${qs.length === 1 ? "" : "s"}` + (SBMODE && r.tried ? ` · ${r.tried} tried, ${r.missed} missed` : "");
  renderSubQs(); showView("sub");
}
function renderSubQs() {
  const qs = subOrder(subQs());
  $("sub-start-note").textContent = qs.length ? "Easy questions first, then harder ones." : "";
  $("sub-start").disabled = !qs.length;
  $("sub-qs").innerHTML = [1, 2, 3].map((t) => { const g = qs.filter((q) => tier(q.difficulty) === t); if (!g.length) return "";
    return `<h3>${TIER_NAMES[t]} <small class="muted">${g.length}</small></h3><ul class="sub-list">${g.map((q) =>
      `<li data-id="${q.id}"><span class="l">${rdot(q)}${label(q)}</span>` +
      `<span class="r">${vHas(q) ? '<span class="vid-badge" title="Has a video">&#9654; video</span>' : ""}${q.marks}m</span><small>${esc(q.title || "")}</small></li>`).join("")}</ul>`; }).join("");
}
function setupSub() {
  $("sub-back").onclick = () => showView("browse");
  $("sub-start").onclick = () => startSet(`${subCur.num} ${subCur.name}`, subOrder(subQs()));
  $("sub-filters").onclick = () => goPractice({ course: subCur.course, topic: subCur.topic, sub: subCur.sub });
  $("sub-qs").addEventListener("click", (e) => { const li = e.target.closest("li[data-id]"); if (!li) return;
    const qs = subOrder(subQs()); startSet(`${subCur.num} ${subCur.name}`, qs, qs.findIndex((q) => q.id === li.dataset.id)); });
}

// ---------------- Topics (start screen): course, Review today, weakest subtopic, subtopic rows with my record ----------------
let bScope = "Extended";
function renderBrowse() {
  document.querySelectorAll("#b-scope button").forEach((b) => b.classList.toggle("on", b.dataset.scope === bScope));
  const pool = questions.filter((q) => q.course === bScope), sorted = pool.filter((q) => q.subtopic).length;
  const markedN = Object.keys(flags).length;
  $("b-summary").textContent = sorted === pool.length ? `${pool.length} questions — tap a subtopic to practise it.`
    : `${sorted} of ${pool.length} questions are sorted into topics so far — tap a subtopic to practise it.`;
  const mb = $("b-marked"); mb.hidden = !markedN; mb.innerHTML = `&#9873; Review marked (${markedN})`;
  const dueN = SBMODE ? pool.filter((q) => isDue(qstate[q.id])).length : 0;
  $("b-due").hidden = !dueN; $("b-due").textContent = `Review today (${dueN})`;
  const w = SBMODE ? weakest(pool) : null;
  $("b-weak").hidden = !w; if (w) { $("b-weak").textContent = `Practise my weakest: ${w.s.num || w.s.id} ${w.s.name}`; $("b-weak").dataset.topic = w.t; $("b-weak").dataset.sub = w.s.id; }
  $("b-cards").innerHTML = topics[bScope].map((t) => {
    const tq = pool.filter((q) => q.topic === t.id);
    const rows = t.subtopics.map((s) => {
      const sq = tq.filter((q) => q.subtopic === s.id);
      const dist = [1, 2, 3].map((d) => sq.filter((q) => tier(q.difficulty) === d).length);
      const bar = sq.length ? dist.map((n, i) => n ? `<i class="d${i + 1}" style="width:${100 * n / sq.length}%" title="${TIER_NAMES[i + 1]}: ${n}"></i>` : "").join("") : "";
      return `<div class="srow ${sq.length ? "" : "zero"}" data-topic="${t.id}" data-sub="${s.id}"><span>${s.num || s.id} ${esc(s.name)}${s.ext_only ? '<span class="xo">Extended only</span>' : ""}${progLine(sq)}</span>` +
        `<span class="n">${sq.length}</span><span class="dbar">${bar}</span></div>`;
    }).join("");
    return `<div class="card"><h3 data-topic="${t.id}">${t.id}. ${esc(t.name)}<small>${tq.length} questions</small></h3>${rows}</div>`;
  }).join("");
}
function goPractice({ course, topic, sub, marked, status }) {
  if (sess) exitSet();
  resetFilterControls();
  $("f-marked").checked = !!marked; $("f-status").value = status || "";
  $("f-course").value = course || ""; refreshTopicFilters();
  if (topic) { $("f-topic").value = `${group(course)}:${topic}`; refreshSubtopics(); }
  if (sub) $("f-subtopic").value = `${group(course)}:${sub}`;
  showView("practice"); applyFilters({ first: true });
}
function setupBrowse() {
  $("b-scope").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { bScope = b.dataset.scope; try { localStorage.setItem("igcse.scope", bScope); } catch {} renderBrowse(); } });
  $("b-cards").addEventListener("click", (e) => {
    const row = e.target.closest(".srow"), head = e.target.closest("h3");
    if (row && !row.classList.contains("zero")) openSub(row.dataset.topic, row.dataset.sub);
    else if (head) goPractice({ course: bScope, topic: head.dataset.topic });
  });
  $("b-marked").onclick = () => goPractice({ marked: true });
  $("b-due").onclick = () => { const rk = (q) => ({ missed: 0, partly: 1 }[qstate[q.id].rating] ?? 2);
    startSet("Review", shuffle(coursePool().filter((q) => isDue(qstate[q.id]))).sort((a, b) => rk(a) - rk(b))); };
  $("b-weak").onclick = () => openSub($("b-weak").dataset.topic, $("b-weak").dataset.sub);
}
function setupPractice() {
  const fbOpen = () => setFiltersOpen(!$("filterbar").classList.contains("open"));
  $("fb-toggle").onclick = fbOpen; $("fb-summary").onclick = fbOpen;
  const more = $("more-toggle");
  more.onclick = () => { const h = $("more-filters").hidden; $("more-filters").hidden = !h; more.setAttribute("aria-expanded", String(h)); more.innerHTML = h ? "More &#9652;" : "More &#9662;"; };
  $("clear-filters").onclick = clearAll;
  $("apply").onclick = () => applyFilters();
  for (const id of FILTER_IDS) $(id).addEventListener("change", () => { if (id === "f-course") refreshTopicFilters(); else if (id === "f-topic") refreshSubtopics(); updateDraftUI(); });
  $("f-marked").addEventListener("change", updateDraftUI);
  $("f-qnum").addEventListener("input", updateDraftUI);
  $("f-qnum").addEventListener("keydown", (e) => { if (e.key === "Enter" && !$("apply").disabled) applyFilters(); });
  $("list").addEventListener("click", (e) => {
    if (e.target.closest("[data-more]")) { listLimit += PAGE; renderList(); return; }
    const li = e.target.closest("li[data-i]"); if (li) openQuestion(shown[+li.dataset.i]);
  });
  $("list-toggle").onclick = () => toggleList($("p-body"));
  $("p-list-close").onclick = () => openList($("p-body"), false);
  $("random").onclick = () => { if (shown.length) openQuestion(shown[Math.floor(Math.random() * shown.length)]); };
  $("prev").onclick = $("prev2").onclick = () => step(-1);
  $("next").onclick = $("next2").onclick = () => step(1);
  $("mark").onclick = $("mark2").onclick = toggleMark;
  $("toggle-ms").onclick = () => showMs(!$("toggle-ms").classList.contains("on"));
  initVideoUI(); initRateUI();
  document.addEventListener("keydown", (e) => {
    if ($("practice").hidden || typing(e) || !$("settings").hidden || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "ArrowRight") step(1);
    else if (e.key === "ArrowLeft") step(-1);
    else if (e.key === "m" || e.key === "M") toggleMark();
    else if ((e.key === "s" || e.key === "S") && current) showMs(!$("toggle-ms").classList.contains("on"));
    else if ((e.key === "v" || e.key === "V") && current && !$("toggle-vid").hidden) toggleVideo();
    else if (/^[123]$/.test(e.key) && current && !$("rate").hidden) $("rate").querySelector(`button[data-r="${["got", "partly", "missed"][+e.key - 1]}"]`).click();
  });
}

async function loadData() {
  if (window.IGCSE_DATA) return window.IGCSE_DATA;  // data/data.js (works when index.html is opened by double-click)
  const [questions, topics, log] = await Promise.all(["questions", "topics", "review_log"].map((n) => fetch(`data/${n}.json`).then((r) => r.json())));
  return { questions, topics, reviewLog: log };
}

async function init() {
  try {
    const d = await loadData();
    questions = d.questions; topics = d.topics;
    const boot = document.getElementById("boot-msg"); if (boot) boot.remove();
  } catch (e) {
    const boot = document.getElementById("boot-msg"); if (boot) boot.remove();
    document.body.insertAdjacentHTML("afterbegin", '<p class="load-error">Could not load the question data. Run <code>python3 tools/merge_tags.py</code> to create <code>app/data/data.js</code>, or serve the folder with <code>python3 -m http.server</code> and open <code>/app/</code>.</p>');
    return;
  }
  await connectCard();
  vLoadIndex(); await loadState();
  questions.forEach(applyOverride);
  const years = [...new Set(questions.map((q) => q.year))].sort().reverse().map((y) => [String(y), String(y)]);
  fillSelect($("f-year"), years); fillSelect($("r-year"), years);
  fillPapers($("r-paper"), "");
  refreshTopicFilters();
  document.querySelectorAll("nav button").forEach((b) => b.onclick = () => showView(b.dataset.view));
  $("hdr-home").onclick = () => showView("browse");
  QBYID = new Map(questions.map((q) => [q.id, q]));
  setupPractice(); setupReview(); setupBrowse(); setupSettings(); setupTeacher(); setupSets(); setupSub();
  renderList(true);
  try { const s = localStorage.getItem("igcse.scope"); if (COURSES.includes(s)) bScope = s; } catch {}
  let v = "browse"; try { v = localStorage.getItem("igcse.view") || "browse"; } catch {}
  if (v === "practice" && !applied && !sess) v = "browse"; // an empty Practice page is no place to start
  showView(v);
}
init();
