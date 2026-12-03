import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  sendEmailVerification, sendPasswordResetEmail, signOut, updateProfile, updatePassword
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore, doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, onSnapshot, collection, query, where,
  serverTimestamp, writeBatch
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { firebaseConfig, driveApiKey, aiApiUrl } from "./firebase-config.js?v=20261203l";
import { initFx, enterView, reveal, constellation } from "./fx.js?v=20261203l";
import { ILAW_HEAD, planRows, blankPlan, generatePlan, ilawPrint } from "./ilaw.js?v=20261203l";
import { GUIDE_TITLE, GUIDE_SECTIONS } from "./guide.js?v=20261203l";
import { showcaseHTML, AWARD_NAMES, resizePhoto } from "./showcase.js?v=20261203l";
import { readCell, scoreIlaw, rankClean, mondays, shrinkPhoto } from "./records.js?v=20261203l";
import { readPeople, readSheetFile, dropJoined, nameKey } from "./people-import.js?v=20261203l";
import { CATEGORIES, AWARD_GROUPS, GENERAL, SUBJECTS, SUBJECT_GROUPS, ABSENCE_KINDS, POSITIONS, OFFICES, CHECKERS, VERSES } from "./data.js?v=20261203l";

// Lesson planning and ILAW Assist are hidden from everyone (Dec 2026).
const TEACHER_TOOLS = false;
// Monitoring by uploading the paper sheets only (Dec 2026): the typed-in pages (Attendance, AOR, weekly ILAW check,
// Head / Master Teachers, Reports) are hidden. Their saved data is kept; set TYPED_MONITORING to true to bring them back.
const TYPED_MONITORING = false;

// ---------- Helpers ----------
const $ = (s) => document.querySelector(s);
const main = $("#main");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const safeUrl = (u) => (/^https:\/\/\S+$/i.test(u || "") ? u : "");
// A real Google Drive / Docs link with a file or folder ID, e.g.
//   https://drive.google.com/file/d/<id>/view   https://drive.google.com/drive/folders/<id>
//   https://drive.google.com/open?id=<id>       https://docs.google.com/document/d/<id>/edit
const DRIVE_ID = "[A-Za-z0-9_-]{20,}";
const DRIVE_PATTERNS = [
  new RegExp(`^https://drive\\.google\\.com/file/d/${DRIVE_ID}(?:[/?#]\\S*)?$`),
  new RegExp(`^https://drive\\.google\\.com/drive/(?:u/\\d+/)?folders/${DRIVE_ID}(?:[/?#]\\S*)?$`),
  new RegExp(`^https://drive\\.google\\.com/(?:open|uc)\\?(?:\\S*&)?id=${DRIVE_ID}(?:&\\S*)?$`),
  new RegExp(`^https://docs\\.google\\.com/(?:document|spreadsheets|presentation|forms|drawings)/d/(?:e/)?${DRIVE_ID}(?:[/?#]\\S*)?$`)
];
const isDriveUrl = (u) => DRIVE_PATTERNS.some((re) => re.test(String(u || "").trim()));
const hasLink = (it) => !!(it && isDriveUrl(it.link));
const icons = () => window.lucide && window.lucide.createIcons();
const fmtDate = (ts) => (ts && ts.toDate ? ts.toDate().toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" }) : "—");

let toastTimer;
function toast(msg, kind = "ok") {
  const t = $("#toast");
  $("#toast-message").textContent = msg;
  $("#toast-dot").className = "w-2 h-2 rounded-full " + ({ ok: "bg-emerald-400", warn: "bg-amber-400", error: "bg-red-400" }[kind]);
  t.classList.remove("translate-y-20", "opacity-0");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add("translate-y-20", "opacity-0"), 3000);
}

function errorText(e) {
  const code = e && e.code ? e.code : "";
  return ({
    "auth/invalid-credential": "Wrong email or password.",
    "auth/wrong-password": "Wrong email or password.",
    "auth/user-not-found": "Wrong email or password.",
    "auth/email-already-in-use": "That email already has an account. Sign in instead.",
    "auth/weak-password": "Use at least 6 characters for the password.",
    "auth/invalid-email": "Enter a valid email address.",
    "auth/too-many-requests": "Too many tries. Wait a minute, then try again.",
    "auth/network-request-failed": "No internet connection. Check it and try again.",
    "permission-denied": "You don't have permission to do that."
  })[code] || (e && e.message) || "Something went wrong. Try again.";
}

function openModal(html) {
  const m = $("#modal");
  m.innerHTML = `<div class="bg-white rounded-[10px] shadow-2xl max-w-lg w-full max-h-[92vh] overflow-y-auto border border-slate-200">${html}</div>`;
  m.classList.remove("hidden");
  m.classList.add("flex");
  icons();
}
function closeModal() {
  const m = $("#modal");
  m.classList.add("hidden");
  m.classList.remove("flex");
  m.innerHTML = "";
}

// ---------- Award + status data ----------
function awardName(key) {
  const m = CATEGORIES[key].title.match(/^(?:\d+\.\s*)?(.*?)\s*(?:\((.*)\))?$/);
  return { name: m[1], local: m[2] || "" };
}
const groupOf = (key) => AWARD_GROUPS.find((g) => g.keys.includes(key));

function checklist(award) {
  const rows = [];
  for (const cat of [GENERAL, award]) {
    CATEGORIES[cat].items.forEach((text, idx) => rows.push({ key: `${cat}_${idx}`, cat, idx, text }));
  }
  return rows;
}
function progress(app, review) {
  const rows = checklist(app.award);
  const items = app.items || {};
  const ver = (review && review.verified) || {};
  return {
    total: rows.length,
    sub: rows.filter((r) => hasLink(items[r.key])).length,
    ver: rows.filter((r) => ver[r.key]).length
  };
}

const STATUS = {
  draft: { label: "Draft", cls: "bg-slate-100 text-slate-700 border-slate-300" },
  submitted: { label: "Awaiting review", cls: "bg-blue-50 text-blue-800 border-blue-200" },
  complete: { label: "Complete", cls: "bg-emerald-50 text-emerald-800 border-emerald-300" },
  incomplete: { label: "Incomplete", cls: "bg-amber-50 text-amber-800 border-amber-300" },
  compliance: { label: "For compliance", cls: "bg-sky-50 text-sky-800 border-sky-300" },
  qualified: { label: "Qualified", cls: "bg-emerald-600 text-white border-emerald-700" },
  disqualified: { label: "Disqualified", cls: "bg-red-50 text-red-800 border-red-300" }
};
const DECISIONS = [
  ["complete", "Complete", "All MOVs authenticated", "bg-emerald-500"],
  ["incomplete", "Incomplete", "Key MOVs missing", "bg-amber-500"],
  ["compliance", "For compliance", "Grace period for minor gaps", "bg-sky-500"],
  ["qualified", "Qualified", "Endorsed for deliberation", "bg-emerald-700"],
  ["disqualified", "Disqualified", "Fails eligibility or integrity", "bg-red-500"]
];
const LOCKED = ["complete", "qualified", "disqualified"];
const statusOf = (app, review) => (review && review.status) || (app && app.submittedAt ? "submitted" : "draft");
const pill = (s) => `<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold border ${STATUS[s].cls}">${STATUS[s].label}</span>`;

function bar(label, n, total, color) {
  const pct = total ? Math.round((n / total) * 100) : 0;
  return `<div>
    <div class="flex justify-between text-xs mb-1"><span class="font-semibold text-slate-600">${label}</span><span class="tabular font-bold ${color.text}">${n}/${total}</span></div>
    <div class="h-2 rounded-full bg-slate-100 overflow-hidden"><div class="h-full rounded-full ${color.bar}" style="width:${pct}%"></div></div>
  </div>`;
}
// Stat cards (after CKSS): label, then a big number in the tone taken from cls.
const TILE_NUM = { emerald: "text-[#006300]", green: "text-[#006300]", red: "text-[#b42323]", rose: "text-[#b42323]", amber: "text-amber-700", yellow: "text-amber-700", orange: "text-orange-700", blue: "text-depedGold-500", sky: "text-depedGold-500", indigo: "text-indigo-700", violet: "text-violet-700", purple: "text-purple-700", slate: "text-brand-950", brand: "text-depedGold-500" };
const statTile = (label, n, cls = "") => {
  const tone = (cls.match(/(?:bg|text|border)-([a-z]+)-\d/) || [])[1];
  return `<div class="bg-brand-50 rounded-[10px] border border-black/10 shadow-[0_1px_2px_rgba(0,0,0,0.05),0_4px_16px_rgba(0,0,0,0.04)] px-5 py-4">
    <div class="text-sm text-brand-600">${label}</div>
    <div class="tabular mt-1 text-[1.9rem] font-bold leading-tight ${TILE_NUM[tone] || "text-depedGold-500"}">${n}</div></div>`;
};
const BLUE = { text: "text-blue-700", bar: "bg-blue-600" };
const GREEN = { text: "text-emerald-700", bar: "bg-emerald-500" };

// ---------- State ----------
const state = {
  user: null, role: null, profile: null, mustChange: false,
  app: null, review: null, loaded: false, myApps: {}, myReviews: {}, cur: null,
  apps: {}, reviews: {}, selected: null, drafts: {},
  filter: { q: "", award: "", status: "", checker: "" },
  tab: "main", authMode: "login", unsubs: [],
  linkDrafts: {}, folderDraft: null, folderCheck: null, checking: false,
  // Monitoring (see the Monitoring section below)
  awardees: null, awAdmin: null, awDraft: null,
  ai: null, perms: null, mon: null, rep: null, score: null, request: null, myPlans: {}, planId: null, planEdit: null, weekPlans: {}, plansKey: "", headPlans: {}, headsKey: "", me: null, meLoaded: false,
  sections: null, personnel: {}, attendance: {}, aor: {}, dll: {}, monitors: {}, requests: {}, dllDrafts: {}, watches: {},
  records: {}, recEdit: null, recPhotos: {}, recKind: "ilaw", recDirty: false
};
let auth, db;

// ---------- Boot ----------
initFx();
const configured = !String(firebaseConfig.apiKey || "").startsWith("PASTE");
if (!configured) {
  renderSetup();
} else {
  const fb = initializeApp(firebaseConfig);
  auth = getAuth(fb);
  db = getFirestore(fb);
  onAuthStateChanged(auth, onUser);
  loadAwardees();
}

async function onUser(u) {
  state.unsubs.forEach((f) => f());
  Object.values(state.watches).forEach((f) => f());
  Object.assign(state, {
    user: u, role: null, profile: null, mustChange: false, app: null, review: null, loaded: false, myApps: {}, myReviews: {}, cur: null,
    apps: {}, reviews: {}, selected: null, drafts: {}, tab: "main", unsubs: [], linkDrafts: {}, folderDraft: null, folderCheck: null, checking: false,
    ai: null, myPlans: {}, planId: null, planEdit: null, weekPlans: {}, plansKey: "", headPlans: {}, headsKey: "", perms: null, mon: freshMon(), rep: freshRep(), score: { from: schoolYearStart(), to: todayIso(), ptype: "teaching", key: "", loading: false }, request: null, me: null, meLoaded: false,
    sections: null, personnel: {}, attendance: {}, aor: {}, dll: {}, monitors: {}, requests: {}, dllDrafts: {}, watches: {},
  records: {}, recEdit: null, recPhotos: {}, recKind: "ilaw", recDirty: false
  });
  if (!u) { state.authMode = "login"; return render(); }
  if (!u.emailVerified) return render();

  // Accounts made with a temporary password create their own before anything else opens.
  try { state.mustChange = (await getDoc(doc(db, "mustChangePassword", u.email))).exists(); } catch (e) { state.mustChange = false; }
  if (state.user !== u) return; // signed out meanwhile
  if (state.mustChange) return render();

  let isAdmin = false;
  try { isAdmin = (await getDoc(doc(db, "admins", u.email))).exists(); } catch (e) { isAdmin = false; }
  const perms = isAdmin ? { admin: true, hr: true, clinic: true, dll: true, subjects: SUBJECTS.slice() } : await loadPerms(u.email);
  if (state.user !== u) return; // signed out meanwhile
  state.role = isAdmin ? "admin" : "awardee";
  state.perms = perms;
  // Clinic and Head / Master Teachers land on Monitoring.
  state.tab = isAdmin ? "main" : perms ? "monitor" : "home";
  // Back from a PayMongo top-up: open ILAW Assist and confirm the payment.
  const back = new URLSearchParams(location.search);
  if (TEACHER_TOOLS && (back.get("aipaid") || back.get("aitopup"))) {
    history.replaceState(null, "", location.pathname);
    state.tab = "ai";
    if (back.get("aipaid")) setTimeout(aiConfirmTopup, 500); else setTimeout(() => toast("Top-up cancelled."), 500);
  }
  startMonitoring();
  if (!isAdmin) {
    // Live: access granted or removed by an admin applies without signing in again.
    state.unsubs.push(onSnapshot(doc(db, "monitors", u.email), (d) => {
      const p = permsFrom(d);
      if (JSON.stringify(p) === JSON.stringify(state.perms)) return;
      if (p && !state.perms) toast("Monitoring access granted. See the Monitoring tab.");
      state.perms = p;
      if (!p && (state.tab === "monitor" || state.tab === "reports")) state.tab = "home";
      restartMonitoring();
      render();
    }, () => {}));
    // Own personnel entry; older accounts are asked once to choose their position.
    state.unsubs.push(onSnapshot(doc(db, "personnel", u.uid), (d) => {
      const first = !state.meLoaded;
      state.me = d.exists() ? d.data() : null;
      state.meLoaded = true;
      if (first && (!state.me || needsSubjects())) openProfile(true);
      render();
    }, () => { state.meLoaded = true; }));
    state.unsubs.push(onSnapshot(doc(db, "accessRequests", u.email), (d) => {
      state.request = d.exists() ? d.data() : null;
      render();
    }, () => {}));
  }

  if (isAdmin) {
    const demoQ = (col) => (isDemoEmail(u.email) ? query(collection(db, col), where("demo", "==", true)) : collection(db, col));
    state.unsubs.push(onSnapshot(demoQ("applications"), (snap) => {
      state.apps = {};
      snap.forEach((d) => { state.apps[d.id] = { ...d.data(), uid: d.data().uid || d.id, id: d.id }; });
      state.loaded = true;
      render();
    }, (e) => toast(errorText(e), "error")));
    state.unsubs.push(onSnapshot(demoQ("reviews"), (snap) => {
      state.reviews = {};
      snap.forEach((d) => { state.reviews[d.id] = d.data(); });
      render();
    }, (e) => toast(errorText(e), "error")));
  } else {
    try {
      const p = await getDoc(doc(db, "users", u.uid));
      state.profile = p.exists() ? p.data() : null;
    } catch (e) { state.profile = null; }
    // A person can apply for several awards: one application per award (ID uid_award; older ones use the uid).
    const reviewSubs = {};
    state.unsubs.push(onSnapshot(query(collection(db, "applications"), where("uid", "==", u.uid)), (snap) => {
      state.myApps = {};
      snap.forEach((d) => { state.myApps[d.id] = { ...d.data(), id: d.id }; });
      for (const id of Object.keys(state.myApps)) {
        if (reviewSubs[id]) continue;
        reviewSubs[id] = onSnapshot(doc(db, "reviews", id), (r) => {
          if (r.exists()) state.myReviews[id] = r.data(); else delete state.myReviews[id];
          render();
        }, () => {});
        state.unsubs.push(reviewSubs[id]);
      }
      state.loaded = true;
      render();
    }, (e) => toast(errorText(e), "error")));
  }
  render();
}

// The application shown on "My Awards": the one picked, else the first one.
const myAppList = () => Object.values(state.myApps).sort((a, b) => ((a.createdAt && a.createdAt.seconds) || 0) - ((b.createdAt && b.createdAt.seconds) || 0) || a.award.localeCompare(b.award));
function syncCurrent() {
  if (state.role === "admin") return;
  const list = myAppList();
  if (!state.myApps[state.cur]) state.cur = list.length ? list[0].id : null;
  state.app = state.cur ? state.myApps[state.cur] : null;
  state.review = state.cur ? state.myReviews[state.cur] || null : null;
}
const appIdFor = (key) => `${state.user.uid}_${key}`;
const myAppFor = (key) => myAppList().find((a) => a.award === key);

const isDemoEmail = (e) => /@svnhs-demo\.ph$/i.test(e || "");

const myName = () => (state.profile && state.profile.name) || (state.user && state.user.displayName) || (state.user && state.user.email) || "";

// ---------- Rendering ----------
function render() {
  // Keep focus and caret on re-render (live updates can arrive while typing).
  const ae = document.activeElement;
  const keep = ae && ae.id && "value" in ae ? { id: ae.id, s: ae.selectionStart } : null;

  syncCurrent();
  renderHeader();
  if (!state.user) renderAuth();
  else if (!state.user.emailVerified) renderVerify();
  else if (state.mustChange) renderNewPassword();
  else if (!state.role || !state.loaded) main.innerHTML = `<div class="py-24 text-center text-slate-400 text-sm">Loading your account…</div>`;
  else if (state.tab === "guide") renderGuide();
  else if (state.tab === "monitor" && state.perms) renderMonitor();
  else if (state.tab === "reports" && state.perms && TYPED_MONITORING) renderReports();
  else if (state.tab === "scores" && state.perms && state.perms.admin) renderScores();
  else if (state.tab === "records" && state.perms && state.perms.admin) renderRecords();
  else if (state.tab === "upreports" && state.perms && state.perms.admin) renderUpReports();
  else if (state.tab === "certs" && state.perms && state.perms.admin) renderScores();
  else if (TEACHER_TOOLS && state.tab === "plans") renderPlans();
  else if (state.tab === "showcase" && state.role === "admin") renderShowcaseAdmin();
  else if (TEACHER_TOOLS && state.tab === "ai") renderAi();
  else if (state.role === "admin") (state.selected ? renderReview() : renderAdmin());
  else (state.tab === "home" || !state.app ? renderPicker() : renderAwardee());
  icons();
  enterView(main, [state.user ? state.user.uid : "", state.user && state.user.emailVerified, state.role, state.loaded, state.tab, state.selected,
    state.mon && state.mon.view, state.mon && state.mon.attMode].join("|"));
  reveal(main);
  if (document.getElementById("hero-verse")) {
    showHeroVerse(false);
    if (!verseTimer) verseTimer = setInterval(() => showHeroVerse(true), 15000);
  }
  const sky = document.getElementById("ld-canvas");
  if (sky && !sky.dataset.on) { sky.dataset.on = "1"; constellation(sky); }

  if (keep) {
    const el = document.getElementById(keep.id);
    if (el) { el.focus(); try { el.setSelectionRange(keep.s, keep.s); } catch (e) { /* not a text input */ } }
  }
}

// Shell (after the CKSS Client Portal): dark sidebar with grouped links, white top bar with who is signed in.
let navShown = "";
function renderHeader() {
  const side = $("#sidebar");
  const box = $("#userbox");
  document.body.classList.toggle("signed-out", !state.user);
  if (!state.user) { side.innerHTML = ""; box.innerHTML = ""; navShown = ""; return; }

  const roleName = state.role === "admin" ? "Admin" : state.perms ? PERM_LABELS.filter(([k]) => state.perms[k]).map(([, t]) => t).join(" · ") || "Awardee" : "Awardee";
  const dept = (state.me && state.me.position) || (state.profile && state.profile.position) || "";
  box.innerHTML = `<button data-act="profile" title="My profile" class="text-right leading-tight hover:opacity-80 max-w-[60vw] sm:max-w-xs">
      <div class="font-semibold text-sm truncate">${esc(myName())}</div>
      <div class="text-xs text-brand-500 truncate">${esc(roleName)}${dept ? " · " + esc(dept) : ""} · San Vicente NHS</div></button>
    ${state.role === "admin" ? `<span class="hidden sm:inline-flex px-2.5 py-1 rounded-full text-xs font-semibold bg-blue-50 text-depedGold-500 border border-blue-200">PRAISE Committee</span>` : ""}
    <button data-act="tab" data-tab="guide" class="${btnLight} hidden sm:inline-flex">Guidelines</button>
    <button data-act="signout" class="${btnLight}">Sign out</button>`;

  const groups = [];
  if (state.role) {
    groups.push(["", state.role === "admin"
      ? [["main", "Applicants", "users"], ["showcase", "Awardee showcase", "images"]]
      : [["home", "Choose awards", "layout-list"], ["main", `My Awards${myAppList().length ? ` (${myAppList().length})` : ""}`, "award"]]]);
    // Teacher tools (Lesson planning, ILAW Assist) are turned off: set TEACHER_TOOLS to true to bring them back.
    if (TEACHER_TOOLS && (state.role === "admin" || myPType() !== "nonteaching")) groups.push(["Teacher tools", [["plans", "Lesson planning", "notebook-pen"], ["ai", `ILAW Assist${state.ai && state.ai.me ? ` (${state.ai.me.credits})` : ""}`, "sparkles"]]]);
    if (state.perms) groups.push(["Monitoring", [
      ...(state.perms.admin ? [["records", "Uploaded records", "upload"]] : []),
      ["monitor", TYPED_MONITORING ? "Monitoring" : "Personnel & access", TYPED_MONITORING ? "clipboard-check" : "users"],
      ...(TYPED_MONITORING ? [["reports", "Reports", "printer"]] : []),
      ...(state.perms.admin ? [["scores", "Scoreboard & awards", "medal"]] : []),
      ...(state.perms.admin && !TYPED_MONITORING ? [["upreports", "Reports", "printer"], ["certs", "Certificates", "file-badge"]] : [])]]);
    groups.push(["Help", [["guide", "Guidelines", "book-open"]]]);
  }
  let i = 0;
  side.innerHTML = `<a href="./" data-act="home" title="Go to home page" class="flex items-center gap-2.5 lg:px-1.5 mr-auto lg:mr-0 min-w-0">
      <img src="logo.png" alt="BLESS seal" class="w-9 h-9 rounded-full bg-white p-0.5 flex-shrink-0">
      <span class="min-w-0 leading-tight"><span class="block text-white font-semibold text-[0.95rem] truncate">San Vicente NHS</span>
        <span class="ld-kicker !text-[0.66rem] text-[#7d8590]">BLESS PRAISE Portal</span></span></a>
    <nav class="flex flex-wrap lg:flex-col gap-0.5 w-full lg:w-auto">${groups.map(([label, items]) => `
      ${label ? `<div class="hidden lg:block ld-kicker text-[#7d8590] px-2.5 pt-3 pb-1">${label}</div>` : ""}
      ${items.map(([id, text, icon]) => `<button data-act="tab" data-tab="${id}" style="--i:${i++}" class="nav-btn ${state.tab === id || (id === "main" && state.role === "admin" && state.tab === "home") ? "active" : ""} flex items-center gap-2.5 px-2.5 py-2 rounded-[7px] text-[0.92rem] text-left transition-colors">
        <i data-lucide="${icon}" class="w-[17px] h-[17px] opacity-85 flex-shrink-0"></i>${text}</button>`).join("")}`).join("")}
    </nav>`;
  // Nav slides in once per sign-in.
  const key = state.user.uid + "|" + state.role;
  if (state.role && key !== navShown) {
    navShown = key;
    side.classList.remove("nav-enter"); void side.offsetWidth; side.classList.add("nav-enter");
  }
}

function renderSetup() {
  main.innerHTML = `<div class="max-w-xl mx-auto bg-white rounded-[10px] border border-amber-300 shadow-sm p-6">
    <div class="text-xs font-bold uppercase tracking-wider text-amber-700">Setup needed</div>
    <h2 class="text-xl font-bold text-slate-900 mt-1">Connect Firebase</h2>
    <p class="text-sm text-slate-600 mt-2">Paste your Firebase config into <code class="px-1.5 py-0.5 rounded bg-slate-100 text-brand-900 font-semibold">firebase-config.js</code>.
    Steps are in <code class="px-1.5 py-0.5 rounded bg-slate-100 text-brand-900 font-semibold">README.md</code>.</p>
  </div>`;
}

// ----- Sign in / Create account -----
function field(id, label, type = "text", extra = "") {
  return `<div><label for="${id}" class="block text-xs font-semibold text-slate-700 mb-1">${label}</label>
    <input id="${id}" name="${id}" type="${type}" ${extra} class="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 focus:ring-2 focus:ring-blue-500 focus:border-blue-500"></div>`;
}

let heroPlayed = false;
// Bible verse on the sign-in page: a random one each visit, then a new one every 15 seconds.
let verseAt = Math.floor(Math.random() * VERSES.length), verseTimer = null;
function showHeroVerse(next) {
  const el = document.getElementById("hero-verse");
  if (!el) return;
  if (next) verseAt++;
  const [text, ref] = VERSES[verseAt % VERSES.length];
  el.style.opacity = 0;
  setTimeout(() => { el.innerHTML = `"${esc(text)}" <span class="not-italic font-semibold text-[#2bd47a]">- ${esc(ref)}</span>`; el.style.opacity = 1; }, next ? 400 : 0);
}
function renderAuth() {
  const mode = state.authMode;
  const tab = (m, label) => `<button type="button" data-act="auth-mode" data-mode="${m}" class="flex-1 py-1.5 text-sm font-semibold rounded-md transition ${mode === m ? "bg-white/10 text-white" : "text-[#8b94a4] hover:text-white"}">${label}</button>`;
  let body;
  if (mode === "signup") {
    body = `${field("su-name", "Full name", "text", 'required maxlength="120" placeholder="Juan Dela Cruz" autocomplete="name"')}
      ${positionFields("su", "", "")}
      <div>${lbl("su-role", "Sign up as")}${selectBox("su-role", "su-role", SIGNUP_ROLES.map(([k, t]) => [k, t]), "", "w-full")}
        <p id="su-role-note" class="hidden text-[11px] text-slate-500 mt-1">An admin approves this before the Monitoring tab opens. You can still apply for awards: they follow the position you chose above, so a teacher in charge of the clinic picks their teaching position.</p></div>
      <div id="su-subjects" class="hidden"><div class="text-xs font-semibold text-slate-700 mb-1.5">Subject areas you monitor</div>
        <div class="grid grid-cols-2 gap-1.5">${subjectChecks("su-subject", [])}</div></div>
      ${field("su-email", "Email", "email", 'required autocomplete="email" placeholder="name@deped.gov.ph"')}
      ${field("su-pass", "Password", "password", 'required minlength="6" autocomplete="new-password"')}
      <button class="w-full py-2.5 mt-1 rounded-lg bg-[#5598e7] hover:brightness-110 text-[#07090d] text-sm font-semibold transition">Create account</button>`;
  } else if (mode === "reset") {
    body = `<p class="text-sm text-slate-600">We'll email you a link to set a new password.</p>
      ${field("rs-email", "Email", "email", 'required autocomplete="email"')}
      <button class="w-full py-2.5 mt-1 rounded-lg bg-[#5598e7] hover:brightness-110 text-[#07090d] text-sm font-semibold transition">Send reset link</button>
      <button type="button" data-act="auth-mode" data-mode="login" class="w-full text-xs font-semibold text-depedGold-500 hover:underline">Back to sign in</button>`;
  } else {
    body = `${field("li-email", "Email", "email", 'required autocomplete="email"')}
      ${field("li-pass", "Password", "password", 'required autocomplete="current-password"')}
      <button class="w-full py-2.5 mt-1 rounded-lg bg-[#5598e7] hover:brightness-110 text-[#07090d] text-sm font-semibold transition">Sign in</button>
      <button type="button" data-act="auth-mode" data-mode="reset" class="w-full text-xs font-semibold text-depedGold-500 hover:underline">Forgot password?</button>`;
  }
  // Sign-in (after the CKSS Client Portal): dark stage with the network animation, headline on the left,
  // a glassy sign-in card on the right. The headline animation plays on the first visit only.
  const played = heroPlayed;
  heroPlayed = true;
  main.innerHTML = `
    <section class="ld-hero ${played ? "ld-played" : ""} relative min-h-screen overflow-hidden text-[#e9eef6]">
      <canvas id="ld-canvas" class="absolute inset-0 w-full h-full" aria-hidden="true"></canvas>
      <div class="relative z-10 min-h-screen max-w-[1280px] mx-auto grid grid-cols-1 lg:grid-cols-[minmax(0,1.15fr)_minmax(320px,420px)] gap-7 lg:gap-24 items-center content-center px-4 sm:px-[6vw] py-14 lg:py-16">
        <div>
          <div class="ld-fade inline-flex items-center gap-3 bg-white rounded-xl px-3 py-2 shadow-lg" style="--d:.05s">
            <img src="logo.png" alt="BLESS seal" class="w-11 h-11 rounded-full">
            <span class="leading-tight text-brand-950"><span class="block font-bold text-[0.95rem]">San Vicente NHS</span><span class="block text-[11px] text-brand-500">DepEd Region XI · SDO Panabo City</span></span>
          </div>
          <div class="ld-fade ld-kicker mt-3 text-[#b3bccb]" style="--d:.15s">BLESS PRAISE Portal</div>
          <h2 class="mt-5 font-bold leading-[1.02] tracking-[-0.035em] text-white text-[clamp(2.6rem,6.4vw,5.6rem)]">
            <span class="ld-word" style="--i:0"><span>Excellence</span></span><br><span class="ld-word" style="--i:1"><span class="ld-grad">isn’t luck.</span></span>
          </h2>
          <p class="ld-fade mt-5 max-w-[30rem] text-[#b3bccb] text-[clamp(0.98rem,1.4vw,1.12rem)] leading-relaxed" style="--d:.8s">Every MOV linked. Every award verified. Attendance, AOR and ILAW lesson plans monitored in one place.</p>
          <div class="ld-fade mt-6 max-w-[32rem] border-l-2 border-[#2bd47a] pl-4" style="--d:1.1s"><p id="hero-verse" class="text-sm italic leading-relaxed text-[#e9eef6] transition-opacity duration-500"></p></div>
        </div>
        <div class="ld-fade ld-auth lg:justify-self-end w-full max-w-none lg:max-w-[420px]" style="--d:.45s">
          <div class="rounded-[10px] border border-white/10 bg-[rgba(17,21,29,0.78)] backdrop-blur-xl shadow-[0_30px_80px_rgba(0,0,0,0.45)] p-6 sm:p-8 max-h-[calc(100dvh-2rem)] overflow-y-auto">
            <h1 class="text-2xl font-bold text-white">${mode === "signup" ? "Create account" : mode === "reset" ? "Reset password" : "Sign in"}</h1>
            <p class="text-sm text-[#b3bccb] mt-1 mb-5">BLESS PRAISE Portal</p>
            ${mode === "reset" ? "" : `<div class="flex p-1 bg-black/30 border border-white/10 rounded-lg mb-5">${tab("login", "Sign in")}${tab("signup", "Create account")}</div>`}
            <form id="auth-form" data-mode="${mode}" class="space-y-3" novalidate>
              <div id="auth-error" class="hidden text-xs font-semibold text-[#ff7b7b] bg-red-500/10 border border-red-400/30 rounded-lg px-3 py-2"></div>
              ${body}
            </form>
          </div>
        </div>
      </div>
    </section>
    <div id="aw-show">${publicShowcase()}</div>`;
}

async function handleAuthSubmit(form) {
  const err = $("#auth-error");
  const showErr = (m) => { err.textContent = m; err.classList.remove("hidden"); };
  const v = (id) => (form.querySelector("#" + id) ? form.querySelector("#" + id).value.trim() : "");
  const btn = form.querySelector("button:not([type=button])");
  btn.disabled = true;
  try {
    if (form.dataset.mode === "signup") {
      const name = v("su-name");
      if (!name) return showErr("Enter your full name.");
      const position = v("su-position"), dept = v("su-dept");
      const posErr = positionError(position, dept);
      if (posErr) return showErr(posErr);
      const role = v("su-role");
      const subjects = [...form.querySelectorAll("input[name=su-subject]:checked")].map((i) => i.value);
      if (role === "dll" && !subjects.length) return showErr("Pick the subject areas you monitor.");
      const cred = await createUserWithEmailAndPassword(auth, v("su-email"), form.querySelector("#su-pass").value);
      await updateProfile(cred.user, { displayName: name });
      await setDoc(doc(db, "users", cred.user.uid), {
        name, position, dept, email: cred.user.email, createdAt: serverTimestamp()
      });
      // Every account is on the personnel list (attendance, ILAW).
      await savePersonnelEntry(cred.user, name, position, dept);
      // Clinic / Head-Master Teacher: ask an admin for Monitoring access.
      if (role) await sendAccessRequest(cred.user.email, name, position, { hr: false, clinic: role === "clinic", dll: role === "dll", subjects: role === "dll" ? subjects : [] });
      await sendEmailVerification(cred.user);
      render();
    } else if (form.dataset.mode === "reset") {
      await sendPasswordResetEmail(auth, v("rs-email"));
      toast("Reset link sent. Check your inbox.");
      state.authMode = "login";
      render();
    } else {
      await signInWithEmailAndPassword(auth, v("li-email"), form.querySelector("#li-pass").value);
    }
  } catch (e) {
    showErr(errorText(e));
  } finally {
    btn.disabled = false;
  }
}

function renderVerify() {
  main.innerHTML = `<div class="max-w-md mx-auto py-4">
    <div class="bg-white rounded-[10px] border border-slate-200 shadow-sm p-6 text-center">
      <div class="w-12 h-12 rounded-full bg-blue-50 text-blue-700 flex items-center justify-center mx-auto mb-3"><i data-lucide="mail-check" class="w-6 h-6"></i></div>
      <h2 class="text-lg font-bold text-slate-900">Verify your email</h2>
      <p class="text-sm text-slate-600 mt-1">We sent a link to <strong class="text-brand-900">${esc(state.user.email)}</strong>.<br>Open it, then tap <strong>Continue</strong>.</p>
      <p class="text-xs text-amber-700 mt-2">Not there? Check <strong>Spam</strong>.</p>
      <div class="mt-5 flex flex-col gap-2">
        <button data-act="verify-continue" class="py-3 rounded-lg bg-depedGold-500 hover:bg-depedGold-600 text-white text-sm font-bold shadow-sm transition-colors">Continue</button>
        <button data-act="verify-resend" class="py-2 text-xs font-semibold text-depedGold-500 hover:underline">Resend link</button>
      </div>
    </div>
  </div>`;
}

// First sign-in with a temporary password: choose a new one.
function renderNewPassword() {
  main.innerHTML = `<div class="max-w-md mx-auto py-4">
    <form id="newpass-form" novalidate class="bg-white rounded-[10px] border border-slate-200 shadow-sm p-6 space-y-3">
      <div class="text-center">
        <div class="w-12 h-12 rounded-full bg-blue-50 text-blue-700 flex items-center justify-center mx-auto mb-3"><i data-lucide="key-round" class="w-6 h-6"></i></div>
        <h2 class="text-lg font-bold text-slate-900">Create your new password</h2>
        <p class="text-sm text-slate-600 mt-1">Your temporary password is only for your first sign-in. Choose one that only you know.</p>
      </div>
      <div id="newpass-error" class="hidden text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2"></div>
      ${field("np-pass", "New password", "password", 'required minlength="8" autocomplete="new-password"')}
      ${field("np-again", "Type it again", "password", 'required minlength="8" autocomplete="new-password"')}
      <p class="text-xs text-slate-500">Use at least 8 characters.</p>
      <button class="w-full py-3 rounded-lg bg-depedGold-500 hover:bg-depedGold-600 text-white text-sm font-bold shadow-sm transition-colors">Save new password</button>
    </form>
  </div>`;
}
async function saveNewPassword(form) {
  const err = $("#newpass-error");
  const showErr = (m) => { err.textContent = m; err.classList.remove("hidden"); };
  const pass = form.querySelector("#np-pass").value, again = form.querySelector("#np-again").value;
  if (pass.length < 8) return showErr("Use at least 8 characters.");
  if (pass !== again) return showErr("The two passwords don't match.");
  const btn = form.querySelector("button");
  btn.disabled = true;
  try {
    await updatePassword(state.user, pass);
    await deleteDoc(doc(db, "mustChangePassword", state.user.email));
    toast("New password saved.");
    onUser(state.user);
  } catch (e) {
    btn.disabled = false;
    if (e.code === "auth/requires-recent-login") {
      toast("Please sign in again with your temporary password.", "warn");
      return signOut(auth);
    }
    showErr(errorText(e));
  }
}

// ----- Awardee: choose award -----

// Each award has an award-style Material icon (trophy, medal, badge…).
const AWARD_STYLE = {
  "cat-teach-1": { icon: "emoji_events" },
  "cat-teach-2": { icon: "military_tech" },
  "cat-teach-3": { icon: "workspace_premium" },
  "cat-teach-4": { icon: "stars" },
  "cat-teach-5": { icon: "verified" },
  "cat-teach-6": { icon: "star" },
  "cat-teach-7": { icon: "local_police" },
  "cat-nonteach-1": { icon: "auto_awesome" },
  "cat-nonteach-2": { icon: "diamond" },
  "cat-nonteach-3": { icon: "verified_user" },
  "cat-nonteach-4": { icon: "stars" },
  "cat-special-1": { icon: "local_activity" },
  "cat-special-2": { icon: "military_tech" }
};

// Teaching personnel may only pick Teaching awards, non-teaching only Non-Teaching awards;
// Special Recognitions are open to both. The type comes from the position (firestore.rules checks it too).
const awardType = (k) => (k.startsWith("cat-teach-") ? "teaching" : k.startsWith("cat-nonteach-") ? "nonteaching" : "");
const myPType = () => (state.me && state.me.type) || (state.profile && state.profile.position ? positionType(state.profile.position) : "");
const canPick = (k) => !awardType(k) || awardType(k) === myPType();
const PTYPE_NAME = { teaching: "Teaching Personnel", nonteaching: "Non-Teaching Personnel" };

// Awards are a list inside a card per group (after CKSS's action-item lists), not tiles.
function renderPicker() {
  const mine = myPType();
  const position = (state.me && state.me.position) || (state.profile && state.profile.position) || "";
  const apps = myAppList();
  // Groups this person can choose from come first.
  const isClosed = (g) => (canPick(g.keys[0]) ? 0 : 1);
  main.innerHTML = `${profileBar()}${staffBar()}
    <div class="flex flex-wrap items-start justify-between gap-4 mb-5">
      <div class="min-w-0">
        <h2 class="text-[1.6rem] font-bold tracking-tight leading-tight text-brand-950">Choose your awards</h2>
        <p class="mt-1 text-[0.92rem] text-brand-600">Apply for as many awards as you qualify for. Each award is reviewed separately. The ${CATEGORIES[GENERAL].items.length} General MOVs are shared by all your awards.</p>
      </div>
      ${apps.length ? `<button data-act="go-award" class="${btnDark}">My Awards (${apps.length})<i data-lucide="arrow-right" class="w-4 h-4"></i></button>` : ""}
    </div>
    <div class="space-y-4">
      ${[...AWARD_GROUPS].sort((x, y) => isClosed(x) - isClosed(y)).map((g) => {
        const gType = awardType(g.keys[0]);
        const closed = gType && gType !== mine;
        const note = !closed ? "" : mine
          ? `<div class="mx-5 mb-2 flex items-center gap-2 text-sm text-brand-600"><i data-lucide="lock" class="w-4 h-4 flex-shrink-0"></i>Only for ${PTYPE_NAME[gType]}. Your position${position ? ` (${esc(position)})` : ""} is ${PTYPE_NAME[mine]}.</div>`
          : `<div class="mx-5 mb-2 flex items-center gap-2 text-sm text-brand-600"><i data-lucide="lock" class="w-4 h-4 flex-shrink-0"></i>Choose your position in <button data-act="profile" class="text-depedGold-500 hover:underline">My profile</button> first.</div>`;
        return panel(`${panelHead(g.name, `<span class="text-sm text-brand-500">${closed ? "Not available" : `${g.keys.length} awards`}</span>`)}${note}
        <ul class="px-3 pb-2 divide-y divide-black/10 ${closed ? "opacity-50" : ""}">
          ${g.keys.map((k) => {
            const a = awardName(k);
            const applied = myAppFor(k);
            const n = CATEGORIES[k].items.length;
            const tag = applied ? `<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-blue-50 text-depedGold-500 border border-blue-200">Applied · ${STATUS[statusOf(applied, state.myReviews[applied.id])].label}</span>` : "";
            return `<li><button data-act="pick" data-key="${k}" title="${closed && !applied ? `Only for ${PTYPE_NAME[gType]}` : `${esc(a.local || a.name)} · ${n} MOVs`}" ${closed && !applied ? 'aria-disabled="true"' : ""}
              class="group w-full flex items-center gap-3.5 px-2 py-3 text-left rounded-lg ${closed && !applied ? "cursor-not-allowed" : "hover:bg-brand-100"} transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-depedGold-500">
              <span class="w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0 ${applied ? "bg-depedGold-500 text-white" : "bg-blue-50 text-depedGold-500"}"><span class="material-icons !text-[20px]">${AWARD_STYLE[k].icon}</span></span>
              <span class="flex-1 min-w-0">
                <span class="flex flex-wrap items-center gap-2"><span class="font-semibold text-brand-950">${esc(a.name)}</span>${tag}</span>
                ${a.local ? `<span class="block text-sm text-brand-500 truncate">${esc(a.local)}</span>` : ""}
              </span>
              <span class="flex-shrink-0 text-sm text-brand-600 tabular whitespace-nowrap">${applied ? "Open" : `${n} MOVs`}</span>
              <i data-lucide="${closed && !applied ? "lock" : applied ? "arrow-right" : "plus"}" class="w-4 h-4 text-brand-500 flex-shrink-0"></i>
            </button></li>`;
          }).join("")}
        </ul>`);
      }).join("")}
    </div>`;
}

function confirmPick(key) {
  const a = awardName(key);
  const total = CATEGORIES[GENERAL].items.length + CATEGORIES[key].items.length;
  openModal(`<div class="p-6 space-y-3">
    <h3 class="text-lg font-bold text-slate-900">Add this award?</h3>
    <div class="rounded-xl bg-slate-50 border border-slate-200 p-4">
      <div class="font-bold text-brand-900">${esc(a.name)}</div>
      ${a.local ? `<div class="font-serif italic text-sm text-depedGold-600">${esc(a.local)}</div>` : ""}
      <div class="mt-2 text-xs"><span class="font-bold text-blue-700">${total} MOVs</span> to accomplish</div>
    </div>
    <p class="text-xs text-slate-500">Your General MOVs are shared, so only the award's own MOVs are new. You can remove an award <strong class="text-slate-700">until you submit it</strong>.</p>
  </div>
  <div class="bg-slate-50 px-6 py-3.5 border-t border-slate-200 flex justify-end gap-2">
    <button data-close class="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900">Cancel</button>
    <button data-act="confirm-pick" data-key="${key}" class="px-5 py-2.5 bg-depedGold-500 hover:bg-depedGold-600 text-white rounded-lg text-sm font-semibold transition-colors">Add award</button>
  </div>`);
}

async function savePick(key) {
  const id = appIdFor(key);
  // Start with the General MOVs and folder already found for another award.
  const other = myAppList().find((a) => a.folder) || myAppList()[0];
  const general = {};
  if (other) Object.entries(other.items || {}).forEach(([k, v]) => { if (k.startsWith(GENERAL + "_")) general[k] = v; });
  try {
    await setDoc(doc(db, "applications", id), {
      uid: state.user.uid, name: myName(), dept: (state.profile && state.profile.dept) || "",
      award: key, items: general, ...(other && other.folder ? { folder: other.folder } : {}), ...demoMark(),
      createdAt: serverTimestamp(), updatedAt: serverTimestamp()
    });
    state.cur = id;
    state.tab = "main";
    closeModal();
    toast("Award added. Its MOVs are listed under My Awards.");
  } catch (e) {
    toast(errorText(e), "error");
  }
}

function confirmRemoveAward() {
  const app = state.app;
  if (!app || app.submittedAt) return;
  openModal(`<div class="p-6 space-y-3">
    <h3 class="text-lg font-bold text-slate-900">Remove this award?</h3>
    <p class="text-sm text-slate-600"><strong>${esc(awardName(app.award).name)}</strong> will be removed from your awards. The files in your Drive folder stay.</p>
  </div>
  <div class="bg-slate-50 px-6 py-3.5 border-t border-slate-200 flex justify-end gap-2">
    <button data-close class="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900">Cancel</button>
    <button data-act="remove-award-yes" class="px-5 py-2.5 bg-red-600 hover:bg-red-700 text-white rounded-lg text-sm font-semibold">Remove award</button>
  </div>`);
}
async function removeAward() {
  const app = state.app;
  if (!app || app.submittedAt) return;
  try {
    await deleteDoc(doc(db, "applications", app.id));
    state.cur = null;
    closeModal();
    toast("Award removed");
  } catch (e) {
    toast(errorText(e), "error");
  }
}

// ----- Awardee: MOVs checklist -----
// Each teacher keeps every MOV in ONE Google Drive folder, shared "Anyone with the link", with each file
// named to a set format. The portal lists the exact file names, then reads the folder (Drive API) and
// marks each MOV found, wrongly named, or missing.

// File name: <code>_<SURNAME-Initial>_<Short-Title>.<any extension>, e.g. G01_REYES-J_Nomination-Form.pdf
const NAME_PARTICLES = new Set(["de", "del", "dela", "la", "las", "los", "delos", "san", "santa", "sta", "sto", "van", "von", "da", "di", "dos"]);
const NAME_SUFFIX = /^(jr|sr|ii|iii|iv|v)\.?$/i;
function nameTag(full) {
  const w = String(full || "").replace(/\([^)]*\)/g, " ").replace(/,/g, " ").split(/\s+/).filter((x) => x && !NAME_SUFFIX.test(x));
  if (!w.length) return "NAME";
  let i = w.length - 1;
  while (i > 1 && NAME_PARTICLES.has(w[i - 1].toLowerCase())) i--;
  const clean = (t) => t.normalize("NFD").replace(/[^A-Za-z]/g, "");
  const surname = w.slice(i).map(clean).join("").toUpperCase() || "NAME";
  return w.length > 1 ? `${surname}-${clean(w[0]).charAt(0).toUpperCase()}` : surname;
}
const TITLE_SKIP = new Set(["of", "the", "and", "or", "a", "an", "to", "in", "on", "for", "by", "as", "all", "containing", "submitted", "latest", "updated", "accomplished", "recent", "if", "applicable"]);
function shortTitle(text) {
  const words = String(text).replace(/\([^)]*\)/g, " ").split("/")[0].split(/\s+/)
    .map((w) => w.replace(/[^A-Za-z0-9]/g, "")).filter((w) => w && !TITLE_SKIP.has(w.toLowerCase()));
  return words.slice(0, 3).map((w) => (w === w.toUpperCase() ? w : w[0].toUpperCase() + w.slice(1))).join("-") || "MOV";
}
// Award code: T1–T7 teaching, N1–N4 non-teaching, S1–S2 special. One folder can hold several awards' files.
const awardCode = (key) => { const m = String(key).match(/^cat-(teach|nonteach|special)-(\d+)$/); return m ? { teach: "T", nonteach: "N", special: "S" }[m[1]] + m[2] : "A"; };
const movCode = (cat, i) => (cat === GENERAL ? `G${pad(i + 1)}` : `${awardCode(cat)}-${pad(i + 1)}`);
function movRows(app) {
  const tag = nameTag(app.name);
  return [GENERAL, app.award].flatMap((cat) => CATEGORIES[cat].items.map((text, i) => {
    const code = movCode(cat, i);
    return { key: `${cat}_${i}`, cat, i, text, code, file: `${code}_${tag}_${shortTitle(text)}` };
  }));
}
const baseName = (n) => String(n).replace(/\.[A-Za-z0-9]{1,5}$/, "").trim().toLowerCase();
const folderId = (u) => {
  const m = String(u || "").trim().match(/^https:\/\/drive\.google\.com\/(?:drive\/(?:u\/\d+\/)?folders\/|open\?(?:\S*&)?id=)([A-Za-z0-9_-]{20,})/);
  return m ? m[1] : "";
};
const folderHref = (u) => (folderId(u) ? String(u).trim() : "");

const savedItem = (key) => (state.app.items || {})[key] || {};
// Teachers edit freely before submitting; afterwards only when the committee sends it back.
function canEditLinks(app = state.app, review = state.review) {
  if (!app.submittedAt) return true;
  const st = statusOf(app, review);
  return st === "compliance" || st === "incomplete";
}
function linkReadiness() {
  const rows = checklist(state.app.award);
  const ready = rows.filter((r) => hasLink(savedItem(r.key))).length;
  return { total: rows.length, ready, all: ready === rows.length };
}

// Read the folder and match each required file name.
async function checkFolder() {
  if (!canEditLinks()) return toast("Your files are locked while the committee reviews.", "warn");
  const link = (state.folderDraft ?? state.app.folder ?? "").trim();
  const id = folderId(link);
  if (!id) return toast("Paste the link of your Google Drive folder (it has /folders/ in it).", "warn");
  state.checking = true;
  render();
  try {
    const files = [];
    let page = "";
    do {
      const q = encodeURIComponent(`'${id}' in parents and trashed = false`);
      const r = await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=nextPageToken,files(id,name,mimeType,webViewLink,size)&pageSize=1000&supportsAllDrives=true&includeItemsFromAllDrives=true&key=${driveApiKey}${page ? `&pageToken=${page}` : ""}`);
      const j = await r.json();
      if (!r.ok) throw Object.assign(new Error("drive"), { status: r.status });
      files.push(...(j.files || []).filter((f) => f.mimeType !== "application/vnd.google-apps.folder"));
      page = j.nextPageToken || "";
    } while (page);
    // One folder for all awards: match the files for every award that can still be edited.
    const editableApps = myAppList().filter((a) => canEditLinks(a, state.myReviews[a.id]));
    const usedAll = new Set(), wrongAll = {};
    let foundCur = 0, totalCur = 0;
    const batch = writeBatch(db);
    for (const app of editableApps) {
    const rows = movRows(app);
    const used = new Set();
    const items = {}, wrong = {};
    for (const r of rows) {
      const hit = files.find((f) => !used.has(f.id) && baseName(f.name) === r.file.toLowerCase());
      if (hit) {
        used.add(hit.id);
        items[r.key] = { submitted: true, link: hit.webViewLink || `https://drive.google.com/file/d/${hit.id}/view`, name: hit.name };
      } else {
        items[r.key] = { submitted: false, link: "" };
        // Same MOV number but a different name (e.g. "G03 scan.pdf"): tell them to rename it.
        const near = files.find((f) => !used.has(f.id) && new RegExp(`^${r.code}(?![0-9])`, "i").test(f.name.trim()));
        if (near) { used.add(near.id); wrong[r.key] = near.name; }
      }
    }
    used.forEach((f) => usedAll.add(f));
    wrongAll[app.id] = wrong;
    batch.update(doc(db, "applications", app.id), { folder: link, items, checkedAt: serverTimestamp(), updatedAt: serverTimestamp() });
    if (app.id === state.app.id) { foundCur = Object.values(items).filter((x) => x.submitted).length; totalCur = rows.length; }
    }
    await batch.commit();
    const extra = files.filter((f) => !usedAll.has(f.id)).map((f) => f.name);
    state.folderDraft = null;
    state.folderCheck = { wrong: wrongAll, extra, count: files.length };
    toast(`Checked${editableApps.length > 1 ? ` ${editableApps.length} awards` : ""}: ${foundCur} of ${totalCur} files found for ${awardName(state.app.award).name}.`, foundCur === totalCur ? "ok" : "warn");
  } catch (e) {
    toast(e.status === 404 || e.status === 403
      ? "Can't open that folder. In Google Drive, click Share → General access → Anyone with the link, then check again."
      : errorText(e), "error");
  } finally {
    state.checking = false;
    render();
  }
}

function renderAwardee() {
  const { app, review } = state;
  const st = statusOf(app, review);
  const p = progress(app, review);
  const editable = canEditLinks();
  const reopened = !!app.submittedAt && editable;
  const a = awardName(app.award);
  const g = groupOf(app.award);
  const ver = (review && review.verified) || {};
  const rd = linkReadiness();
  const rows = movRows(app);
  const chk0 = state.folderCheck || { wrong: {}, extra: [] };
  const chk = { extra: chk0.extra, wrong: chk0.wrong[app.id] || {} };
  const apps = myAppList();
  const switcher = `<div class="flex flex-wrap items-center gap-2 mb-5">
      ${apps.map((x) => {
        const on = x.id === app.id, s = statusOf(x, state.myReviews[x.id]);
        return `<button data-act="cur-app" data-id="${esc(x.id)}" class="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-sm font-semibold border transition-colors ${on ? "bg-brand-50 text-brand-950 border-black/20 shadow-sm" : "text-brand-600 border-transparent hover:bg-brand-100 hover:text-brand-950"}">
          <span class="material-icons !text-[18px] text-depedGold-500">${AWARD_STYLE[x.award].icon}</span>${esc(awardName(x.award).name)}
          <span class="text-[10px] font-bold px-1.5 py-0.5 rounded-full border ${STATUS[s].cls}">${STATUS[s].label}</span></button>`;
      }).join("")}
      <button data-act="change-award" class="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-semibold text-depedGold-500 hover:bg-blue-50"><i data-lucide="plus" class="w-4 h-4"></i>Add another award</button>
    </div>`;
  const folder = state.folderDraft ?? app.folder ?? "";
  const copyBtn = (text) => `<button data-act="copy-name" data-text="${esc(text)}" title="Copy file name" class="flex-shrink-0 p-1 rounded text-slate-400 hover:text-depedGold-500 hover:bg-blue-50"><i data-lucide="copy" class="w-3.5 h-3.5"></i></button>`;

  const folderBox = `<div class="bg-white rounded-[10px] border border-slate-200 shadow-sm p-5">
      <div class="flex items-center gap-2"><i data-lucide="folder-open" class="w-5 h-5 text-depedGold-500"></i><h3 class="text-base font-bold text-slate-900">Your Google Drive folder</h3></div>
      <ol class="mt-3 space-y-1 text-sm text-slate-600 list-decimal pl-5">
        <li>Make <strong class="text-slate-800">one folder</strong> in Google Drive for the MOVs of <strong class="text-slate-800">all</strong> your awards.</li>
        <li>Put one file per MOV in it, named <strong class="text-slate-800">exactly</strong> as listed below. Any file type is fine (PDF, JPG, Word…).</li>
        <li>Share the folder: <strong class="text-slate-800">General access → Anyone with the link</strong> (Viewer).</li>
        <li>Paste the folder link here and click <strong class="text-slate-800">Check files</strong>. Check again after adding or renaming files.</li>
      </ol>
      <div class="mt-3 flex flex-wrap gap-2">
        <input id="folder-link" data-act="folder" type="url" value="${esc(folder)}" placeholder="https://drive.google.com/drive/folders/…" ${editable ? "" : "disabled"}
          class="flex-1 min-w-[220px] text-sm px-3 py-2 rounded-lg border border-slate-300 focus:ring-2 focus:ring-blue-500 disabled:bg-slate-50 disabled:text-slate-500">
        ${editable ? `<button data-act="check-folder" ${state.checking ? "disabled" : ""} class="${btnDark}"><i data-lucide="${state.checking ? "loader" : "scan-search"}" class="w-4 h-4 ${state.checking ? "animate-spin" : ""}"></i>${state.checking ? "Checking…" : "Check files"}</button>` : ""}
        ${folderHref(app.folder) ? `<a href="${esc(folderHref(app.folder))}" target="_blank" rel="noopener noreferrer" class="${btnLight}"><i data-lucide="external-link" class="w-4 h-4"></i>Open folder</a>` : ""}
      </div>
      <p class="mt-2 text-xs text-slate-500">${app.checkedAt ? `Last checked ${fmtDate(app.checkedAt)} · <strong class="text-slate-700">${rd.ready} of ${rd.total}</strong> files found.` : "Not checked yet."}</p>
      ${chk.extra.length ? `<div class="mt-3 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2"><strong>Not matched to any MOV:</strong> ${chk.extra.map((n) => `<code class="px-1 rounded bg-white/70">${esc(n)}</code>`).join(", ")}. Rename them using the names below.</div>` : ""}
    </div>`;

  const part = (cat, heading) => {
    const list = rows.filter((r) => r.cat === cat);
    const done = list.filter((r) => hasLink(savedItem(r.key))).length;
    return `<div class="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
      <div class="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
        <h3 class="text-sm font-bold text-slate-800">${heading}</h3>
        <span class="tabular text-[11px] font-bold px-2 py-0.5 rounded-full border ${done === list.length ? "bg-blue-600 text-white border-blue-700" : "bg-blue-50 text-blue-800 border-blue-200"}">${done}/${list.length} found</span>
      </div>
      <div class="divide-y divide-slate-100">
        ${list.map((r) => {
          const it = savedItem(r.key), ok = ver[r.key], found = hasLink(it), bad = chk.wrong[r.key];
          const status = found
            ? `<a href="${esc(it.link)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 text-emerald-700 font-semibold hover:underline"><i data-lucide="check" class="w-3.5 h-3.5"></i>Found${it.name ? `: ${esc(it.name)}` : ""}</a>`
            : bad ? `<span class="text-red-700 font-semibold">Wrong name: <code class="px-1 rounded bg-red-50">${esc(bad)}</code>. Rename it to the name above.</span>`
            : app.checkedAt ? `<span class="text-amber-700 font-semibold">Missing from your folder</span>` : `<span class="text-slate-400">Not checked yet</span>`;
          return `<div class="p-3 sm:px-4 ${ok ? "bg-emerald-50/60" : ""}">
            <div class="flex items-start justify-between gap-3">
              <div class="text-sm font-medium text-slate-800 min-w-0"><span class="tabular font-mono text-xs text-slate-400 mr-1">${r.code}</span>${esc(r.text)}</div>
              ${ok
                ? `<span class="flex-shrink-0 inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-600 text-white"><i data-lucide="check-check" class="w-3 h-3"></i>Verified</span>`
                : `<span class="flex-shrink-0 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 border border-slate-200">Pending</span>`}
            </div>
            <div class="mt-1.5 flex items-center gap-1.5 min-w-0">
              <i data-lucide="file" class="w-3.5 h-3.5 text-slate-400 flex-shrink-0"></i>
              <code class="min-w-0 truncate text-xs font-semibold text-brand-950 bg-brand-100 rounded px-1.5 py-0.5">${esc(r.file)}<span class="text-slate-400">.pdf</span></code>${copyBtn(r.file)}
            </div>
            <div class="mt-1 text-xs">${status}</div>
          </div>`;
        }).join("")}
      </div>
    </div>`;
  };

  const submitBox = () => {
    if (app.submittedAt && !reopened) {
      return `<div class="text-xs text-slate-500 border-t border-slate-100 pt-3">Submitted <strong class="text-slate-700">${fmtDate(app.submittedAt)}</strong>${app.endorser ? ` · endorsed by <strong class="text-slate-700">${esc(app.endorser)}</strong>` : ""}
        <br><span class="inline-flex items-center gap-1 mt-1 font-semibold text-slate-600"><i data-lucide="lock" class="w-3 h-3"></i>Files are locked while the committee reviews. Don't rename or delete them.</span></div>`;
    }
    return `<div class="flex flex-col gap-2 pt-1">
      ${reopened ? `<div class="text-xs font-semibold text-sky-800 bg-sky-50 border border-sky-200 rounded-lg px-3 py-2">The committee reopened your application. Fix the files in your folder, click Check files, then resubmit.</div>` : ""}
      <button data-act="open-submit" ${rd.all ? "" : "disabled"} class="inline-flex items-center justify-center gap-2 py-2.5 rounded-lg text-sm font-bold shadow transition ${rd.all ? "bg-depedGold-500 hover:bg-depedGold-600 text-white transition-colors" : "bg-slate-200 text-slate-400 cursor-not-allowed shadow-none"}">
        <i data-lucide="${rd.all ? "send" : "lock"}" class="w-4 h-4"></i>${reopened ? "Resubmit" : "Submit for review"}</button>
      <p class="text-[11px] text-center ${rd.all ? "text-emerald-700 font-semibold" : "text-slate-500"}">${rd.all
        ? `All ${rd.total} files are in your folder.`
        : `All <strong class="text-slate-700">${rd.total} files</strong> must be in your folder to submit. <span class="tabular">${rd.ready}/${rd.total}</span> found.`}</p>
      ${app.submittedAt ? "" : `<button data-act="remove-award" class="text-xs font-semibold text-slate-500 hover:text-red-700">Remove this award</button>`}
    </div>`;
  };

  main.innerHTML = `${switcher}<div class="grid grid-cols-1 lg:grid-cols-12 gap-6">
    <aside class="lg:col-span-4 space-y-4">
      <div class="bg-white rounded-[10px] border border-slate-200 shadow-sm p-5 space-y-4">
        <div>
          <div class="text-[11px] font-bold uppercase tracking-wider text-brand-600">${esc(g.name)}</div>
          <h2 class="text-lg font-bold text-slate-900 leading-snug">${esc(a.name)}</h2>
          ${a.local ? `<div class="font-serif italic text-depedGold-600">${esc(a.local)}</div>` : ""}
          <div class="mt-2">${pill(st)}</div>
        </div>
        ${bar("Files found", p.sub, p.total, BLUE)}
        ${bar("Verified", p.ver, p.total, GREEN)}
        ${submitBox()}
      </div>
      ${review && review.assignee ? `<div class="rounded-[10px] border border-black/10 bg-brand-50 px-4 py-3 text-sm text-slate-700 flex items-center gap-2"><i data-lucide="user-check" class="w-4 h-4 text-depedGold-500"></i>Your documents are checked by <strong class="text-brand-950">${esc(review.assignee)}</strong>.</div>` : ""}
      ${review && review.remarks ? `<div class="rounded-[10px] border border-amber-300 bg-amber-50 p-4">
        <div class="text-[11px] font-bold uppercase tracking-wider text-amber-800 flex items-center gap-1.5"><i data-lucide="message-square" class="w-3.5 h-3.5"></i>Committee remarks</div>
        <p class="text-sm text-amber-950 mt-1 whitespace-pre-line">${esc(review.remarks)}</p>
      </div>` : ""}
      <div class="rounded-[10px] bg-brand-900 text-[#c9ced6] p-5 text-xs">
        <div class="font-bold text-white">File name format</div>
        <code class="block mt-1.5 text-[11px] text-blue-200">MOVno_SURNAME-Initial_Short-Title</code>
        <div class="mt-1.5 text-slate-300">e.g. <span class="text-white">${esc(rows[0].file)}.pdf</span>. G = General MOV (shared by all your awards); ${awardCode(app.award)} = this award. Capital letters don't matter; any file type is fine.</div>
      </div>
    </aside>
    <section class="lg:col-span-8 space-y-5 min-w-0">
      ${folderBox}
      ${part(GENERAL, "General MOVs")}
      ${part(app.award, esc(a.name) + " MOVs")}
    </section>
  </div>`;
}

function openSubmit() {
  const rd = linkReadiness();
  if (!rd.all) return toast(`All ${rd.total} files must be in your folder first (${rd.ready}/${rd.total} found). Click Check files after adding them.`, "warn");
  const again = !!state.app.submittedAt;
  openModal(`<div class="px-6 pt-5 pb-3 text-brand-950">
      <h3 class="text-base font-bold">${again ? "Resubmit for review" : "Submit for review"}</h3>
      <p class="text-xs text-slate-500">${esc(awardName(state.app.award).name)}</p>
    </div>
    <div class="p-6 space-y-4">
      <div class="text-xs font-bold px-3 py-2 rounded-lg border bg-blue-50 text-blue-800 border-blue-200">All <span class="tabular">${rd.total}</span> files are in your folder.</div>
      ${field("submit-endorser", 'Endorsed by <span class="text-red-500">*</span>', "text", `value="${esc(state.app.endorser || myName())}" maxlength="120"`)}
      <label class="flex items-start gap-3 bg-amber-50/70 border border-amber-200 rounded-xl p-3.5 cursor-pointer">
        <input id="submit-cert" type="checkbox" class="w-4 h-4 mt-0.5 rounded border-slate-300 text-brand-600">
        <span class="text-xs text-amber-950">I certify all MOVs are <strong class="underline decoration-amber-400 decoration-2 underline-offset-2">authentic</strong> and <strong class="underline decoration-amber-400 decoration-2 underline-offset-2">original</strong>, per CSC &amp; DepEd guidelines.</span>
      </label>
      <p class="text-[11px] text-slate-500"><i data-lucide="lock" class="w-3 h-3 inline -mt-0.5"></i> After submitting, keep your folder shared and don't rename or delete the files while the committee reviews them.</p>
    </div>
    <div class="bg-slate-50 px-6 py-3.5 border-t border-slate-200 flex justify-end gap-2">
      <button data-close class="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900">Cancel</button>
      <button data-act="do-submit" class="px-5 py-2.5 bg-depedGold-500 hover:bg-depedGold-600 text-white rounded-lg text-sm font-semibold transition-colors">Submit</button>
    </div>`);
}

async function doSubmit() {
  const endorser = $("#submit-endorser").value.trim();
  if (!endorser) return toast("Enter who endorses this application.", "warn");
  if (!$("#submit-cert").checked) return toast("Tick the certification box to submit.", "warn");
  const rd = linkReadiness();
  if (!rd.all) return toast(`All ${rd.total} files must be in your folder first.`, "warn");
  try {
    await updateDoc(doc(db, "applications", state.app.id), { submittedAt: serverTimestamp(), endorser, updatedAt: serverTimestamp() });
    closeModal();
    toast("Submitted to the PRAISE Committee.");
  } catch (e) {
    toast(errorText(e), "error");
  }
}

// ----- Admin: applicants list -----
// Admin staff in charge of checking an application's documents. Saved on the review so the teacher can see it.
const checkerOf = (id) => ((state.reviews[id] || {}).assignee || "");
const checkerSelect = (id, cls = "") => `<select data-act="assign" data-uid="${esc(id)}" title="Admin staff checking the documents" class="${inputCls} !py-1.5 text-xs ${cls}">
    <option value="">Unassigned</option>${CHECKERS.map((n) => `<option ${checkerOf(id) === n ? "selected" : ""}>${esc(n)}</option>`).join("")}</select>`;
async function assignChecker(id, name) {
  if (name && !CHECKERS.includes(name)) return;
  try {
    await setDoc(doc(db, "reviews", id), { assignee: name, updatedAt: serverTimestamp(), ...demoMark() }, { merge: true });
    toast(name ? `Assigned to ${name}` : "Unassigned");
  } catch (e) {
    toast(errorText(e), "error");
  }
}

function renderAdmin() {
  const all = Object.values(state.apps).map((app) => {
    const review = state.reviews[app.id];
    return { app, review, st: statusOf(app, review), p: progress(app, review) };
  });
  const f = state.filter;
  const rows = all
    .filter((r) => !f.award || r.app.award === f.award)
    .filter((r) => !f.status || r.st === f.status)
    .filter((r) => !f.checker || (f.checker === "-" ? !checkerOf(r.app.id) : checkerOf(r.app.id) === f.checker))
    .filter((r) => !f.q || (r.app.name + " " + r.app.dept).toLowerCase().includes(f.q.toLowerCase()))
    .sort((x, y) => (x.st === "submitted" ? 0 : 1) - (y.st === "submitted" ? 0 : 1) || String(x.app.name).localeCompare(String(y.app.name)));

  const count = (s) => all.filter((r) => r.st === s).length;

  main.innerHTML = `${pageHead("Applicants", "users", "Every application, its MOV links and the committee’s verification")}
    <div class="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-5">
      ${statTile("Applicants", all.length, "bg-brand-900 text-white border-brand-950")}
      ${statTile("Awaiting review", count("submitted"), "bg-blue-50 text-blue-900 border-blue-200")}
      ${statTile("For compliance", count("compliance") + count("incomplete"), "bg-amber-50 text-amber-900 border-amber-300")}
      ${statTile("Qualified", count("qualified"), "bg-emerald-50 text-emerald-900 border-emerald-300")}
    </div>
    <div class="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
      <div class="p-3 sm:p-4 border-b border-slate-200 flex flex-wrap gap-2">
        <input id="f-q" data-act="filter" data-f="q" value="${esc(f.q)}" placeholder="Search name or department" class="flex-1 min-w-[180px] text-sm px-3 py-2 rounded-lg border border-slate-300 focus:ring-2 focus:ring-blue-500">
        <select id="f-award" data-act="filter" data-f="award" class="w-full sm:w-auto min-w-0 max-w-full text-sm py-2 rounded-lg border-slate-300">
          <option value="">All awards</option>
          ${AWARD_GROUPS.map((g) => `<optgroup label="${g.name}">${g.keys.map((k) => `<option value="${k}" ${f.award === k ? "selected" : ""}>${esc(awardName(k).name)}</option>`).join("")}</optgroup>`).join("")}
        </select>
        <select id="f-status" data-act="filter" data-f="status" class="w-full sm:w-auto min-w-0 max-w-full text-sm py-2 rounded-lg border-slate-300">
          <option value="">All statuses</option>
          ${Object.entries(STATUS).map(([k, s]) => `<option value="${k}" ${f.status === k ? "selected" : ""}>${s.label}</option>`).join("")}
        </select>
        <select id="f-checker" data-act="filter" data-f="checker" class="w-full sm:w-auto min-w-0 max-w-full text-sm py-2 rounded-lg border-slate-300">
          <option value="">All checkers</option><option value="-" ${f.checker === "-" ? "selected" : ""}>Unassigned</option>
          ${CHECKERS.map((n) => `<option ${f.checker === n ? "selected" : ""}>${esc(n)}</option>`).join("")}
        </select>
      </div>
      ${rows.length ? `<div class="overflow-x-auto"><table class="w-full text-sm">
        <thead class="bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500"><tr>
          <th class="text-left font-bold px-4 py-2.5">Applicant</th>
          <th class="text-left font-bold px-4 py-2.5">Award</th>
          <th class="text-left font-bold px-4 py-2.5">Links</th>
          <th class="text-left font-bold px-4 py-2.5">Verified</th>
          <th class="text-left font-bold px-4 py-2.5">Status</th>
          <th class="text-left font-bold px-4 py-2.5">Checked by</th>
          <th class="text-right font-bold px-4 py-2.5">Actions</th>
        </tr></thead>
        <tbody class="divide-y divide-black/10">
          ${rows.map(({ app, st, p }) => `<tr data-act="open" data-uid="${esc(app.id)}" tabindex="0" class="hover:bg-blue-50/50 cursor-pointer focus:outline-none focus:bg-blue-50">
            <td class="px-4 py-3"><div class="font-semibold text-slate-900">${esc(app.name)}</div><div class="text-xs text-slate-500">${esc(app.dept) || "—"}</div></td>
            <td class="px-4 py-3 text-xs text-slate-700 max-w-[240px]">${esc(awardName(app.award).name)}</td>
            <td class="px-4 py-3 tabular text-xs font-bold text-blue-700">${p.sub}/${p.total}</td>
            <td class="px-4 py-3 tabular text-xs font-bold text-emerald-700">${p.ver}/${p.total}</td>
            <td class="px-4 py-3 whitespace-nowrap">${pill(st)}</td>
            <td class="px-4 py-3">${checkerSelect(app.id, "min-w-[150px]")}</td>
            <td class="px-4 py-3 text-right whitespace-nowrap"><button data-act="report" data-uid="${esc(app.id)}" title="Generate report" class="inline-flex items-center gap-1.5 text-xs font-bold px-2.5 py-1.5 rounded-lg bg-depedGold-500 hover:bg-depedGold-600 text-white transition-colors"><i data-lucide="file-text" class="w-3.5 h-3.5"></i>Report</button><button data-act="delete" data-uid="${esc(app.id)}" title="Delete application" class="ml-1.5 inline-flex items-center gap-1.5 text-xs font-bold px-2.5 py-1.5 rounded-full border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 transition"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i>Delete</button></td>
          </tr>`).join("")}
        </tbody></table></div>`
      : `<div class="p-10 text-center text-sm text-slate-400">${all.length ? "No applicants match these filters." : "No applicants yet. Teachers appear here once they choose an award."}</div>`}
    </div>`;
}

// ----- Admin: review one applicant -----
function renderReview() {
  const app = state.apps[state.selected];
  if (!app) { state.selected = null; return renderAdmin(); }
  const review = state.reviews[app.id] || {};
  const draft = state.drafts[app.id] || (state.drafts[app.id] = {});
  const status = draft.status !== undefined ? draft.status : review.status || "";
  const remarks = draft.remarks !== undefined ? draft.remarks : review.remarks || "";
  const items = app.items || {};
  const ver = review.verified || {};
  const p = progress(app, review);
  const a = awardName(app.award);
  const st = statusOf(app, review);

  const part = (cat, heading) => `<div class="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
    <div class="px-4 py-3 bg-slate-50 border-b border-slate-200 text-sm font-bold text-slate-800">${heading}</div>
    <div class="divide-y divide-slate-100">
      ${CATEGORIES[cat].items.map((text, i) => {
        const key = `${cat}_${i}`;
        const it = items[key] || {};
        const url = isDriveUrl(it.link) ? it.link : "";
        return `<div class="p-3 sm:px-4 flex flex-wrap sm:flex-nowrap gap-x-3 gap-y-2 items-center ${ver[key] ? "bg-emerald-50/60" : ""}">
          <div class="flex-1 min-w-[200px] text-sm font-medium text-slate-800"><span class="tabular font-mono text-xs text-slate-400 mr-1">${i + 1}</span>${esc(text)}</div>
          ${hasLink(it)
            ? `<span class="text-[11px] font-bold px-2 py-0.5 rounded-full bg-blue-600 text-white">Found</span>`
            : `<span class="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 border border-slate-200">Missing</span>`}
          ${url
            ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer" title="${esc(it.name || "Open")}" class="inline-flex items-center gap-1 max-w-[240px] text-xs font-semibold text-depedGold-500 hover:underline"><i data-lucide="external-link" class="w-3.5 h-3.5 flex-shrink-0"></i><span class="truncate">${esc(it.name || "Open")}</span></a>`
            : `<span class="text-xs text-slate-400">No link</span>`}
          <label class="inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer ${ver[key] ? "text-emerald-700" : "text-slate-600"}">
            <input type="checkbox" data-act="verify" data-key="${key}" ${ver[key] ? "checked" : ""} class="w-5 h-5 rounded border-2 border-slate-300 text-emerald-600 focus:ring-emerald-500">Verified</label>
        </div>`;
      }).join("")}
    </div>
  </div>`;

  main.innerHTML = `
    <button data-act="back" class="mb-4 inline-flex items-center gap-1 text-xs font-semibold text-brand-600 hover:text-brand-900"><i data-lucide="arrow-left" class="w-3.5 h-3.5"></i>All applicants</button>
    <div class="bg-white rounded-[10px] border border-slate-200 shadow-sm p-5 mb-5 flex flex-wrap items-start justify-between gap-4">
      <div class="min-w-0">
        <h2 class="text-xl font-bold text-slate-900">${esc(app.name)}</h2>
        <div class="text-sm text-slate-500">${esc(app.dept) || "—"}</div>
        <div class="mt-2 text-sm font-semibold text-brand-900">${esc(a.name)}${a.local ? ` <span class="font-serif italic font-normal text-depedGold-600">· ${esc(a.local)}</span>` : ""}</div>
        ${folderHref(app.folder) ? `<a href="${esc(folderHref(app.folder))}" target="_blank" rel="noopener noreferrer" class="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-depedGold-500 hover:underline"><i data-lucide="folder-open" class="w-4 h-4"></i>Open MOV folder in Google Drive</a>` : ""}
        <div class="mt-2 flex items-center gap-2 text-xs text-slate-600"><span class="font-semibold">Checked by</span>${checkerSelect(app.id)}</div>
        <div class="mt-1 text-xs text-slate-500">${app.submittedAt ? `Submitted <strong class="text-slate-700">${fmtDate(app.submittedAt)}</strong>${app.endorser ? ` · endorsed by <strong class="text-slate-700">${esc(app.endorser)}</strong>` : ""}` : `<span class="text-amber-700 font-semibold">Not submitted yet</span>`} · updated ${fmtDate(app.updatedAt)}</div>
      </div>
      <div class="flex flex-col items-end gap-2">
        <button data-act="report" data-uid="${esc(app.id)}" class="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-depedGold-500 hover:bg-depedGold-600 text-white text-sm font-bold shadow-sm transition-colors"><i data-lucide="file-text" class="w-4 h-4"></i>Generate report</button>
        <button data-act="delete" data-uid="${esc(app.id)}" class="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 transition"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i>Delete application</button>
        ${pill(st)}
        <div class="tabular text-xs"><span class="font-bold text-blue-700">${p.sub}/${p.total} links</span> · <span class="font-bold text-emerald-700">${p.ver}/${p.total} verified</span></div>
      </div>
    </div>
    <div class="grid grid-cols-1 lg:grid-cols-12 gap-6">
      <section class="lg:col-span-8 space-y-5 min-w-0">
        <div class="flex justify-end">
          <button data-act="verify-ticked" class="px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 transition">Verify all with links</button>
        </div>
        ${part(GENERAL, "General MOVs")}
        ${part(app.award, esc(a.name) + " MOVs")}
      </section>
      <aside class="lg:col-span-4">
        <div class="bg-white rounded-[10px] border border-slate-200 shadow-sm p-5 space-y-3 lg:sticky lg:top-28">
          <h3 class="text-sm font-bold uppercase tracking-wide text-slate-800">Committee decision</h3>
          <div class="space-y-2">
            ${DECISIONS.map(([k, label, hint, dot]) => `<label class="flex items-center gap-3 p-3 rounded-xl border cursor-pointer transition ${status === k ? "border-2 border-brand-800 bg-brand-50" : "border-slate-200 hover:bg-slate-50"}">
              <input type="radio" name="decision" value="${k}" data-act="decision" ${status === k ? "checked" : ""} class="w-4 h-4 text-brand-800 focus:ring-brand-500">
              <span class="flex-1"><span class="block text-sm font-bold text-slate-900">${label}</span><span class="block text-xs text-slate-500">${hint}</span></span>
              <span class="w-2.5 h-2.5 rounded-full ${dot}"></span>
            </label>`).join("")}
          </div>
          <div>
            <label for="remarks" class="block text-xs font-semibold text-slate-700 mb-1">Remarks <span class="font-normal text-slate-400">(the awardee sees this)</span></label>
            <textarea id="remarks" data-act="remarks" rows="4" placeholder="Findings, missing MOVs, deadlines…" class="w-full text-sm p-2.5 rounded-lg border border-slate-300 focus:ring-2 focus:ring-blue-500 resize-y">${esc(remarks)}</textarea>
          </div>
          <button data-act="save-decision" class="w-full py-2.5 rounded-lg bg-depedGold-500 hover:bg-depedGold-600 text-white text-sm font-semibold transition-colors">Save decision</button>
          ${review.reviewer ? `<p class="text-[11px] text-slate-400">Last saved by ${esc(review.reviewer)} · ${fmtDate(review.reviewedAt)}</p>` : ""}
        </div>
      </aside>
    </div>`;
}

async function setVerified(map) {
  try {
    await setDoc(doc(db, "reviews", state.selected), { verified: map, updatedAt: serverTimestamp(), ...demoMark() }, { merge: true });
  } catch (e) {
    toast(errorText(e), "error");
  }
}

async function saveDecision() {
  const uid = state.selected;
  const review = state.reviews[uid] || {};
  const draft = state.drafts[uid] || {};
  const status = draft.status !== undefined ? draft.status : review.status;
  if (!status) return toast("Pick a decision first.", "warn");
  const remarks = draft.remarks !== undefined ? draft.remarks : review.remarks || "";
  try {
    await setDoc(doc(db, "reviews", uid), {
      status, remarks, reviewer: state.user.email, reviewedAt: serverTimestamp(), updatedAt: serverTimestamp(), ...demoMark()
    }, { merge: true });
    delete state.drafts[uid];
    toast(`Saved: ${STATUS[status].label}`);
    render();
  } catch (e) {
    toast(errorText(e), "error");
  }
}

// ----- Admin: per-awardee report (opens in a new tab, print or save as PDF) -----
const DECISION_TEXT = Object.fromEntries(DECISIONS.map(([k, label, hint]) => [k, { label, hint }]));

// Shared by every printable report.
const REPORT_CSS = `
  :root { --navy:#0d2342; --navy2:#1e3a8a; --gold:#d97706; --gold2:#f59e0b; --ink:#1e293b; --muted:#64748b; --line:#cbd5e1; --soft:#f1f5f9; --green:#047857; }
  * { box-sizing: border-box; }
  body { margin:0; background:#e2e8f0; color:var(--ink); font:13px/1.5 "Public Sans", system-ui, sans-serif; }
  .toolbar { position:sticky; top:0; z-index:5; background:var(--navy); color:#fff; padding:10px 16px; display:flex; gap:10px; align-items:center; justify-content:space-between; flex-wrap:wrap; }
  .toolbar button { font:700 13px "Public Sans", sans-serif; border:0; border-radius:8px; padding:9px 16px; cursor:pointer; background:var(--gold2); color:var(--navy); }
  .page { width:210mm; max-width:100%; margin:18px auto; background:#fff; padding:16mm 16mm 18mm; box-shadow:0 4px 24px rgba(15,23,42,.15); }
  header.doc { display:flex; gap:14px; align-items:center; border-bottom:3px solid var(--gold2); padding-bottom:12px; }
  header.doc img { width:64px; height:64px; border-radius:50%; border:2px solid var(--gold2); }
  .kicker { font-size:10px; letter-spacing:.12em; text-transform:uppercase; color:var(--muted); font-weight:700; }
  .school { font-size:17px; font-weight:800; color:var(--navy); }
  .title { margin:18px 0 2px; font:700 24px/1.2 "Playfair Display", Georgia, serif; color:var(--navy); }
  .award { font-size:15px; font-weight:700; color:var(--navy2); }
  .local { font:italic 600 14px "Playfair Display", Georgia, serif; color:var(--gold); }
  .meta { display:flex; flex-wrap:wrap; gap:6px 18px; margin-top:8px; font-size:11.5px; color:var(--muted); }
  .meta b { color:var(--ink); }
  .toc { margin:20px 0 6px; border:1px solid var(--line); border-radius:10px; padding:14px 18px; background:var(--soft); }
  .toc h3 { margin:0 0 8px; font-size:12px; letter-spacing:.1em; text-transform:uppercase; color:var(--navy); }
  .toc ol { margin:0; padding:0; list-style:none; counter-reset:t; }
  .toc li { display:flex; align-items:baseline; gap:8px; padding:3px 0; }
  .toc li a { color:var(--ink); text-decoration:none; font-weight:600; }
  .toc .n { display:inline-block; width:22px; height:22px; line-height:22px; text-align:center; border-radius:50%; background:var(--navy); color:#fff; font-size:11px; font-weight:700; flex-shrink:0; }
  .toc .dots { flex:1; border-bottom:1px dotted #94a3b8; transform:translateY(-4px); }
  .toc .what { color:var(--muted); font-size:11.5px; }
  section { margin-top:22px; break-inside:avoid-page; }
  section h2 { display:flex; align-items:center; gap:10px; margin:0 0 10px; font-size:15px; color:var(--navy); border-bottom:1px solid var(--line); padding-bottom:6px; }
  .sn { display:inline-flex; align-items:center; justify-content:center; width:26px; height:26px; border-radius:6px; background:var(--gold2); color:var(--navy); font-size:13px; font-weight:800; }
  table { width:100%; border-collapse:collapse; }
  table.kv td { padding:6px 8px; border-bottom:1px solid #e2e8f0; vertical-align:top; }
  table.kv td:first-child { width:34%; color:var(--muted); font-weight:600; }
  .stats { display:grid; grid-template-columns:repeat(4,1fr); gap:10px; margin-bottom:12px; }
  .stat { border:1px solid var(--line); border-radius:10px; padding:10px 12px; }
  .stat .v { font-size:22px; font-weight:800; color:var(--navy); font-variant-numeric:tabular-nums; }
  .stat .l { font-size:10.5px; text-transform:uppercase; letter-spacing:.08em; color:var(--muted); font-weight:700; }
  .barrow { display:flex; align-items:center; gap:10px; margin:4px 0; font-size:12px; }
  .barrow .lab { width:110px; color:var(--muted); font-weight:600; }
  .bar { flex:1; height:9px; background:#e2e8f0; border-radius:9px; overflow:hidden; }
  .bar i { display:block; height:100%; border-radius:9px; }
  .pill { display:inline-block; padding:2px 10px; border-radius:99px; font-weight:700; font-size:11.5px; border:1px solid var(--line); background:var(--soft); }
  table.movs th { text-align:left; font-size:10.5px; text-transform:uppercase; letter-spacing:.06em; color:#fff; background:var(--navy); padding:7px 8px; }
  table.movs td { padding:7px 8px; border-bottom:1px solid #e2e8f0; vertical-align:top; }
  table.movs tbody tr:nth-child(even) td { background:#f8fafc; }
  table.movs tr { break-inside:avoid; }
  table.movs tfoot td { font-weight:700; background:var(--soft); border-top:2px solid var(--navy); }
  .num { width:28px; text-align:center; color:var(--muted); font-variant-numeric:tabular-nums; }
  .link { width:36%; word-break:break-all; font-size:11px; }
  .link a { color:var(--navy2); }
  .mark { width:96px; text-align:center; white-space:nowrap; font-variant-numeric:tabular-nums; }
  .mark.yes { color:var(--green); font-weight:700; }
  .muted { color:#94a3b8; font-style:italic; }
  .remarks { white-space:pre-line; border-left:4px solid var(--gold2); background:#fffbeb; padding:10px 12px; border-radius:6px; }
  .sigs { display:grid; grid-template-columns:repeat(3,1fr); gap:22px; margin-top:34px; }
  .sig { text-align:center; font-size:11.5px; }
  .sig .line { border-top:1.5px solid var(--ink); padding-top:5px; font-weight:700; min-height:20px; }
  .sig .role { color:var(--muted); }
  .cert { font-size:12px; }
  footer.doc { margin-top:26px; padding-top:8px; border-top:1px solid var(--line); font-size:10.5px; color:var(--muted); display:flex; justify-content:space-between; gap:10px; flex-wrap:wrap; }
  @media (max-width: 640px) { .page { padding:16px; } .stats { grid-template-columns:repeat(2,1fr); } .sigs { grid-template-columns:1fr; } .link { width:auto; } }
  @page { size:A4; margin:14mm; }
  @media print {
    body { background:#fff; }
    .toolbar { display:none; }
    .page { width:auto; margin:0; padding:0; box-shadow:none; }
    a { color:inherit; text-decoration:none; }
    section#general { break-before:page; }
    th, .sn, .toc .n, tfoot td, .stat, .remarks, tbody tr:nth-child(even) td { -webkit-print-color-adjust:exact; print-color-adjust:exact; }
  }
  .empty { padding:14px; text-align:center; color:#94a3b8; font-style:italic; border:1px dashed var(--line); border-radius:8px; }
  .names { margin:0; padding-left:20px; columns:2; column-gap:28px; font-size:12px; }
  .names li { break-inside:avoid; padding:1px 0; }
  .lead { margin:0 0 8px; color:var(--muted); }
  .best { border-left:4px solid var(--gold2); background:#fffbeb; padding:10px 12px; border-radius:6px; margin-top:10px; }
`;

function buildReport(app, review, profile) {
  const a = awardName(app.award);
  const g = groupOf(app.award);
  const st = statusOf(app, review);
  const p = progress(app, review);
  const items = app.items || {};
  const ver = (review && review.verified) || {};
  const pct = (n) => (p.total ? Math.round((n / p.total) * 100) : 0);
  const now = new Date();
  const ref = `BP-${now.getFullYear()}-${String(app.uid).slice(0, 6).toUpperCase()}-${awardCode(app.award)}`;
  const dt = (ts) => (ts && ts.toDate ? ts.toDate().toLocaleString("en-PH", { dateStyle: "long", timeStyle: "short" }) : "—");
  const logo = new URL("logo.png", location.href).href;
  const awardTitle = esc(a.name) + (a.local ? ` <span class="local">(${esc(a.local)})</span>` : "");

  const movTable = (cat) => {
    const rows = CATEGORIES[cat].items.map((text, i) => {
      const key = `${cat}_${i}`;
      const it = items[key] || {};
      const url = isDriveUrl(it.link) ? it.link : "";
      return `<tr>
        <td class="num">${i + 1}</td>
        <td>${esc(text)}</td>
        <td class="link">${url ? `<a href="${esc(url)}">${esc(it.name || url)}</a>` : `<span class="muted">${it.link ? "Invalid link (not Google Drive)" : "No link submitted"}</span>`}</td>
        <td class="mark ${ver[key] ? "yes" : "no"}">${ver[key] ? "✔ Verified" : "—"}</td>
      </tr>`;
    }).join("");
    const done = CATEGORIES[cat].items.filter((_, i) => ver[`${cat}_${i}`]).length;
    return `<table class="movs">
      <thead><tr><th class="num">#</th><th>Means of Verification</th><th>File in Google Drive</th><th class="mark">Committee check</th></tr></thead>
      <tbody>${rows}</tbody>
      <tfoot><tr><td></td><td colspan="2">Verified in this section</td><td class="mark">${done} / ${CATEGORIES[cat].items.length}</td></tr></tfoot>
    </table>`;
  };

  const sections = [
    ["applicant", "Applicant Information"],
    ["summary", "Summary of Requirements"],
    ["general", "Part A · General MOVs"],
    ["award", `Part B · ${esc(a.name)} MOVs`],
    ["decision", "Committee Decision and Remarks"],
    ["signatures", "Certification and Signatures"]
  ];
  const sec = (i, id, body) => `<section id="${id}"><h2><span class="sn">${i + 1}</span>${sections[i][1]}</h2>${body}</section>`;
  const decision = review && review.status ? DECISION_TEXT[review.status] : null;

  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>BLESS PRAISE Report · ${esc(app.name)} · ${esc(a.name)}</title>
<link rel="icon" href="${logo}">
<link href="https://fonts.googleapis.com/css2?family=Public+Sans:wght@400;600;700;800&family=Playfair+Display:ital,wght@0,700;1,600&display=swap" rel="stylesheet">
<style>${REPORT_CSS}</style></head><body>
<div class="toolbar"><span><b>BLESS PRAISE Report</b> · ${esc(app.name)}</span><button onclick="window.print()">Print / Save as PDF</button></div>
<main class="page">
  <header class="doc">
    <img src="${logo}" alt="BLESS seal">
    <div>
      <div class="kicker">Republic of the Philippines · DepEd Region XI · SDO Panabo City</div>
      <div class="school">San Vicente National High School</div>
      <div class="kicker" style="letter-spacing:.06em">BLESS Program on Awards and Incentives for Service Excellence (PRAISE)</div>
    </div>
  </header>

  <div class="title">Nominee Evaluation Report</div>
  <div class="award">${awardTitle}</div>
  <div class="meta">
    <span>Nominee: <b>${esc(app.name)}</b></span>
    <span>Reference no.: <b>${ref}</b></span>
    <span>Generated: <b>${now.toLocaleString("en-PH", { dateStyle: "long", timeStyle: "short" })}</b></span>
  </div>

  <nav class="toc">
    <h3>Table of Contents</h3>
    <ol>
      ${sections.map(([id, label], i) => `<li><span class="n">${i + 1}</span><a href="#${id}">${label}</a><span class="dots"></span><span class="what">${[
        "Name, position, award",
        `${p.ver}/${p.total} verified`,
        `${CATEGORIES[GENERAL].items.length} requirements`,
        `${CATEGORIES[app.award].items.length} requirements`,
        decision ? decision.label : "Pending",
        "Validator and School Head"
      ][i]}</span></li>`).join("")}
    </ol>
  </nav>

  ${sec(0, "applicant", `<table class="kv">
    <tr><td>Name of nominee</td><td><b>${esc(app.name)}</b></td></tr>
    <tr><td>Position</td><td>${esc(profile && profile.position) || "—"}</td></tr>
    <tr><td>Department / Grade level</td><td>${esc(app.dept || (profile && profile.dept)) || "—"}</td></tr>
    <tr><td>Email</td><td>${esc(profile && profile.email) || "—"}</td></tr>
    <tr><td>Award category</td><td>${esc(g.name)}</td></tr>
    <tr><td>Award applied for</td><td><b>${awardTitle}</b></td></tr>
    <tr><td>Endorsed by</td><td>${esc(app.endorser) || "—"}</td></tr>
  </table>`)}

  ${sec(1, "summary", `<div class="stats">
      <div class="stat"><div class="v">${p.total}</div><div class="l">Total MOVs</div></div>
      <div class="stat"><div class="v">${p.sub}</div><div class="l">Links submitted</div></div>
      <div class="stat"><div class="v">${p.ver}</div><div class="l">Verified</div></div>
      <div class="stat"><div class="v">${pct(p.ver)}%</div><div class="l">Completion</div></div>
    </div>
    <div class="barrow"><span class="lab">Links submitted</span><span class="bar"><i style="width:${pct(p.sub)}%;background:#2563eb"></i></span><b>${pct(p.sub)}%</b></div>
    <div class="barrow"><span class="lab">Verified</span><span class="bar"><i style="width:${pct(p.ver)}%;background:#10b981"></i></span><b>${pct(p.ver)}%</b></div>
    <table class="kv" style="margin-top:10px">
      <tr><td>Status</td><td><span class="pill">${STATUS[st].label}</span></td></tr>
      <tr><td>Date submitted</td><td>${dt(app.submittedAt)}</td></tr>
      <tr><td>Last updated by nominee</td><td>${dt(app.updatedAt)}</td></tr>
    </table>`)}

  ${sec(2, "general", `<p class="what" style="margin:0 0 8px;color:var(--muted)">Required of every nominee regardless of category.</p>${movTable(GENERAL)}`)}

  ${sec(3, "award", `<p style="margin:0 0 8px;color:var(--muted)">${esc(CATEGORIES[app.award].description)}</p>${movTable(app.award)}`)}

  ${sec(4, "decision", `<table class="kv">
      <tr><td>Decision</td><td>${decision ? `<b>${decision.label}</b> · ${decision.hint}` : `<span class="muted">No decision recorded yet</span>`}</td></tr>
      <tr><td>Recorded by</td><td>${esc(review && review.reviewer) || "—"}</td></tr>
      <tr><td>Date recorded</td><td>${dt(review && review.reviewedAt)}</td></tr>
    </table>
    <div style="margin-top:10px"><div class="kicker" style="margin-bottom:4px">Remarks</div>
      <div class="remarks">${review && review.remarks ? esc(review.remarks) : "None."}</div></div>`)}

  ${sec(5, "signatures", `<p class="cert">We certify that the Means of Verification listed in this report were reviewed against the BLESS PRAISE
      standardized MOVs checklist, in accordance with Civil Service Commission and DepEd guidelines.</p>
    <div class="sigs">
      <div class="sig"><div class="line">${esc(app.name)}</div><div class="role">Nominee</div></div>
      <div class="sig"><div class="line">&nbsp;</div><div class="role">PRAISE Committee Validator</div></div>
      <div class="sig"><div class="line">&nbsp;</div><div class="role">School Head / PRAISE Chair</div></div>
    </div>`)}

  <footer class="doc"><span>BLESS PRAISE Portal · San Vicente National High School</span><span>${ref}</span></footer>
</main>
</body></html>`;
}

function confirmDelete(uid) {
  const app = state.apps[uid];
  if (!app) return;
  openModal(`<div class="p-6 space-y-3">
    <div class="w-11 h-11 rounded-full bg-red-100 text-red-600 flex items-center justify-center"><i data-lucide="trash-2" class="w-5 h-5"></i></div>
    <h3 class="text-lg font-bold text-slate-900">Delete this application?</h3>
    <div class="rounded-xl bg-slate-50 border border-slate-200 p-3 text-sm">
      <div class="font-bold text-slate-900">${esc(app.name)}</div>
      <div class="text-slate-600">${esc(awardName(app.award).name)}</div>
    </div>
    <p class="text-sm text-slate-600">This removes the <strong class="text-red-700">saved links, verified checks, decision and remarks</strong>. It can't be undone.
      The teacher's account stays, so they can apply again.</p>
    <label for="delete-confirm" class="block text-xs font-semibold text-slate-700">Type <span class="font-bold text-red-700">DELETE</span> to confirm</label>
    <input id="delete-confirm" autocomplete="off" class="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 focus:ring-2 focus:ring-red-500 focus:border-red-500">
  </div>
  <div class="bg-slate-50 px-6 py-3.5 border-t border-slate-200 flex justify-end gap-2">
    <button data-close class="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900">Cancel</button>
    <button data-act="do-delete" data-uid="${esc(uid)}" class="px-5 py-2.5 bg-red-600 hover:bg-red-700 text-white rounded-lg text-xs font-bold shadow">Delete application</button>
  </div>`);
  setTimeout(() => { const i = $("#delete-confirm"); if (i) i.focus(); }, 50);
}

async function doDelete(uid) {
  if (($("#delete-confirm").value || "").trim().toUpperCase() !== "DELETE") return toast("Type DELETE to confirm.", "warn");
  const name = state.apps[uid] ? state.apps[uid].name : "Application";
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, "applications", uid));
    batch.delete(doc(db, "reviews", uid));
    await batch.commit();
    closeModal();
    delete state.drafts[uid];
    if (state.selected === uid) state.selected = null;
    render();
    toast(`Deleted: ${name}`);
  } catch (e) {
    toast(errorText(e), "error");
  }
}

async function generateReport(uid) {
  const app = state.apps[uid];
  if (!app) return;
  // Open the tab right away so pop-up blockers allow it, then fill it.
  const w = window.open("", "_blank");
  if (!w) return toast("Allow pop-ups for this site to open the report.", "warn");
  w.document.write('<p style="font:14px system-ui,sans-serif;padding:24px;color:#475569">Preparing report…</p>');
  let profile = null;
  try {
    const snap = await getDoc(doc(db, "users", app.uid));
    profile = snap.exists() ? snap.data() : null;
  } catch (e) { profile = null; }
  w.document.open();
  w.document.write(buildReport(app, state.reviews[uid], profile));
  w.document.close();
}

// ---------- Monitoring: Attendance · AOR · ILAW (lesson plan) ----------
// Access comes from monitors/{email}, set by admins under Monitoring → Staff access.
//   hr      Human Resource: attendance of teaching and non-teaching personnel, personnel list
//   clinic  School Clinic: AOR, cleanest classroom per week (1st, 2nd, 3rd)
//   dll     Head / Master Teachers: weekly ILAW (lesson plan) check, only for their own subject areas (stored in "dll")
// Admins have all of it, plus Staff access.
const pad = (n) => String(n).padStart(2, "0");
const isoDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseDay = (s) => { const [y, m, d] = String(s).split("-").map(Number); return new Date(y, m - 1, d); };
const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || "") && !isNaN(parseDay(s));
const todayIso = () => isoDay(new Date());
const addDays = (s, n) => { const d = parseDay(s); d.setDate(d.getDate() + n); return isoDay(d); };
const mondayOf = (s) => addDays(s, -((parseDay(s).getDay() + 6) % 7));
const fmtDay = (s, opt = { month: "short", day: "numeric", year: "numeric" }) => (isDay(s) ? parseDay(s).toLocaleDateString("en-PH", opt) : "—");
const fmtWeek = (w) => `${fmtDay(w, { month: "short", day: "numeric" })} – ${fmtDay(addDays(w, 4))}`;
const fmtMonth = (ym) => parseDay(ym + "-01").toLocaleDateString("en-PH", { month: "long", year: "numeric" });
const periodText = (from, to) => (from === to ? fmtDay(from) : `${fmtDay(from)} – ${fmtDay(to)}`);
const fmtTime = (t) => {
  if (!/^\d{2}:\d{2}$/.test(t || "")) return "";
  const [h, m] = t.split(":").map(Number);
  return `${h % 12 || 12}:${pad(m)} ${h < 12 ? "AM" : "PM"}`;
};
const byName = (a, b) => String(a.name).localeCompare(String(b.name));

const PTYPE = { teaching: "Teaching", nonteaching: "Non-teaching" };
const DURATION = { whole: ["Whole day", 1], am: ["Half day (AM)", 0.5], pm: ["Half day (PM)", 0.5] };
const DLL_STATUS = {
  ontime: { label: "On time", cls: "bg-emerald-600 text-white border-emerald-700" },
  late: { label: "Late", cls: "bg-amber-400 text-amber-950 border-amber-500" },
  missing: { label: "Not submitted", cls: "bg-red-600 text-white border-red-700" }
};
// key, label, medal, points
const PLACES = [["first", "1st", "🥇", 3], ["second", "2nd", "🥈", 2], ["third", "3rd", "🥉", 1]];
const PERM_LABELS = [["clinic", "Clinic"], ["dll", "Head / Master Teacher"]];

function schoolYearStart() {
  const d = new Date();
  return `${d.getMonth() >= 5 ? d.getFullYear() : d.getFullYear() - 1}-06-01`;
}
const PRESETS = {
  week: () => [mondayOf(todayIso()), todayIso()],
  month: () => [todayIso().slice(0, 8) + "01", todayIso()],
  lastmonth: () => { const d = new Date(); d.setDate(0); const e = isoDay(d); return [e.slice(0, 8) + "01", e]; },
  sy: () => [schoolYearStart(), todayIso()]
};
function freshMon() {
  return { view: "", attMode: "daily", day: todayIso(), month: todayIso().slice(0, 7), week: mondayOf(todayIso()), subject: "", q: "", ptype: "" };
}
// Attendance reports are monthly: from the 1st to the last day of the month.
const monthRange = (m) => { const [y, mo] = m.split("-").map(Number); return [`${m}-01`, `${m}-${pad(new Date(y, mo, 0).getDate())}`]; };
function freshRep() {
  return { att: monthRange(todayIso().slice(0, 7)), aor: PRESETS.month(), dll: PRESETS.month(), attType: "", dllSubject: "" };
}

function permsFrom(snap) {
  if (!snap.exists()) return null;
  const m = snap.data();
  // Attendance (formerly HR's work) is done by Head / Master Teachers, so `hr` follows `dll`.
  const p = { hr: m.dll === true, clinic: m.clinic === true, dll: m.dll === true, subjects: (m.subjects || []).filter((s) => SUBJECTS.includes(s)) };
  return p.hr || p.clinic || p.dll ? p : null;
}
async function loadPerms(email) {
  try { return permsFrom(await getDoc(doc(db, "monitors", email))); } catch (e) { return null; }
}

// ----- Asking for Monitoring access (at sign-up, or later from Home) -----
// The request waits in accessRequests/{email} until an admin approves it under Staff access.
const SIGNUP_ROLES = [
  ["", "Teacher / Personnel (apply for an award)"],
  ["clinic", "School Clinic"],
  ["dll", "Head Teacher / Master Teacher"]
];
// Under a group heading the grade is already said, so the tick box shows just the subject.
const subjectChecks = (name, on) => SUBJECT_GROUPS.map((g) => `<div class="col-span-2 mt-2 first:mt-0 text-[11px] font-bold uppercase tracking-wide text-slate-500">${esc(g.name)}</div>${g.items.map((s) => `<label class="flex items-start gap-2 text-sm text-slate-700 cursor-pointer">
  <input type="checkbox" name="${name}" value="${esc(s)}" ${on.includes(s) ? "checked" : ""} class="w-4 h-4 mt-0.5 flex-shrink-0 rounded border-slate-300 text-brand-800">${esc(s.replace(/^Grade 1[12] /, ""))}</label>`).join("")}`).join("");
// Role checkboxes + subject areas, used by Staff access and by the request form.
function roleFields(prefix, m) {
  const check = (value, text, hint) => `<label class="flex items-start gap-3 p-3 rounded-xl border border-slate-200 hover:bg-slate-50 cursor-pointer">
    <input type="checkbox" name="${prefix}-role" value="${value}" ${m && m[value] ? "checked" : ""} class="w-4 h-4 mt-0.5 rounded border-slate-300 text-brand-800">
    <span><span class="block text-sm font-bold text-slate-900">${text}</span><span class="block text-xs text-slate-500">${hint}</span></span></label>`;
  return `<div class="space-y-2">
      ${check("clinic", "School Clinic", "AOR · cleanest classroom per week")}
      ${check("dll", "Head Teacher / Master Teacher", "Attendance of all personnel, and the weekly ILAW (lesson plan) check for the subject areas below")}
    </div>
    <div><div class="text-xs font-semibold text-slate-700 mb-1.5">Subject areas <span class="font-normal text-slate-400">(Head / Master Teacher only)</span></div>
      <div class="grid grid-cols-2 gap-1.5">${subjectChecks(`${prefix}-subject`, (m && m.subjects) || [])}</div></div>`;
}
function readRoles(prefix) {
  const on = (v) => !!document.querySelector(`input[name=${prefix}-role][value=${v}]:checked`);
  const r = { hr: false, clinic: on("clinic"), dll: on("dll"), subjects: [] };
  if (!r.clinic && !r.dll) return "Tick at least one kind of access.";
  if (r.dll) {
    r.subjects = [...document.querySelectorAll(`input[name=${prefix}-subject]:checked`)].map((i) => i.value);
    if (!r.subjects.length) return "Pick the subject areas for Head / Master Teacher.";
  }
  return r;
}
const rolesText = (m) => PERM_LABELS.filter(([k]) => m[k]).map(([, t]) => t).join(", ");

// ----- Position (chosen from a list) and the personnel entry every account gets -----
const positionType = (p) => (POSITIONS.nonteaching.includes(p) ? "nonteaching" : "teaching");
const needsSubject = (p) => /^(Teacher|Master Teacher|Head Teacher) /.test(p || "");
const deptLabel = (p) => (!p ? "Subject area / Office" : positionType(p) === "nonteaching" ? "Office" : needsSubject(p) ? "Subject area" : 'Subject area <span class="font-normal text-slate-400">(optional)</span>');
function deptOptions(p, cur) {
  if (!p) return `<option value="">Choose your position first</option>`;
  const opts = (items) => items.map((x) => `<option ${x === cur ? "selected" : ""}>${esc(x)}</option>`).join("");
  const first = positionType(p) === "nonteaching" ? "Choose office…" : needsSubject(p) ? "Choose subject area…" : "None";
  return `<option value="">${first}</option>${positionType(p) === "nonteaching" ? opts(OFFICES) : SUBJECT_GROUPS.map((g) => `<optgroup label="${esc(g.name)}">${opts(g.items)}</optgroup>`).join("")}`;
}
function positionFields(prefix, position, dept) {
  const group = (k, label) => `<optgroup label="${label}">${POSITIONS[k].map((p) => `<option ${p === position ? "selected" : ""}>${esc(p)}</option>`).join("")}</optgroup>`;
  return `<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
    <div>${lbl(`${prefix}-position`, "Position")}
      <select id="${prefix}-position" data-act="pick-position" data-prefix="${prefix}" class="w-full ${inputCls}">
        <option value="">Choose your position…</option>${group("teaching", "Teaching")}${group("nonteaching", "Non-teaching")}
      </select></div>
    <div><label id="${prefix}-dept-label" for="${prefix}-dept" class="block text-xs font-semibold text-slate-700 mb-1">${deptLabel(position)}</label>
      <select id="${prefix}-dept" class="w-full ${inputCls}" ${position ? "" : "disabled"}>${deptOptions(position, dept)}</select></div>
  </div>`;
}
function positionPicked(prefix, p) {
  const sel = $(`#${prefix}-dept`);
  sel.innerHTML = deptOptions(p, "");
  sel.disabled = !p;
  $(`#${prefix}-dept-label`).innerHTML = deptLabel(p);
}
function positionError(position, dept) {
  if (!position) return "Choose your position.";
  if (positionType(position) === "nonteaching" && !dept) return "Choose your office.";
  if (needsSubject(position) && !dept) return "Choose your subject area.";
  return "";
}
function savePersonnelEntry(user, name, position, dept) {
  const type = positionType(position);
  return setDoc(doc(db, "personnel", user.uid), {
    name: String(name).slice(0, 120), type, position,
    subject: type === "teaching" && SUBJECTS.includes(dept) ? dept : "",
    office: type === "nonteaching" ? dept : "",
    email: user.email || "", by: user.email || "", updatedAt: serverTimestamp(), ...demoMark()
  }, { merge: true });
}

// Head / Master Teachers added by an admin with no subject areas yet choose them once, here.
const needsSubjects = () => !!(state.perms && state.perms.dll && !state.perms.admin && !state.perms.subjects.length);

// "My profile": opened from the name in the header, and once for older accounts with no position yet.
function openProfile(first) {
  const me = state.me || {};
  const askSubjects = needsSubjects();
  const shownName = me.name || myName();
  const all = [...POSITIONS.teaching, ...POSITIONS.nonteaching];
  const position = all.includes(me.position) ? me.position : "";
  openModal(`${modalHead(first ? "Complete your profile" : "My profile", first ? `Choose your current position${askSubjects ? " and the subject areas you monitor" : ""} so you're included in attendance monitoring.` : esc(state.user.email))}
    <div class="p-6 space-y-3">
      ${field("pf-name", "Full name", "text", `value="${esc(shownName === state.user.email ? "" : shownName)}" maxlength="120"`)}
      ${positionFields("pf", position, position ? me.subject || me.office || "" : "")}
      ${!askSubjects && state.perms && state.perms.dll && !state.perms.admin ? `<div class="flex items-start justify-between gap-3 rounded-lg border border-slate-200 px-3 py-2"><div class="min-w-0"><div class="text-xs font-semibold text-slate-700">Subject areas you monitor</div><div class="text-sm text-slate-600">${esc(state.perms.subjects.join(", "))}</div></div><button data-act="subjects-edit" class="${btnLight} flex-shrink-0"><i data-lucide="pencil" class="w-4 h-4"></i>Edit</button></div>` : ""}
      ${askSubjects ? `<div><div class="text-xs font-semibold text-slate-700 mb-1.5">Subject areas you monitor as Head / Master Teacher</div>
        <div class="grid grid-cols-2 gap-1.5">${subjectChecks("pf-subject", [])}</div>
        <p class="text-[11px] text-slate-500 mt-1.5">You can change these anytime with Edit my subjects on the ILAW page.</p></div>` : ""}
    </div>
    ${modalFoot("profile-save", "Save")}`);
}
async function saveProfile() {
  const name = val("pf-name").replace(/\s+/g, " ");
  const position = val("pf-position"), dept = val("pf-dept");
  if (!name) return toast("Enter your full name.", "warn");
  const err = positionError(position, dept);
  if (err) return toast(err, "warn");
  const askSubjects = needsSubjects();
  const subjects = [...document.querySelectorAll("input[name=pf-subject]:checked")].map((i) => i.value);
  if (askSubjects && !subjects.length) return toast("Pick the subject areas you monitor.", "warn");
  try {
    await setDoc(doc(db, "users", state.user.uid), { name, position, dept, email: state.user.email }, { merge: true });
    await savePersonnelEntry(state.user, name, position, dept);
    await updateProfile(state.user, { displayName: name });
    if (askSubjects) await updateDoc(doc(db, "monitors", state.user.email), { subjects, updatedAt: serverTimestamp() });
    state.profile = { ...(state.profile || {}), name, position, dept };
    closeModal();
    toast("Profile saved");
    render();
  } catch (e) {
    toast(errorText(e), "error");
  }
}
// Head / Master Teachers change the subject areas they monitor themselves, anytime.
function openMySubjects() {
  openModal(`${modalHead("Edit my subjects", "Tick every subject area you monitor.")}
    <div class="px-6 pb-4"><div class="grid grid-cols-2 gap-1.5">${subjectChecks("ms-subject", state.perms.subjects)}</div></div>
    ${modalFoot("subjects-save", "Save")}`);
}
async function saveMySubjects() {
  const subjects = [...document.querySelectorAll("input[name=ms-subject]:checked")].map((i) => i.value);
  if (!subjects.length) return toast("Tick at least one subject area.", "warn");
  try {
    await updateDoc(doc(db, "monitors", state.user.email), { subjects, updatedAt: serverTimestamp() });
    closeModal();
    toast("Subject areas saved.");
  } catch (e) {
    toast(errorText(e), "error");
  }
}
function profileBar() {
  if (!state.meLoaded || state.me) return "";
  return `<div class="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-950">
    <span class="inline-flex items-center gap-2"><i data-lucide="user-round-pen" class="w-4 h-4 text-blue-700"></i>Choose your current position to complete your profile.</span>
    <button data-act="profile" class="${btnDark}">Complete profile</button></div>`;
}

function sendAccessRequest(email, name, position, roles) {
  return setDoc(doc(db, "accessRequests", email), {
    name: String(name || "").slice(0, 120), email, position: String(position || "").slice(0, 120),
    hr: roles.hr, clinic: roles.clinic, dll: roles.dll, subjects: roles.subjects, createdAt: serverTimestamp()
  });
}

// Shown on Home for people without Monitoring access.
function staffBar() {
  if (state.perms) return "";
  const r = state.request;
  if (r) {
    return `<div class="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
      <span class="inline-flex items-center gap-2"><i data-lucide="hourglass" class="w-4 h-4 text-amber-700"></i>Your request for <strong>${esc(rolesText(r))}</strong> access is waiting for an admin to approve it.</span>
      <button data-act="req-cancel" class="text-xs font-semibold text-amber-800 hover:underline">Cancel request</button></div>`;
  }
  return `<div class="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600">
    <span class="inline-flex items-center gap-2"><i data-lucide="clipboard-check" class="w-4 h-4 text-brand-600"></i>Are you the School Clinic, or a Head / Master Teacher?</span>
    <button data-act="req-open" class="${btnLight}">Request Monitoring access</button></div>`;
}

function openRequest() {
  openModal(`${modalHead("Request Monitoring access", "An admin approves this. You keep your award application.")}
    <div class="p-6 space-y-3">${roleFields("req", null)}</div>
    ${modalFoot("req-save", "Send request")}`);
}
async function saveRequest() {
  const roles = readRoles("req");
  if (typeof roles === "string") return toast(roles, "warn");
  try {
    await sendAccessRequest(state.user.email, myName(), state.profile && state.profile.position, roles);
    closeModal();
    toast("Request sent. You'll get the Monitoring tab once an admin approves it.");
  } catch (e) {
    toast(errorText(e), "error");
  }
}
async function cancelRequest() {
  try { await deleteDoc(doc(db, "accessRequests", state.user.email)); toast("Request cancelled"); } catch (e) { toast(errorText(e), "error"); }
}

// Live listeners, replaced when the month / week changes and dropped on sign-out.
// Public demo accounts (…@svnhs-demo.ph) work only on records marked demo: true; firestore.rules enforces it.
const isDemoUser = () => isDemoEmail(state.user && state.user.email);
const demoOnly = (...w) => (isDemoUser() ? [where("demo", "==", true), ...w] : w);
const demoMark = () => (isDemoUser() ? { demo: true } : {});
const aorDocId = (week) => (isDemoUser() ? `demo-${week}` : week);

function watch(key, ref, set) {
  if (state.watches[key]) state.watches[key]();
  state.watches[key] = onSnapshot(ref, (snap) => {
    const out = {};
    snap.forEach((d) => { out[d.id] = { id: d.id, ...d.data() }; });
    set(out);
    render();
  }, (e) => toast(errorText(e), "error"));
}
function startMonitoring() {
  const p = state.perms;
  if (!p) return;
  if (p.hr || p.dll) watch("personnel", query(collection(db, "personnel"), ...demoOnly()), (d) => { state.personnelRaw = d; state.personnel = dropJoined(d); });
  if (p.clinic || p.hr) watchSections();
  if (p.clinic) watch("aor", query(collection(db, "aor"), ...demoOnly()), (d) => {
    state.aor = Object.fromEntries(Object.values(d).filter((x) => isDay(x.week) && !!x.demo === isDemoUser()).map((x) => [x.week, x]));
  });
  if (p.admin) watch("monitors", query(collection(db, "monitors"), ...demoOnly()), (d) => { state.monitors = d; });
  if (p.admin) watch("requests", query(collection(db, "accessRequests"), ...demoOnly()), (d) => { state.requests = d; });
  if (p.hr) watchAttendance();
  if (p.dll) watchDll();
}
function restartMonitoring() {
  Object.values(state.watches).forEach((f) => f());
  state.watches = {};
  startMonitoring();
}
function watchAttendance() {
  const m = state.mon.month;
  watch("attendance", query(collection(db, "attendance"), ...demoOnly(where("date", ">=", `${m}-01`), where("date", "<=", `${m}-31`))),
    (d) => { state.attendance = d; });
}
function watchDll() {
  state.dllDrafts = {};
  watch("dll", query(collection(db, "dll"), ...demoOnly(where("week", "==", state.mon.week))), (d) => { state.dll = d; });
}

// ----- Shared bits -----
const inputCls = "text-sm px-3 py-2 rounded-lg border border-slate-300 focus:ring-2 focus:ring-blue-500 focus:border-blue-500";
const btnDark = "inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg border border-depedGold-500 bg-depedGold-500 hover:bg-depedGold-600 text-white text-sm font-semibold whitespace-nowrap transition-colors";
const btnLight = "inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg border border-black/20 bg-brand-50 hover:bg-brand-100 text-brand-950 text-sm font-semibold whitespace-nowrap transition-colors";
const val = (id) => { const el = document.getElementById(id); return el ? el.value.trim() : ""; };
const lbl = (forId, text) => `<label for="${forId}" class="block text-xs font-semibold text-slate-700 mb-1">${text}</label>`;
const chip = (text, cls) => `<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold border ${cls}">${text}</span>`;
const panel = (inner) => `<div class="bg-brand-50 rounded-[10px] border border-black/10 shadow-[0_1px_2px_rgba(0,0,0,0.05),0_4px_16px_rgba(0,0,0,0.04)] overflow-hidden">${inner}</div>`;
const panelHead = (title, right = "") => `<div class="px-5 pt-4 pb-3 flex flex-wrap items-baseline justify-between gap-2"><h3 class="text-base font-bold text-brand-950">${title}</h3>${right}</div>`;
const empty = (msg) => `<div class="p-10 text-center text-sm text-slate-400">${msg}</div>`;
const table = (heads, rows) => `<div class="overflow-x-auto"><table class="w-full text-sm">
  <thead class="text-xs uppercase tracking-[0.04em] text-brand-500 border-b border-black/10"><tr>${heads.map((h) => `<th class="text-left font-semibold px-4 py-2.5 whitespace-nowrap">${h}</th>`).join("")}</tr></thead>
  <tbody class="divide-y divide-black/10">${rows.join("")}</tbody></table></div>`;
const selectBox = (id, act, options, value, cls = "") => `<select id="${id}" ${act ? `data-act="${act}"` : ""} class="${inputCls} ${cls}">${options.map(([v, t]) => `<option value="${esc(v)}" ${String(v) === String(value) ? "selected" : ""}>${esc(t)}</option>`).join("")}</select>`;
const iconBtn = (act, id, icon, title) => `<button data-act="${act}" data-id="${esc(id)}" title="${title}" class="p-1.5 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition"><i data-lucide="${icon}" class="w-4 h-4"></i></button>`;
const delBtn = (col, id) => `<button data-act="mon-del" data-col="${col}" data-id="${esc(id)}" title="Delete" class="p-1.5 rounded-md text-red-500 hover:text-red-700 hover:bg-red-50 transition"><i data-lucide="trash-2" class="w-4 h-4"></i></button>`;
const modalHead = (title, sub = "") => `<div class="px-6 pt-5 pb-3"><h3 class="text-lg font-bold text-brand-950">${title}</h3>${sub ? `<p class="mt-0.5 text-sm text-brand-600">${sub}</p>` : ""}</div>`;
const modalFoot = (act, text, id = "") => `<div class="bg-slate-50 px-6 py-3.5 border-t border-slate-200 flex justify-end gap-2">
  <button data-close class="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900">Cancel</button>
  <button data-act="${act}" data-id="${esc(id)}" class="px-5 py-2.5 bg-depedGold-500 hover:bg-depedGold-600 text-white rounded-lg text-sm font-semibold transition-colors">${text}</button></div>`;
const pageHead = (title, icon, sub) => `<div class="flex flex-wrap items-start justify-between gap-4 mb-5"><div class="min-w-0"><h2 class="text-[1.6rem] font-bold tracking-tight leading-tight text-brand-950">${title}</h2><p class="mt-1 text-[0.92rem] text-brand-600">${sub}</p></div></div>`;

// ----- Monitoring page -----
function monViews() {
  const p = state.perms || {};
  return [
    ["attendance", "Attendance", "calendar-x", TYPED_MONITORING && p.hr],
    ["aor", "AOR · Cleanest classroom", "sparkles", TYPED_MONITORING && p.clinic],
    ["dll", "ILAW · Lesson plan", "book-open-check", TYPED_MONITORING && p.dll],
    ["heads", "Head / Master Teachers", "user-check", TYPED_MONITORING && p.admin],
    ["personnel", "Personnel", "users", p.hr || p.dll],
    ["access", `Staff access${Object.keys(state.requests).length ? ` (${Object.keys(state.requests).length} new)` : ""}`, "shield-check", p.admin]
  ].filter((v) => v[3]);
}

function renderMonitor() {
  const views = monViews();
  if (!views.length) {
    main.innerHTML = `${pageHead("Monitoring", "clipboard-check", "Monitoring sheets")}${panel(empty("Monitoring is now done by the admins by uploading photos of the paper sheets. There is nothing to fill in here."))}`;
    return;
  }
  if (!views.some((v) => v[0] === state.mon.view)) state.mon.view = views[0][0];
  const body = { attendance: monAttendance, aor: monAor, dll: monDll, heads: monHeads, personnel: monPersonnel, access: monAccess }[state.mon.view]();
  const uploadBar = !TYPED_MONITORING && state.perms && state.perms.admin ? `<div class="mb-5 flex flex-wrap items-center gap-2 bg-brand-50 border border-black/10 rounded-[10px] p-4">
      <span class="text-sm font-semibold text-brand-950 mr-2"><i data-lucide="upload" class="w-4 h-4 inline -mt-0.5"></i> Upload a monitoring sheet:</span>
      <button data-act="rec-upload" data-kind="ilaw" class="${btnDark}"><i data-lucide="camera" class="w-4 h-4"></i>DLL-ILAW sheet</button>
      <button data-act="rec-upload" data-kind="clean" class="${btnDark}"><i data-lucide="camera" class="w-4 h-4"></i>Cleanest classroom sheet</button>
      <button data-act="tab" data-tab="records" class="${btnLight}">See uploaded sheets</button></div>` : "";
  main.innerHTML = `${pageHead("Monitoring", "clipboard-check", TYPED_MONITORING ? "Attendance, AOR (Area of Responsibility) and ILAW lesson plans" : "Personnel list and staff access. Monitoring sheets are uploaded under Uploaded records.")}
    ${uploadBar}
    <div class="flex flex-wrap gap-2 mb-5">
      ${views.map(([id, text, icon]) => `<button data-act="mon-view" data-view="${id}" class="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-sm font-semibold border transition-colors ${state.mon.view === id ? "bg-brand-50 text-brand-950 border-black/20 shadow-sm" : "text-brand-600 border-transparent hover:bg-brand-100 hover:text-brand-950"}">
        <i data-lucide="${icon}" class="w-4 h-4"></i>${text}</button>`).join("")}
    </div>
    ${body}`;
}

// ----- Attendance (Head / Master Teachers) -----
function attendanceSummary(recs) {
  const m = {};
  for (const r of recs) {
    const s = (m[r.pid] ||= { pid: r.pid, name: r.name, ptype: r.ptype, days: 0, lates: 0, minutes: 0, uniform: 0 });
    if (r.type === "absent") s.days += (DURATION[r.duration] || DURATION.whole)[1];
    else if (r.type === "uniform") s.uniform++;
    else { s.lates++; s.minutes += Number(r.minutes) || 0; }
  }
  return Object.values(m).sort(byName);
}

// 75 → "1 h 15 min"
const fmtMins = (m) => (!m ? "—" : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`);

// Tardiness: the Head / Master Teacher enters the time in; minutes late are counted from the official start of the school day.
const SCHOOL_START = "07:30";
const toMins = (t) => { const [h, m] = String(t).split(":").map(Number); return h * 60 + m; };
const minutesLate = (timeIn) => (/^\d{2}:\d{2}$/.test(timeIn || "") ? Math.max(0, toMins(timeIn) - toMins(SCHOOL_START)) : 0);
function lateText(timeIn, savedMinutes = 0) {
  if (!timeIn) return savedMinutes ? `${fmtMins(savedMinutes)} late (no time in recorded)` : `Enter the time in. Minutes late are counted from ${fmtTime(SCHOOL_START)}.`;
  const m = minutesLate(timeIn);
  return m ? `${m} minute${m === 1 ? "" : "s"} late${m >= 60 ? ` (${fmtMins(m)})` : ""} · class starts at ${fmtTime(SCHOOL_START)}`
    : `Not late: ${fmtTime(timeIn)} is on or before ${fmtTime(SCHOOL_START)}.`;
}

function attRecord(r) {
  if (r.type === "uniform") return chip("No proper uniform", "bg-violet-50 text-violet-800 border-violet-200");
  if (r.type === "absent") {
    const half = r.duration && r.duration !== "whole" ? ` · ${(DURATION[r.duration] || DURATION.whole)[0]}` : "";
    return `${chip("Absent", "bg-red-50 text-red-800 border-red-200")}<div class="text-xs text-slate-600 mt-1">${esc(r.kind || "—")}${half}</div>`;
  }
  const bits = [r.minutes ? `${r.minutes} min late` : "", r.timeIn ? `in at ${fmtTime(r.timeIn)}` : ""].filter(Boolean).join(" · ");
  return `${chip("Late", "bg-amber-50 text-amber-800 border-amber-300")}${bits ? `<div class="text-xs text-slate-600 mt-1">${bits}</div>` : ""}`;
}

// Attendance has three modes: a daily sheet to tag people, a month grid, and the list of all records.
function monAttendance() {
  const modes = [["daily", "Daily sheet", "list-checks"], ["month", "Month view", "calendar-days"], ["records", "All records", "list"]];
  return `<div class="inline-flex flex-wrap p-1 mb-4 bg-brand-100 rounded-lg border border-black/10">
      ${modes.map(([k, t, icon]) => `<button data-act="att-mode" data-mode="${k}" class="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-sm font-semibold rounded-md transition-colors ${state.mon.attMode === k ? "bg-brand-50 text-brand-950 shadow-sm" : "text-brand-600 hover:text-brand-950"}"><i data-lucide="${icon}" class="w-4 h-4"></i>${t}</button>`).join("")}
    </div>
    ${{ daily: attDaily, month: attMonth, records: attRecords }[state.mon.attMode]()}`;
}

// The loaded month always contains the selected day.
function setAttMonth(m) {
  if (!/^\d{4}-\d{2}$/.test(m || "")) return render();
  if (m !== state.mon.month) { state.mon.month = m; watchAttendance(); }
  if (state.mon.day.slice(0, 7) !== m) state.mon.day = todayIso().slice(0, 7) === m ? todayIso() : `${m}-01`;
  render();
}
function setAttDay(d) {
  if (!isDay(d)) return render();
  state.mon.day = d;
  setAttMonth(d.slice(0, 7));
}
const personFilter = (x) => (!state.mon.ptype || x.type === state.mon.ptype)
  && (!state.mon.q || `${x.name} ${x.position || ""}`.toLowerCase().includes(state.mon.q.toLowerCase()));
const recsOn = (pid, d) => Object.values(state.attendance).filter((r) => r.pid === pid && r.date === d);
const attFilters = (placeholder) => `
  <input id="mon-q" data-act="mon-q" value="${esc(state.mon.q)}" placeholder="${placeholder}" class="${inputCls} flex-1 min-w-[160px]">
  ${selectBox("mon-ptype", "mon-ptype", [["", "All personnel"], ["teaching", "Teaching"], ["nonteaching", "Non-teaching"]], state.mon.ptype)}`;
const noPersonnel = () => panel(empty("No personnel yet. Teaching and non-teaching personnel appear here once they create an account and choose their position."));

function attDaily() {
  const d = state.mon.day;
  const all = Object.values(state.personnel);
  if (!all.length) return noPersonnel();
  const people = all.filter(personFilter).sort(byName);
  const recs = (pid) => recsOn(pid, d);
  const absent = people.filter((x) => recs(x.id).some((r) => r.type === "absent")).length;
  const late = people.filter((x) => recs(x.id).some((r) => r.type === "late")).length;
  const noUniform = people.filter((x) => recs(x.id).some((r) => r.type === "uniform")).length;
  const present = people.filter((x) => !recs(x.id).some((r) => r.type === "absent" && r.duration === "whole")).length;
  const wd = parseDay(d).getDay();
  const markBtn = (x, mark, text, on, onCls) => `<button data-act="att-mark" data-pid="${esc(x.id)}" data-mark="${mark}"
    class="px-3 py-1.5 rounded-full text-xs font-bold border transition ${on ? onCls : "bg-white text-slate-500 border-slate-200 hover:bg-slate-50"}">${text}</button>`;
  const rows = (pt) => people.filter((x) => x.type === pt).map((x) => {
    const rs = recs(x.id);
    const isAbs = rs.some((r) => r.type === "absent"), isLate = rs.some((r) => r.type === "late"), isUni = rs.some((r) => r.type === "uniform");
    return `<tr class="${isAbs ? "bg-red-50/50" : isLate ? "bg-amber-50/50" : ""}">
      <td class="px-4 py-3"><div class="font-semibold text-slate-900">${esc(x.name)}</div><div class="text-xs text-slate-500">${esc(x.position) || PTYPE[x.type]}${x.subject ? ` · ${esc(x.subject)}` : ""}</div></td>
      <td class="px-4 py-3"><div class="flex flex-wrap gap-1.5">
        ${markBtn(x, "present", "Present", !isAbs && !isLate, "bg-emerald-600 text-white border-emerald-700")}
        ${markBtn(x, "absent", "Absent", isAbs, "bg-red-600 text-white border-red-700")}
        ${markBtn(x, "late", "Late", isLate, "bg-amber-400 text-amber-950 border-amber-500")}
        ${markBtn(x, "uniform", "No uniform", isUni, "bg-violet-600 text-white border-violet-700")}
      </div></td>
      <td class="px-4 py-3 text-xs">${rs.length ? rs.map((r) => `<div class="flex items-start justify-between gap-2">
          <div>${attRecord(r)}${r.remarks ? `<div class="text-slate-500 mt-0.5 whitespace-pre-line">${esc(r.remarks)}</div>` : ""}</div>
          <div class="flex-shrink-0">${iconBtn("att-edit", r.id, "pencil", "Edit")}</div></div>`).join("") : `<span class="text-slate-400">—</span>`}</td>
    </tr>`;
  });
  const section = (pt) => {
    const r = rows(pt);
    return r.length ? panel(panelHead(`${PTYPE[pt]} personnel · ${r.length}`) + table(["Name", "Attendance", "Details"], r)) : "";
  };
  return `
    <div class="flex flex-wrap items-center gap-2 mb-4">
      <div class="inline-flex items-center rounded-lg border border-slate-300 bg-white overflow-hidden">
        <button data-act="att-day" data-step="-1" title="Previous day" class="px-2.5 py-2 hover:bg-slate-50"><i data-lucide="chevron-left" class="w-4 h-4"></i></button>
        <span class="px-2 text-xs font-bold text-slate-700 whitespace-nowrap">${fmtDay(d, { weekday: "long", month: "long", day: "numeric", year: "numeric" })}</span>
        <button data-act="att-day" data-step="1" title="Next day" class="px-2.5 py-2 hover:bg-slate-50"><i data-lucide="chevron-right" class="w-4 h-4"></i></button>
      </div>
      <input id="att-day-pick" type="date" data-act="att-day-pick" value="${d}" title="Pick a day" class="${inputCls}">
      ${d !== todayIso() ? `<button data-act="att-day-today" class="${btnLight}">Today</button>` : ""}
      ${attFilters("Search name")}
    </div>
    ${wd === 0 || wd === 6 ? `<div class="mb-4 text-xs font-semibold text-slate-600 bg-slate-100 border border-slate-200 rounded-lg px-3 py-2">This day is a ${wd === 0 ? "Sunday" : "Saturday"}. Only tag people if there was work or an activity.</div>` : ""}
    <div class="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-5">
      ${statTile("Present", present, "bg-emerald-50 text-emerald-900 border-emerald-300")}
      ${statTile("Absent", absent, "bg-red-50 text-red-900 border-red-200")}
      ${statTile("Late", late, "bg-amber-50 text-amber-900 border-amber-300")}
      ${statTile("No proper uniform", noUniform, "bg-violet-50 text-violet-900 border-violet-200")}
    </div>
    <p class="text-xs text-slate-500 mb-3">${people.length} personnel. Everyone is <strong class="text-emerald-700">Present</strong> unless tagged. Tap <strong class="text-red-700">Absent</strong>, <strong class="text-amber-700">Late</strong> or <strong class="text-violet-700">No uniform</strong> to add the details.</p>
    <div class="space-y-5">${section("teaching")}${section("nonteaching")}${people.length ? "" : panel(empty("No one matches."))}</div>`;
}

function attMonth() {
  const m = state.mon.month;
  const all = Object.values(state.personnel);
  if (!all.length) return noPersonnel();
  const people = all.filter(personFilter).sort((a, b) => a.type.localeCompare(b.type) * -1 || byName(a, b));
  const [y, mo] = m.split("-").map(Number);
  const days = Array.from({ length: new Date(y, mo, 0).getDate() }, (_, i) => `${m}-${pad(i + 1)}`);
  const today = todayIso();
  const idx = {};
  Object.values(state.attendance).forEach((r) => { ((idx[r.pid] ||= {})[r.date] ||= []).push(r); });
  const weekend = (d) => [0, 6].includes(parseDay(d).getDay());
  const cell = (x, d) => {
    const rs = (idx[x.id] || {})[d] || [];
    const abs = rs.find((r) => r.type === "absent"), late = rs.find((r) => r.type === "late"), uni = rs.find((r) => r.type === "uniform");
    const mark = (abs ? (abs.duration && abs.duration !== "whole" ? "½" : "A") : "") + (late ? "L" : "") + (uni ? "U" : "");
    const cls = abs ? "bg-red-500 text-white" : late ? "bg-amber-400 text-amber-950" : uni ? "bg-violet-500 text-white" : weekend(d) ? "bg-slate-100 text-slate-300 hover:bg-slate-200" : "text-slate-300 hover:bg-blue-50";
    const tip = rs.length ? rs.map((r) => `${r.type === "absent" ? `Absent: ${r.kind}` : r.type === "uniform" ? "No proper uniform" : `Late${r.minutes ? ` ${r.minutes} min` : ""}`}${r.remarks ? ` (${r.remarks})` : ""}`).join("; ") : "Click to tag";
    return `<td class="px-px py-0.5"><button data-act="att-cell" data-pid="${esc(x.id)}" data-date="${d}" title="${esc(x.name)} · ${fmtDay(d)}: ${esc(tip)}"
      class="min-w-[1.5rem] h-7 px-px rounded text-[11px] font-extrabold transition ${cls} ${d === today ? "ring-2 ring-blue-500" : ""}">${mark || "·"}</button></td>`;
  };
  const sumOf = (x) => attendanceSummary(Object.values(idx[x.id] || {}).flat())[0] || { days: 0, lates: 0, uniform: 0 };
  return `
    <div class="flex flex-wrap items-center gap-2 mb-4">
      <input id="mon-month" type="month" data-act="mon-month" value="${m}" title="Month" class="${inputCls}">
      ${attFilters("Search name")}
    </div>
    <div class="flex flex-wrap items-center gap-3 mb-3 text-xs text-slate-600">
      <span class="inline-flex items-center gap-1.5"><span class="w-5 h-5 rounded bg-red-500 text-white text-[10px] font-extrabold flex items-center justify-center">A</span>Absent</span>
      <span class="inline-flex items-center gap-1.5"><span class="w-5 h-5 rounded bg-red-500 text-white text-[10px] font-extrabold flex items-center justify-center">½</span>Half day absent</span>
      <span class="inline-flex items-center gap-1.5"><span class="w-5 h-5 rounded bg-amber-400 text-amber-950 text-[10px] font-extrabold flex items-center justify-center">L</span>Late</span>
      <span class="inline-flex items-center gap-1.5"><span class="w-5 h-5 rounded bg-violet-500 text-white text-[10px] font-extrabold flex items-center justify-center">U</span>No proper uniform</span>
      <span class="inline-flex items-center gap-1.5"><span class="w-5 h-5 rounded bg-slate-100 border border-slate-200"></span>Weekend</span>
      <span class="text-slate-500">Click a day to tag or edit it.</span>
    </div>
    ${panel(panelHead(`${fmtMonth(m)} · ${people.length} personnel`) + (people.length ? `<div class="overflow-x-auto"><table class="text-sm border-collapse">
      <thead class="bg-slate-50 text-[10px] uppercase text-slate-500"><tr>
        <th class="sticky left-0 z-10 bg-slate-50 text-left font-bold px-3 py-2 min-w-[160px]">Name</th>
        ${days.map((d) => `<th class="font-bold px-0 py-1 w-6 text-center ${weekend(d) ? "text-slate-300" : ""}"><div>${"SMTWTFS"[parseDay(d).getDay()]}</div><div class="tabular text-[11px] ${d === today ? "text-blue-700" : "text-slate-700"}">${Number(d.slice(8))}</div></th>`).join("")}
        <th class="font-bold px-2 py-2 text-center text-red-700">Abs</th><th class="font-bold px-2 py-2 text-center text-amber-700">Late</th><th class="font-bold px-2 py-2 text-center text-violet-700" title="Days without proper uniform">Unif</th>
      </tr></thead>
      <tbody class="divide-y divide-black/10">${people.map((x) => {
        const s = sumOf(x);
        return `<tr><td class="sticky left-0 z-10 bg-white px-3 py-1.5"><div class="font-semibold text-slate-900 text-xs whitespace-nowrap">${esc(x.name)}</div><div class="text-[10px] text-slate-500">${PTYPE[x.type]}</div></td>
          ${days.map((d) => cell(x, d)).join("")}
          <td class="px-2 text-center tabular text-xs font-bold text-red-700">${s.days || "—"}</td><td class="px-2 text-center tabular text-xs font-bold text-amber-700">${s.lates || "—"}</td><td class="px-2 text-center tabular text-xs font-bold text-violet-700">${s.uniform || "—"}</td></tr>`;
      }).join("")}</tbody></table></div>` : empty("No one matches.")))}`;
}

// Tag from the daily sheet or the month grid: edit what's there, or start a new record for that person and day.
function tagAttendance(pid, date, type) {
  const existing = recsOn(pid, date).find((r) => !type || r.type === type);
  if (existing) return openAttendance(existing.id);
  openAttendance("", { pid, date, type: type || "absent" });
}
function confirmAttClear(pid) {
  const d = state.mon.day;
  const rs = recsOn(pid, d).filter((r) => r.type !== "uniform");
  if (!rs.length) return;
  const x = state.personnel[pid];
  openModal(`<div class="p-6 space-y-3">
    <h3 class="text-lg font-bold text-slate-900">Mark as present?</h3>
    <p class="text-sm text-slate-600">This removes the ${rs.map((r) => (r.type === "absent" ? "absence" : "late")).join(" and ")} record for <strong>${esc(x ? x.name : rs[0].name)}</strong> on ${fmtDay(d)}.</p>
  </div>
  <div class="bg-slate-50 px-6 py-3.5 border-t border-slate-200 flex justify-end gap-2">
    <button data-close class="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900">Cancel</button>
    <button data-act="att-clear-yes" data-pid="${esc(pid)}" class="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold shadow">Mark present</button>
  </div>`);
}
async function clearAttendance(pid) {
  try {
    const b = writeBatch(db);
    recsOn(pid, state.mon.day).filter((r) => r.type !== "uniform").forEach((r) => b.delete(doc(db, "attendance", r.id)));
    await b.commit();
    closeModal();
    toast("Marked present");
  } catch (e) {
    toast(errorText(e), "error");
  }
}

function attRecords() {
  const f = state.mon;
  const all = Object.values(state.attendance);
  const recs = all
    .filter((r) => !f.ptype || r.ptype === f.ptype)
    .filter((r) => !f.q || String(r.name).toLowerCase().includes(f.q.toLowerCase()))
    .sort((a, b) => b.date.localeCompare(a.date) || byName(a, b));
  const sum = attendanceSummary(recs);
  const days = sum.reduce((n, s) => n + s.days, 0);
  const lates = sum.reduce((n, s) => n + s.lates, 0);
  const uniform = sum.reduce((n, s) => n + s.uniform, 0);
  return `
    <div class="flex flex-wrap items-center gap-2 mb-4">
      <input id="mon-month" type="month" data-act="mon-month" value="${f.month}" title="Month" class="${inputCls}">
      <input id="mon-q" data-act="mon-q" value="${esc(f.q)}" placeholder="Search name" class="${inputCls} flex-1 min-w-[160px]">
      ${selectBox("mon-ptype", "mon-ptype", [["", "All personnel"], ["teaching", "Teaching"], ["nonteaching", "Non-teaching"]], f.ptype)}
      <button data-act="att-new" class="${btnDark}"><i data-lucide="plus" class="w-4 h-4"></i>Record attendance</button>
    </div>
    <div class="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-5">
      ${statTile("Days absent", days, "bg-red-50 text-red-900 border-red-200")}
      ${statTile("Times late", lates, "bg-amber-50 text-amber-900 border-amber-300")}
      ${statTile("Days without proper uniform", uniform, "bg-violet-50 text-violet-900 border-violet-200")}
      ${statTile("Personnel on list", Object.keys(state.personnel).length, "bg-brand-900 text-white border-brand-950")}
    </div>
    <div class="grid grid-cols-1 xl:grid-cols-3 gap-5">
      <div class="xl:col-span-2 min-w-0">${panel(panelHead(`Absences, tardiness and uniform · ${fmtMonth(f.month)}`) + (recs.length
        ? table(["Date", "Name", "Record", "Remarks", ""], recs.map((r) => `<tr>
            <td class="px-4 py-3 whitespace-nowrap tabular text-xs font-semibold text-slate-700">${fmtDay(r.date, { weekday: "short", month: "short", day: "numeric" })}</td>
            <td class="px-4 py-3"><div class="font-semibold text-slate-900">${esc(r.name)}</div><div class="text-xs text-slate-500">${PTYPE[r.ptype] || ""}</div></td>
            <td class="px-4 py-3">${attRecord(r)}</td>
            <td class="px-4 py-3 text-xs text-slate-600 max-w-[260px] whitespace-pre-line">${esc(r.remarks) || "—"}</td>
            <td class="px-4 py-3 text-right whitespace-nowrap">${iconBtn("att-edit", r.id, "pencil", "Edit")}${delBtn("attendance", r.id)}</td>
          </tr>`))
        : empty(all.length ? "No records match these filters." : `Nothing recorded for ${fmtMonth(f.month)}.`)))}</div>
      <div class="min-w-0">${panel(panelHead("Summary per person") + (sum.length
        ? table(["Name", "Absent", "Late", "Uniform"], sum.map((s) => `<tr>
            <td class="px-4 py-2.5"><div class="font-semibold text-slate-900">${esc(s.name)}</div><div class="text-[11px] text-slate-500">${PTYPE[s.ptype] || ""}</div></td>
            <td class="px-4 py-2.5 tabular text-xs font-bold text-red-700 whitespace-nowrap">${s.days ? `${s.days} day${s.days === 1 ? "" : "s"}` : "—"}</td>
            <td class="px-4 py-2.5 tabular text-xs font-bold text-amber-700 whitespace-nowrap">${s.lates ? `${s.lates}×${s.minutes ? ` · ${fmtMins(s.minutes)}` : ""}` : "—"}</td>
            <td class="px-4 py-2.5 tabular text-xs font-bold text-violet-700 whitespace-nowrap">${s.uniform ? `${s.uniform} day${s.uniform === 1 ? "" : "s"}` : "—"}</td>
          </tr>`))
        : empty("Nothing recorded.")))}</div>
    </div>`;
}

// pre: { pid, date, type } to start a new record for someone (daily sheet, month grid).
function openAttendance(id, pre = {}) {
  const r = id ? state.attendance[id] : null;
  const pick = r ? r.pid : pre.pid;
  const day = r ? r.date : pre.date || todayIso();
  const people = Object.values(state.personnel).sort(byName);
  if (!people.length && !r) return toast("No personnel yet. People appear once they create an account.", "warn");
  const type = r ? r.type : pre.type || "absent";
  const group = (pt) => {
    const list = people.filter((p) => p.type === pt);
    return list.length ? `<optgroup label="${PTYPE[pt]}">${list.map((p) => `<option value="${esc(p.id)}" ${pick === p.id ? "selected" : ""}>${esc(p.name)}${p.position ? ` · ${esc(p.position)}` : ""}</option>`).join("")}</optgroup>` : "";
  };
  const typeBtn = (k, text, icon) => `<label class="cursor-pointer">
    <input type="radio" name="att-type" value="${k}" data-act="att-type" ${type === k ? "checked" : ""} class="sr-only peer">
    <span class="flex items-center justify-center gap-2 py-2.5 rounded-lg border-2 text-sm font-bold transition border-slate-200 text-slate-500 peer-checked:border-brand-800 peer-checked:bg-brand-50 peer-checked:text-brand-900"><i data-lucide="${icon}" class="w-4 h-4"></i>${text}</span></label>`;
  const kinds = ABSENCE_KINDS.slice();
  if (r && r.kind && !kinds.includes(r.kind)) kinds.push(r.kind);
  openModal(`${modalHead(r ? "Edit attendance record" : "Record attendance", "Human Resource · Attendance monitoring")}
    <div class="p-6 space-y-4">
      <div>${lbl("att-pid", "Name")}
        <select id="att-pid" class="w-full ${inputCls}">
          <option value="">Choose teacher or non-teaching personnel…</option>
          ${r && !state.personnel[r.pid] ? `<option value="${esc(r.pid)}" selected>${esc(r.name)} (removed from list)</option>` : ""}
          ${group("teaching")}${group("nonteaching")}
        </select></div>
      <div class="grid grid-cols-3 gap-2">${typeBtn("absent", "Absent", "user-x")}${typeBtn("late", "Late / Tardy", "clock")}${typeBtn("uniform", "No uniform", "shirt")}</div>
      <div id="att-absent" class="space-y-3 ${type === "absent" ? "" : "hidden"}">
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          ${field("att-from", r ? "Date" : "Date (from)", "date", `value="${day}"`)}
          ${r ? "" : field("att-to", 'To <span class="font-normal text-slate-400">(if more than 1 day)</span>', "date")}
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>${lbl("att-kind", "Kind of absence")}<select id="att-kind" class="w-full ${inputCls}"><option value="">Choose…</option>${kinds.map((k) => `<option ${r && r.kind === k ? "selected" : ""}>${esc(k)}</option>`).join("")}</select></div>
          <div>${lbl("att-duration", "Duration")}${selectBox("att-duration", "", Object.entries(DURATION).map(([k, [t]]) => [k, t]), r && r.duration ? r.duration : "whole", "w-full")}</div>
        </div>
        ${r ? "" : `<p class="text-[11px] text-slate-500">For several days, also set <strong>To</strong>. Saturdays and Sundays in between are skipped.</p>`}
      </div>
      <div id="att-late" class="space-y-2 ${type === "late" ? "" : "hidden"}">
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          ${field("att-date", "Date", "date", `value="${day}"`)}
          ${field("att-time", "Time in", "time", `data-act="att-time" value="${r ? esc(r.timeIn || "") : ""}"`)}
        </div>
        <div id="att-late-calc" class="text-sm font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">${lateText(r ? r.timeIn : "", r && !r.timeIn ? r.minutes : 0)}</div>
      </div>
      <div id="att-uniform" class="space-y-2 ${type === "uniform" ? "" : "hidden"}">
        ${field("att-udate", "Date", "date", `value="${day}"`)}
        <p class="text-[11px] text-slate-500">Did not wear the proper uniform on this day. Counted per day in the monthly report.</p>
      </div>
      <div>${lbl("att-remarks", 'Remarks <span class="font-normal text-slate-400">(optional)</span>')}
        <textarea id="att-remarks" rows="3" maxlength="500" placeholder="e.g. With approved leave form · fever · heavy traffic" class="w-full ${inputCls} resize-y">${esc(r ? r.remarks : "")}</textarea></div>
    </div>
    ${r ? `<div class="px-6 pb-3"><button data-act="mon-del" data-col="attendance" data-id="${esc(id)}" class="text-xs font-semibold text-red-700 hover:underline">Delete this record</button></div>` : ""}
    ${modalFoot("att-save", r ? "Save changes" : "Save record", id || "")}`);
}

async function saveAttendance(id) {
  const old = id ? state.attendance[id] : null;
  const pid = val("att-pid");
  const person = state.personnel[pid] || (old && old.pid === pid ? { name: old.name, type: old.ptype } : null);
  if (!person) return toast("Choose a name.", "warn");
  const type = (document.querySelector("input[name=att-type]:checked") || {}).value;
  const base = { pid, name: person.name, ptype: person.type, type, remarks: val("att-remarks").slice(0, 500), by: state.user.email, updatedAt: serverTimestamp() };
  let dates;
  if (type === "absent") {
    const from = val("att-from"), to = val("att-to") || from;
    if (!isDay(from)) return toast("Pick the date of absence.", "warn");
    if (!isDay(to) || to < from) return toast("The To date must be on or after the From date.", "warn");
    if (from === to) dates = [from];
    else {
      dates = [];
      for (let d = from; d <= to; d = addDays(d, 1)) { const wd = parseDay(d).getDay(); if (wd !== 0 && wd !== 6) dates.push(d); }
      if (!dates.length) return toast("Those dates are all on a weekend.", "warn");
      if (dates.length > 31) return toast("Record at most 31 school days at a time.", "warn");
    }
    const kind = val("att-kind");
    if (!kind) return toast("Choose the kind of absence.", "warn");
    Object.assign(base, { kind, duration: val("att-duration") || "whole", timeIn: "", minutes: 0 });
  } else if (type === "late") {
    const date = val("att-date");
    if (!isDay(date)) return toast("Pick the date.", "warn");
    const timeIn = val("att-time");
    // Older records saved minutes without a time in; keep those when the time isn't given.
    const minutes = timeIn ? minutesLate(timeIn) : old && old.type === "late" ? old.minutes : 0;
    if (!timeIn && !minutes) return toast("Enter the time in.", "warn");
    if (!(minutes > 0)) return toast(`${fmtTime(timeIn)} is not late. Class starts at ${fmtTime(SCHOOL_START)}.`, "warn");
    dates = [date];
    Object.assign(base, { kind: "", duration: "", timeIn, minutes: Math.min(minutes, 600) });
  } else if (type === "uniform") {
    const date = val("att-udate");
    if (!isDay(date)) return toast("Pick the date.", "warn");
    if (recsOn(pid, date).some((r) => r.type === "uniform" && r.id !== id)) return toast("Already recorded for that day.", "warn");
    dates = [date];
    Object.assign(base, { kind: "", duration: "", timeIn: "", minutes: 0 });
  } else {
    return toast("Choose Absent, Late or No uniform.", "warn");
  }
  try {
    if (id) {
      await updateDoc(doc(db, "attendance", id), { ...base, ...demoMark(), date: dates[0] });
    } else {
      const b = writeBatch(db);
      dates.forEach((d) => b.set(doc(collection(db, "attendance")), { ...base, ...demoMark(), date: d, createdAt: serverTimestamp() }));
      await b.commit();
    }
    closeModal();
    toast(id ? "Record updated" : `Saved: ${person.name} · ${type === "absent" ? `absent ${dates.length > 1 ? `${dates.length} days` : fmtDay(dates[0])}` : type === "uniform" ? "no proper uniform" : "late"}`);
    // Show the month the record went into.
    const m = dates[0].slice(0, 7);
    if (m !== state.mon.month) { state.mon.month = m; watchAttendance(); render(); }
  } catch (e) {
    toast(errorText(e), "error");
  }
}

// ----- AOR: cleanest classroom per week, 1st–3rd per grade level (School Clinic) -----
const GRADES = ["7", "8", "9", "10", "11", "12"];
// A week's results by grade: { "7": { first, second, third }, … }. Older ratings had one top 3 for the
// whole school; those rooms are sorted into grades by the "Grade N" in their name.
function aorGrades(w) {
  if (w && w.grades) return w.grades;
  const out = {};
  PLACES.forEach(([k]) => {
    const room = String((w && w[k]) || "").trim();
    const g = (room.match(/grade\s*(\d{1,2})/i) || [])[1];
    if (room && GRADES.includes(g)) (out[g] ||= {})[k] = room;
  });
  return out;
}
function aorRanking(weeks, grade) {
  const m = {};
  for (const w of weeks) {
    const res = aorGrades(w)[grade] || {};
    PLACES.forEach(([k, , , pts], i) => {
      const room = String(res[k] || "").trim();
      if (!room) return;
      const r = (m[room.toLowerCase()] ||= { room, counts: [0, 0, 0], points: 0 });
      r.counts[i]++;
      r.points += pts;
    });
  }
  return Object.values(m).sort((a, b) => b.points - a.points || b.counts[0] - a.counts[0] || a.room.localeCompare(b.room));
}
const ratedGrades = (w) => GRADES.filter((g) => (aorGrades(w)[g] || {}).first);

function monAor() {
  const now = mondayOf(todayIso());
  const wk = state.mon.aorWeek || now;
  const g0 = state.mon.aorGrade || "7";
  const weeks = Object.values(state.aor).filter((w) => isDay(w.week)).sort((a, b) => b.week.localeCompare(a.week));
  const cur = state.aor[wk];
  const res = aorGrades(cur);
  const done = cur ? ratedGrades(cur).length : 0;
  const rank = aorRanking(weeks, g0).slice(0, 10);
  const card = (g) => {
    const r = res[g] || {};
    return `<div class="bg-brand-50 rounded-[10px] border border-black/10 shadow-sm p-4">
      <div class="flex items-center justify-between"><h4 class="font-bold text-brand-950">Grade ${g}</h4>${r.first ? "" : `<span class="text-[11px] text-slate-400">Not rated</span>`}</div>
      <ol class="mt-2 space-y-1.5 text-sm">${PLACES.map(([k, text, medal]) => `<li class="flex items-center gap-2"><span>${medal}</span>
        ${r[k] ? `<span class="font-semibold text-slate-900 truncate">${esc(r[k])}</span>` : `<span class="text-slate-400">${text} —</span>`}</li>`).join("")}</ol>
    </div>`;
  };
  return `
    <div class="flex flex-wrap items-center gap-2 mb-4">
      <div class="inline-flex items-center rounded-lg border border-slate-300 bg-white overflow-hidden">
        <button data-act="aor-wk" data-step="-7" title="Previous week" class="px-2.5 py-2 hover:bg-slate-50"><i data-lucide="chevron-left" class="w-4 h-4"></i></button>
        <span class="px-2 text-xs font-bold text-slate-700 whitespace-nowrap tabular">Week of ${fmtWeek(wk)}</span>
        <button data-act="aor-wk" data-step="7" title="Next week" class="px-2.5 py-2 hover:bg-slate-50"><i data-lucide="chevron-right" class="w-4 h-4"></i></button>
      </div>
      ${wk !== now ? `<button data-act="aor-wk-now" class="${btnLight}">This week</button>` : ""}
      <span class="text-sm ${done === GRADES.length ? "text-emerald-700 font-semibold" : "text-slate-500"}">${done} of ${GRADES.length} grade levels rated</span>
      <div class="flex-1"></div>
      <button data-act="aor-sections" class="${btnLight}"><i data-lucide="list" class="w-4 h-4"></i>Sections</button>
      <button data-act="aor-edit" data-id="${wk}" class="${btnDark}"><i data-lucide="${cur ? "pencil" : "trophy"}" class="w-4 h-4"></i>${cur ? "Edit this week" : "Rate this week"}</button>
      ${cur ? delBtn("aor", wk) : ""}
    </div>
    ${cur && cur.remarks ? `<p class="text-sm text-slate-600 mb-3"><strong>Remarks:</strong> ${esc(cur.remarks)}</p>` : ""}
    <div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3 mb-6">${GRADES.map(card).join("")}</div>
    ${panel(panelHead("Overall standing", `<span class="text-[11px] text-slate-500">All rated weeks · 1st = 3 pts · 2nd = 2 · 3rd = 1</span>`) + `
      <div class="px-5 pb-3 flex flex-wrap gap-1.5">${GRADES.map((g) => `<button data-act="aor-grade" data-g="${g}" class="px-3 py-1.5 rounded-lg text-sm font-semibold border transition-colors ${g === g0 ? "bg-depedGold-500 text-white border-depedGold-500" : "border-black/10 text-brand-600 hover:bg-brand-100"}">Grade ${g}</button>`).join("")}</div>` + (rank.length
      ? table(["Rank", "Classroom", "🥇", "🥈", "🥉", "Pts"], rank.map((r, i) => `<tr>
          <td class="px-4 py-2.5 tabular text-xs font-bold text-slate-500">${i + 1}</td>
          <td class="px-4 py-2.5 font-semibold text-slate-900">${esc(r.room)}</td>
          ${r.counts.map((c) => `<td class="px-4 py-2.5 tabular text-xs text-slate-600">${c || "—"}</td>`).join("")}
          <td class="px-4 py-2.5 tabular text-sm font-extrabold text-brand-900">${r.points}</td>
        </tr>`))
      : empty(`No Grade ${g0} classroom placed yet.`)))}`;
}

function openAor(week) {
  const w = isDay(week) ? mondayOf(week) : mondayOf(todayIso());
  const res = aorGrades(state.aor[w]);
  const all = Object.values(state.aor);
  if (!GRADES.some((g) => sectionsOf(g).length)) return openSections(true);
  openModal(`${modalHead("AOR · Cleanest classroom", "School Clinic · top 3 classrooms per grade level this week")}
    <div class="p-6 space-y-4">
      <div>${lbl("aor-week", "Any day of the week")}
        <input id="aor-week" type="date" data-act="aor-week" value="${w}" class="w-full ${inputCls}">
        <p id="aor-week-label" class="text-xs font-semibold text-brand-900 mt-1">Week of ${fmtWeek(w)}</p></div>
      <p class="text-xs text-slate-500">Choose the sections for the grade levels you rated. 2nd and 3rd place are optional. A section is missing? <button type="button" data-act="aor-sections" class="font-semibold text-depedGold-500 hover:underline">Edit sections</button></p>
      ${GRADES.map((g) => `<fieldset class="rounded-lg border border-black/10 p-3">
        <legend class="px-1 text-sm font-bold text-brand-950">Grade ${g}</legend>
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
          ${PLACES.map(([k, text, medal]) => `<div><label for="aor-${g}-${k}" class="block text-[11px] font-semibold text-slate-600 mb-0.5">${medal} ${text}</label>
            ${sectionSelect(`aor-${g}-${k}`, g, (res[g] || {})[k] || "")}</div>`).join("")}
        </div>
        ${sectionsOf(g).length ? "" : `<p class="mt-1.5 text-[11px] text-amber-700">No Grade ${g} sections yet. Add them under Sections.</p>`}
      </fieldset>`).join("")}
      <div>${lbl("aor-remarks", 'Remarks <span class="font-normal text-slate-400">(optional)</span>')}
        <textarea id="aor-remarks" rows="2" maxlength="300" class="w-full ${inputCls} resize-y">${esc((state.aor[w] || {}).remarks || "")}</textarea></div>
    </div>
    ${modalFoot("aor-save", "Save ratings")}`);
}

// ----- Sections per grade level (settings/sections), chosen in the AOR ratings -----
// Stored as section names per grade; an AOR place is saved as "Grade 7 – Rosal" (the same form as advisory classes).
const roomName = (g, s) => `Grade ${g} – ${s}`;
const sectionsOf = (g) => ((state.sections && state.sections[g]) || []);
function watchSections() {
  if (state.watches.sections) return;
  state.watches.sections = onSnapshot(doc(db, "settings", "sections"), (snap) => {
    state.sections = snap.exists() ? (snap.data().grades || {}) : {};
    if ($("#modal").classList.contains("hidden")) render();
  }, (e) => toast(errorText(e), "error"));
}
function sectionSelect(id, g, value) {
  const opts = sectionsOf(g).map((s) => roomName(g, s));
  if (value && !opts.some((o) => roomKey(o) === roomKey(value))) opts.unshift(value); // an older entry not in the list
  const cur = opts.find((o) => roomKey(o) === roomKey(value)) || "";
  return `<select id="${id}" class="w-full ${inputCls}"><option value="">—</option>${opts.map((o) => `<option value="${esc(o)}" ${o === cur ? "selected" : ""}>${esc(o.replace(/^Grade \d+ – /, ""))}</option>`).join("")}</select>`;
}
// Sections editor: one section per line for each grade. First time, it's filled with names already used.
function openSections(first) {
  const used = (g) => [...new Set([
    ...Object.values(state.aor).flatMap((x) => PLACES.map(([k]) => (aorGrades(x)[g] || {})[k]).filter(Boolean)),
    ...Object.values(state.personnel || {}).map((p) => p.advisory).filter((a) => (String(a).match(/grade\s*(\d{1,2})/i) || [])[1] === g)
  ].map((r) => String(r).replace(/^\s*grade\s*\d{1,2}\s*[-–—:]?\s*/i, "").trim()).filter(Boolean))];
  openModal(`${modalHead("Sections per grade level", "The School Clinic chooses from these when rating the cleanest classrooms. One section per line.")}
    <div class="p-6 space-y-3">
      ${first ? `<p class="text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">Add the sections first, then rate the week.</p>` : ""}
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">${GRADES.map((g) => `<div>${lbl(`sec-${g}`, `Grade ${g}`)}
        <textarea id="sec-${g}" rows="5" class="w-full ${inputCls} resize-y" placeholder="e.g.&#10;Rosal&#10;Sampaguita">${esc((sectionsOf(g).length ? sectionsOf(g) : used(g)).join("\n"))}</textarea></div>`).join("")}</div>
    </div>
    ${modalFoot("sections-save", "Save sections")}`);
}
async function saveSections() {
  const grades = {};
  for (const g of GRADES) {
    const list = [...new Set(val(`sec-${g}`).split("\n").map((x) => x.replace(/^\s*grade\s*\d{1,2}\s*[-–—:]?\s*/i, "").replace(/\s+/g, " ").trim().slice(0, 60)).filter(Boolean))];
    if (list.length > 40) return toast(`Grade ${g}: up to 40 sections.`, "warn");
    grades[g] = list;
  }
  try {
    await setDoc(doc(db, "settings", "sections"), { grades, by: state.user.email, updatedAt: serverTimestamp() });
    state.sections = grades;
    closeModal();
    toast("Sections saved.");
    render();
  } catch (e) {
    toast(errorText(e), "error");
  }
}

function aorWeekChanged(value) {
  if (!isDay(value)) return;
  const w = mondayOf(value);
  $("#aor-week-label").textContent = `Week of ${fmtWeek(w)}`;
  const r = state.aor[w];
  if (!r) return; // keep whatever was chosen
  const res = aorGrades(r);
  GRADES.forEach((g) => PLACES.forEach(([k]) => { $(`#aor-${g}-${k}`).value = (res[g] || {})[k] || ""; }));
  $("#aor-remarks").value = r.remarks || "";
}

async function saveAor() {
  const day = val("aor-week");
  if (!isDay(day)) return toast("Pick the week.", "warn");
  const week = mondayOf(day);
  const grades = {};
  for (const g of GRADES) {
    const [first, second, third] = PLACES.map(([k]) => val(`aor-${g}-${k}`).replace(/\s+/g, " ").slice(0, 80));
    if (!first && !second && !third) continue;
    if (!first) return toast(`Grade ${g}: choose the 1st place section.`, "warn");
    if (third && !second) return toast(`Grade ${g}: fill in 2nd place before 3rd.`, "warn");
    const named = [first, second, third].filter(Boolean).map((x) => x.toLowerCase());
    if (new Set(named).size !== named.length) return toast(`Grade ${g}: a classroom can only take one place.`, "warn");
    grades[g] = { first, second, third };
  }
  if (!Object.keys(grades).length) return toast("Choose the 1st place section for at least one grade level.", "warn");
  try {
    await setDoc(doc(db, "aor", aorDocId(week)), { week, grades, remarks: val("aor-remarks").slice(0, 300), by: state.user.email, updatedAt: serverTimestamp(), ...demoMark() });
    state.mon.aorWeek = week;
    closeModal();
    toast(`Saved: week of ${fmtWeek(week)} · ${Object.keys(grades).length} grade level${Object.keys(grades).length === 1 ? "" : "s"}`);
  } catch (e) {
    toast(errorText(e), "error");
  }
}

// ----- ILAW lesson plan, weekly (Head / Master Teachers, per subject area, per teacher) -----
const dllTeachers = (s) => Object.values(state.personnel).filter((x) => x.type === "teaching" && x.subject === s).sort(byName);
function dllCurrent(pid) {
  const old = state.dll[`${state.mon.week}_${pid}`] || {};
  const d = state.dllDrafts[pid] || {};
  return { status: d.status !== undefined ? d.status : old.status || "", remarks: d.remarks !== undefined ? d.remarks : old.remarks || "", old };
}
function dllChanges() {
  return Object.keys(state.dllDrafts).filter((pid) => {
    const c = dllCurrent(pid);
    return c.status !== (c.old.status || "") || c.remarks.trim() !== (c.old.remarks || "");
  });
}
function dllDiscardOk() {
  return !dllChanges().length || confirm("You have unsaved ILAW changes. Discard them?");
}
function setDllWeek(w) {
  if (!isDay(w) || w === state.mon.week) return render();
  if (!dllDiscardOk()) return render();
  state.mon.week = w;
  watchDll();
  render();
}

function monDll() {
  const subs = state.perms.subjects;
  if (!subs.length) return panel(empty(`No subject areas are set for you yet. <button data-act="profile" class="font-semibold text-depedGold-500 hover:underline">Choose your subject areas</button>`));
  if (!subs.includes(state.mon.subject)) state.mon.subject = subs[0];
  const s = state.mon.subject, w = state.mon.week;
  const teachers = dllTeachers(s);
  // Plans submitted through Teacher tools → Lesson planning for this subject and week.
  if (!state.watches.weekPlans || state.plansKey !== `${w}|${s}`) {
    state.plansKey = `${w}|${s}`;
    state.weekPlans = {};
    watch("weekPlans", query(collection(db, "ilaw"), ...demoOnly(where("week", "==", w), where("subject", "==", s))), (d) => { state.weekPlans = d; });
  }
  const plansOf = (pid) => Object.values(state.weekPlans).filter((p) => p.uid === pid && p.status !== "draft");
  // No status yet: take it from the submission time (On time / Late); Save keeps it.
  for (const t of teachers) {
    const c = dllCurrent(t.id), sub = plansOf(t.id).filter((p) => p.status === "submitted");
    if (!c.status && !state.dllDrafts[t.id] && sub.length) state.dllDrafts[t.id] = { status: sub.some((p) => ilawTiming(p) === "ontime") ? "ontime" : "late", remarks: c.remarks, auto: true };
  }
  const changed = new Set(dllChanges());
  const count = (k) => teachers.filter((t) => dllCurrent(t.id).status === k).length;
  const seg = (t, c) => Object.entries(DLL_STATUS).map(([k, st]) => `<label class="cursor-pointer">
      <input type="radio" class="sr-only" name="dll-${t.id}" value="${k}" data-act="dll-status" data-pid="${esc(t.id)}" ${c.status === k ? "checked" : ""}>
      <span class="inline-block px-2.5 py-1 rounded-full text-[11px] font-bold border transition ${c.status === k ? st.cls : "bg-white text-slate-500 border-slate-200 hover:bg-slate-50"}">${st.label}</span></label>`).join("");
  return `
    <div class="flex flex-wrap items-center gap-2 mb-4">
      ${selectBox("dll-subject", "dll-subject", subs.map((x) => [x, x]), s)}
      ${state.perms.admin ? "" : `<button data-act="subjects-edit" class="${btnLight}"><i data-lucide="pencil" class="w-4 h-4"></i>Edit my subjects</button>`}
      <div class="inline-flex items-center rounded-lg border border-slate-300 bg-white overflow-hidden">
        <button data-act="dll-week" data-step="-7" title="Previous week" class="px-2.5 py-2 hover:bg-slate-50"><i data-lucide="chevron-left" class="w-4 h-4"></i></button>
        <span class="px-2 text-xs font-bold text-slate-700 whitespace-nowrap tabular">Week of ${fmtWeek(w)}</span>
        <button data-act="dll-week" data-step="7" title="Next week" class="px-2.5 py-2 hover:bg-slate-50"><i data-lucide="chevron-right" class="w-4 h-4"></i></button>
      </div>
      <input id="dll-week-pick" type="date" data-act="dll-week-pick" value="${w}" title="Jump to a week" class="${inputCls}">
      ${w !== mondayOf(todayIso()) ? `<button data-act="dll-today" class="${btnLight}">This week</button>` : ""}
      <span class="flex-1"></span>
      ${teachers.length ? `<button data-act="dll-all-ontime" class="${btnLight}"><i data-lucide="check-check" class="w-4 h-4"></i>Mark unchecked as on time</button>
      <button data-act="dll-save" ${changed.size ? "" : "disabled"} class="${btnDark} ${changed.size ? "" : "opacity-40 cursor-not-allowed"}"><i data-lucide="save" class="w-4 h-4"></i>Save${changed.size ? ` (${changed.size})` : ""}</button>` : ""}
    </div>
    <div class="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-5">
      ${statTile("On time", count("ontime"), "bg-emerald-50 text-emerald-900 border-emerald-300")}
      ${statTile("Late", count("late"), "bg-amber-50 text-amber-900 border-amber-300")}
      ${statTile("Not submitted", count("missing"), "bg-red-50 text-red-900 border-red-200")}
      ${statTile("Not checked yet", count(""), "bg-slate-100 text-slate-800 border-slate-300")}
    </div>
    ${panel(panelHead(`${esc(s)} teachers · ${teachers.length}`) + (teachers.length
      ? table(["Teacher", "ILAW this week", "Remarks"], teachers.map((t) => {
          const c = dllCurrent(t.id);
          return `<tr class="${changed.has(t.id) ? "bg-amber-50/70" : ""}">
            <td class="px-4 py-3"><div class="font-semibold text-slate-900">${esc(t.name)}</div><div class="text-xs text-slate-500">${esc(t.position) || "Teacher"}</div>
              ${plansOf(t.id).map((p) => `<button data-act="ilaw-view" data-id="${esc(p.id)}" class="mt-1 flex items-center gap-1.5 text-left text-[11px] text-depedGold-500 hover:underline"><i data-lucide="file-text" class="w-3.5 h-3.5 flex-shrink-0"></i><span>${esc(p.title || "ILAW")} · ${p.status === "returned" ? "returned" : `${ilawTiming(p) === "late" ? "late" : "on time"}, ${fmtWhen(tsDate(p.submittedAt))}`}${p.checkedBy ? " · checked" : ""}</span></button>`).join("")}</td>
            <td class="px-4 py-3"><div class="flex flex-wrap gap-1.5">${seg(t, c)}</div>${(state.dllDrafts[t.id] || {}).auto ? `<div class="text-[10px] text-slate-500 mt-1">From the submission time. Click Save to keep it.</div>` : ""}</td>
            <td class="px-4 py-3"><input id="dll-r-${esc(t.id)}" data-act="dll-remarks" data-pid="${esc(t.id)}" value="${esc(c.remarks)}" maxlength="300" placeholder="Remarks (optional)" class="w-full min-w-[180px] text-xs px-2.5 py-2 rounded-md border border-slate-300 focus:ring-1 focus:ring-blue-500"></td>
          </tr>`;
        }))
      : empty(`No ${esc(s)} teachers yet. Teachers appear here once they create an account with subject area ${esc(s)}.`)))}`;
}

// ----- Head / Master Teachers (admins): did each Head submit their own ILAW, and check their teachers'? -----
// A plan loaded for the ILAW page or for the Heads page.
function anyWeekPlan(id) {
  if (state.weekPlans[id]) return state.weekPlans[id];
  for (const plans of Object.values(state.headPlans)) if (plans[id]) return plans[id];
  return null;
}
function headsList() {
  const people = Object.values(state.personnel);
  return Object.values(state.monitors).filter((m) => m.dll === true).map((m) => {
    const email = String(m.id || "").toLowerCase();
    const person = people.find((x) => String(x.email || "").toLowerCase() === email) || null;
    return { email, name: (person && person.name) || m.name || email, position: (person && person.position) || "Head / Master Teacher", person, subjects: (m.subjects || []).filter((x) => SUBJECTS.includes(x)) };
  }).sort(byName);
}
function monHeads() {
  const w = state.mon.week;
  const heads = headsList();
  // Each Head's own ILAW is filed under the subject they teach: watch those subjects for this week.
  const subs = [...new Set(heads.map((h) => h.person && h.person.subject).filter((x) => x && SUBJECTS.includes(x)))].sort();
  const key = `${w}|${subs.join(",")}`;
  if (state.headsKey !== key) {
    state.headsKey = key;
    for (const k of Object.keys(state.watches)) if (k.startsWith("headPlans:")) { state.watches[k](); delete state.watches[k]; }
    state.headPlans = {};
    for (const sub of subs) {
      watch(`headPlans:${sub}`, query(collection(db, "ilaw"), ...demoOnly(where("week", "==", w), where("subject", "==", sub))), (d) => { state.headPlans[sub] = d; });
    }
  }
  const rows = heads.map((h) => {
    const own = h.person ? Object.values(state.headPlans[h.person.subject] || {}).filter((p) => p.uid === h.person.id) : [];
    const handedIn = own.filter((p) => p.status !== "draft");
    const checks = h.subjects.map((sub) => {
      const teachers = dllTeachers(sub);
      const done = teachers.filter((t) => state.dll[`${w}_${t.id}`]).length;
      return { sub, done, total: teachers.length };
    });
    const left = checks.reduce((n, c) => n + (c.total - c.done), 0);
    return { h, own, handedIn, checks, left, checkDone: h.subjects.length > 0 && left === 0 };
  });
  const ownCount = rows.filter((r) => r.handedIn.length).length;
  const checkCount = rows.filter((r) => r.checkDone).length;
  const ownCell = (r) => {
    if (!r.h.person) return chip("No account yet", "bg-slate-100 text-slate-700 border-slate-300");
    if (!r.h.person.subject) return chip("No subject area on their profile", "bg-slate-100 text-slate-700 border-slate-300");
    if (!r.own.length) return chip("Not submitted", "bg-red-50 text-red-800 border-red-200");
    return r.own.map((p) => p.status === "draft"
      ? `<div>${chip("Draft only, not submitted", "bg-amber-50 text-amber-800 border-amber-300")}</div>`
      : `<button data-act="ilaw-view" data-id="${esc(p.id)}" class="block text-left hover:underline">${planPill(p)} <span class="text-[11px] text-slate-500">${esc(p.title || "ILAW")}${p.submittedAt ? ` · ${fmtWhen(tsDate(p.submittedAt))}` : ""}</span></button>`).join("");
  };
  const checkCell = (r) => {
    if (!r.h.subjects.length) return chip("No subject areas set", "bg-slate-100 text-slate-700 border-slate-300");
    return `<div class="flex flex-wrap gap-1.5">${r.checks.map((c) => chip(`${esc(c.sub)}: ${c.done}/${c.total}`,
      c.total === 0 ? "bg-slate-100 text-slate-700 border-slate-300" : c.done >= c.total ? "bg-emerald-50 text-emerald-800 border-emerald-300" : c.done ? "bg-amber-50 text-amber-800 border-amber-300" : "bg-red-50 text-red-800 border-red-200")).join("")}</div>
      <div class="text-[11px] mt-1 ${r.checkDone ? "text-emerald-700 font-semibold" : "text-slate-500"}">${r.checkDone ? "All teachers checked" : `${r.left} teacher${r.left === 1 ? "" : "s"} not checked yet`}</div>`;
  };
  return `
    <div class="flex flex-wrap items-center gap-2 mb-4">
      <div class="inline-flex items-center rounded-lg border border-slate-300 bg-white overflow-hidden">
        <button data-act="dll-week" data-step="-7" title="Previous week" class="px-2.5 py-2 hover:bg-slate-50"><i data-lucide="chevron-left" class="w-4 h-4"></i></button>
        <span class="px-2 text-xs font-bold text-slate-700 whitespace-nowrap tabular">Week of ${fmtWeek(w)}</span>
        <button data-act="dll-week" data-step="7" title="Next week" class="px-2.5 py-2 hover:bg-slate-50"><i data-lucide="chevron-right" class="w-4 h-4"></i></button>
      </div>
      <input type="date" data-act="dll-week-pick" value="${w}" title="Jump to a week" class="${inputCls}">
      ${w !== mondayOf(todayIso()) ? `<button data-act="dll-today" class="${btnLight}">This week</button>` : ""}
    </div>
    <div class="grid grid-cols-2 lg:grid-cols-3 gap-3 mb-5">
      ${statTile("Head / Master Teachers", heads.length, "bg-slate-100 text-slate-800 border-slate-300")}
      ${statTile("Submitted their own ILAW", ownCount, "bg-emerald-50 text-emerald-900 border-emerald-300")}
      ${statTile("Finished checking their teachers", checkCount, "bg-blue-50 text-blue-900 border-blue-200")}
    </div>
    ${panel(panelHead(`Head / Master Teachers · ${heads.length}`, `<span class="text-xs text-slate-500">Own ILAW, and the weekly check of their teachers' ILAW</span>`) + (heads.length
      ? table(["Head / Master Teacher", "Own ILAW this week", "Checked their teachers"], rows.map((r) => `<tr>
          <td class="px-4 py-3"><div class="font-semibold text-slate-900">${esc(r.h.name)}</div><div class="text-xs text-slate-500">${esc(r.h.position)}${r.h.person && r.h.person.subject ? ` · teaches ${esc(r.h.person.subject)}` : ""}</div></td>
          <td class="px-4 py-3">${ownCell(r)}</td>
          <td class="px-4 py-3">${checkCell(r)}</td>
        </tr>`))
      : empty("No Head / Master Teachers yet. Give them access under Staff access.")))}`;
}

function markAllOnTime() {
  let n = 0;
  for (const t of dllTeachers(state.mon.subject)) {
    if (!dllCurrent(t.id).status) { (state.dllDrafts[t.id] ||= {}).status = "ontime"; n++; }
  }
  if (!n) return toast("Every teacher already has a status.", "warn");
  render();
  toast(`${n} marked on time. Click Save to keep it.`);
}

async function saveDll() {
  const s = state.mon.subject, w = state.mon.week;
  const pids = dllChanges();
  if (!pids.length) return toast("Nothing to save.", "warn");
  const b = writeBatch(db);
  let n = 0;
  for (const pid of pids) {
    const t = state.personnel[pid];
    if (!t) continue;
    const c = dllCurrent(pid);
    if (!c.status) return toast(`Pick a status for ${t.name} first.`, "warn");
    b.set(doc(db, "dll", `${w}_${pid}`), { week: w, pid, name: t.name, subject: s, status: c.status, remarks: c.remarks.trim().slice(0, 300), by: state.user.email, updatedAt: serverTimestamp(), ...demoMark() });
    n++;
  }
  try {
    await b.commit();
    state.dllDrafts = {};
    render();
    toast(`Saved ${n} ILAW record${n === 1 ? "" : "s"}`);
  } catch (e) {
    toast(errorText(e), "error");
  }
}

// ----- Personnel list -----
// Everyone who creates an account is on it, with the position they chose. Head / Master Teachers can correct an entry;
// Head / Master Teachers see the teachers in their subject areas.
const canEditPerson = () => state.perms.hr;

function monPersonnel() {
  const p = state.perms, f = state.mon;
  const all = Object.values(state.personnel).filter((x) => p.hr || (x.type === "teaching" && p.subjects.includes(x.subject)));
  const list = all
    .filter((x) => !f.ptype || x.type === f.ptype)
    .filter((x) => !f.q || `${x.name} ${x.position || ""} ${x.subject || ""} ${x.office || ""}`.toLowerCase().includes(f.q.toLowerCase()))
    .sort(byName);
  const n = (t) => all.filter((x) => x.type === t).length;
  return `
    <div class="flex flex-wrap items-center gap-2 mb-4">
      <input id="mon-q" data-act="mon-q" value="${esc(f.q)}" placeholder="Search name, position, subject or office" class="${inputCls} flex-1 min-w-[180px]">
      ${p.hr ? selectBox("mon-ptype", "mon-ptype", [["", "All personnel"], ["teaching", "Teaching"], ["nonteaching", "Non-teaching"]], f.ptype) : ""}
      ${p.hr ? `<button type="button" data-act="person-new" class="${btnDark}"><i data-lucide="user-plus" class="w-4 h-4"></i>Add personnel</button>` : ""}
      ${p.hr ? `<button type="button" data-act="people-import" class="${btnLight}"><i data-lucide="file-spreadsheet" class="w-4 h-4"></i>Import from Excel</button>` : ""}
      ${p.hr && importedIds().length ? `<button type="button" data-act="people-unimport" class="${btnLight} !text-red-700"><i data-lucide="trash-2" class="w-4 h-4"></i>Remove imported (${importedIds().length})</button>` : ""}
    </div>
    <p class="text-xs text-slate-500 mb-3"><i data-lucide="info" class="w-3.5 h-3.5 inline -mt-0.5"></i>
      People appear here when they <strong class="text-slate-700">create an account</strong> and choose their position${p.hr ? `, or when you <strong class="text-slate-700">import them from an Excel list</strong>` : ""}.${p.hr ? "" : ` Showing teachers in your subject areas: <strong class="text-slate-700">${esc(p.subjects.join(", "))}</strong>.`}</p>
    ${p.hr ? `<div class="grid grid-cols-2 gap-3 mb-5 max-w-md">
        ${statTile("Teaching", n("teaching"), "bg-blue-50 text-blue-900 border-blue-200")}
        ${statTile("Non-teaching", n("nonteaching"), "bg-emerald-50 text-emerald-900 border-emerald-300")}
      </div>` : ""}
    ${panel(panelHead("Personnel list", `<span class="text-[11px] text-slate-500">Used by Attendance and the ILAW lesson plan check</span>`) + (list.length
      ? table(["Name", "Type", "Position", "Subject area / Office", ""], list.map((x) => `<tr>
          <td class="px-4 py-3"><div class="font-semibold text-slate-900">${esc(x.name)}${String(x.id).startsWith("imp_") ? ` <span class="ml-1 text-[10px] font-semibold text-slate-400" title="Added from an Excel list; no account yet">imported</span>` : ""}</div>${x.email ? `<div class="text-xs text-slate-500">${esc(x.email)}</div>` : ""}</td>
          <td class="px-4 py-3 text-xs">${chip(PTYPE[x.type] || "—", x.type === "teaching" ? "bg-blue-50 text-blue-800 border-blue-200" : "bg-emerald-50 text-emerald-800 border-emerald-200")}</td>
          <td class="px-4 py-3 text-xs text-slate-700">${esc(x.position) || "—"}${x.advisory ? `<div class="text-[11px] text-depedGold-500 mt-0.5">Adviser · ${esc(x.advisory)}</div>` : ""}</td>
          <td class="px-4 py-3 text-xs text-slate-600">${esc(x.subject || x.office) || "—"}</td>
          <td class="px-4 py-3 text-right whitespace-nowrap">${canEditPerson() ? iconBtn("person-edit", x.id, "pencil", "Edit") + delBtn("personnel", x.id) : ""}</td>
        </tr>`))
      : empty(all.length ? "No one matches." : "No one yet. Personnel appear here once they create an account.")))}`;
}

// ----- Import personnel from an Excel list (people-import.js reads the file) -----
const importedIds = () => Object.keys(state.personnelRaw || {}).filter((id) => id.startsWith("imp_"));
function confirmUnimport() {
  const n = importedIds().length;
  if (!n) return toast("There are no imported entries.", "warn");
  openModal(`${modalHead("Remove imported personnel?", `${n} entr${n === 1 ? "y" : "ies"} added from Excel`)}
    <div class="px-6 pb-4 text-sm text-slate-600 space-y-2">
      <p>Everyone added with <strong>Import from Excel</strong> is removed from the Personnel list. People who created their own account stay.</p>
      <p class="text-xs text-slate-500">Attendance and ILAW records already saved keep the person's name.</p>
    </div>
    ${modalFoot("people-unimport-yes", `Remove ${n}`)}`);
}
async function removeImported(btn) {
  const ids = importedIds();
  btn.disabled = true;
  try {
    for (let i = 0; i < ids.length; i += 400) {
      const b = writeBatch(db);
      ids.slice(i, i + 400).forEach((id) => b.delete(doc(db, "personnel", id)));
      await b.commit();
    }
    closeModal();
    toast(`${ids.length} imported entr${ids.length === 1 ? "y" : "ies"} removed.`);
  } catch (e) { btn.disabled = false; toast(errorText(e), "error"); }
}
async function importPeopleFile(input) {
  const file = input.files && input.files[0];
  input.value = "";
  if (!file) return;
  toast("Reading the file…");
  let rows;
  try { rows = await readSheetFile(file); } catch (e) { return toast("That file could not be read. Save it as .xlsx or .csv and try again.", "error"); }
  const r = readPeople(rows, Object.values(state.personnel));
  if (r.error) return toast(r.error, "warn");
  if (!r.people.length) return toast(r.already.length ? `Everyone in that file is already on the list, with nothing to update (${r.already.length}).` : "No names were found in that file.", "warn");
  state.peopleImport = r.people;
  const typed = r.people.some((x) => x.type);
  const adds = r.people.length - r.updates;
  openModal(`${modalHead("Import personnel", `${esc(file.name)} · ${[adds ? `${adds} to add` : "", r.updates ? `${r.updates} to update` : ""].filter(Boolean).join(" · ")}`)}
    <div class="px-6 pb-4 space-y-3">
      <div class="flex flex-wrap items-center gap-3 text-sm">
        <span class="text-slate-600">${typed ? "Anyone with no TYPE in the file is added as" : "Add them as"}</span>
        ${selectBox("imp-type", "", [["teaching", "Teaching personnel"], ["nonteaching", "Non-teaching personnel"]], "teaching")}
        <button type="button" data-act="imp-all" class="text-xs font-semibold text-brand-700 hover:underline">Tick all / none</button>
      </div>
      <p class="text-[11px] text-slate-500">Only the name and email are saved (no phone numbers). ${r.merged ? `${r.merged} repeated answer${r.merged === 1 ? " was" : "s were"} combined. ` : ""}${r.already.length ? `Already on the list, skipped: ${esc(r.already.join(", "))}.` : ""}
        You can set each person's position and subject area afterwards with the pencil button.</p>
      <div class="max-h-[50vh] overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100">
        ${r.people.map((x, i) => `<label class="flex items-center gap-3 px-3 py-2 text-sm hover:bg-slate-50">
          <input type="checkbox" class="imp-pick rounded border-slate-300" data-i="${i}" checked>
          <span class="flex-1 min-w-0"><span class="block font-semibold text-slate-900">${esc(x.name)}${x.id ? ` <span class="ml-1 text-[10px] font-bold text-amber-700">update</span>` : ""}</span>
            ${x.position || x.dept || x.type ? `<span class="block text-[11px] text-slate-500">${esc([x.type ? PTYPE[x.type] : "", x.position, x.dept].filter(Boolean).join(" · "))}</span>` : ""}</span>
          <span class="text-xs text-slate-500 truncate max-w-[40%]">${esc(x.email) || "no email"}</span></label>`).join("")}
      </div>
    </div>
    ${modalFoot("imp-save", "Add to the list")}`);
}

async function saveImportedPeople(btn) {
  const list = state.peopleImport || [];
  const picked = [...document.querySelectorAll(".imp-pick")].filter((c) => c.checked).map((c) => list[Number(c.dataset.i)]).filter(Boolean);
  if (!picked.length) return toast("Tick at least one person.", "warn");
  const fallback = val("imp-type") === "nonteaching" ? "nonteaching" : "teaching";
  btn.disabled = true;
  try {
    for (let i = 0; i < picked.length; i += 400) {
      const b = writeBatch(db);
      picked.slice(i, i + 400).forEach((x) => {
        const id = `imp_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
        const type = x.type || fallback;
        const fields = {
          type, position: x.position || "",
          subject: type === "teaching" && SUBJECTS.includes(x.dept) ? x.dept : "",
          office: type === "nonteaching" ? x.dept : "",
          by: state.user.email, updatedAt: serverTimestamp(), ...demoMark()
        };
        // Already on the list: fill in / correct it (an account's own name and email are kept).
        if (x.id) b.update(doc(db, "personnel", x.id), x.account ? fields : { ...fields, name: x.name.slice(0, 120), email: x.email.slice(0, 200) });
        else b.set(doc(db, "personnel", id), { ...fields, name: x.name.slice(0, 120), email: x.email.slice(0, 200), createdAt: serverTimestamp() });
      });
      await b.commit();
    }
    state.peopleImport = null;
    closeModal();
    Object.assign(state.mon, { view: "personnel", q: "", ptype: "" });
    render();
    const upd = picked.filter((x) => x.id).length, add = picked.length - upd;
    toast([add ? `${add} added` : "", upd ? `${upd} updated` : ""].filter(Boolean).join(", ") + " on the Personnel list.");
  } catch (e) { btn.disabled = false; toast(errorText(e), "error"); }
}

function openPerson(id) {
  // No id: a new entry added by HR / admin (for someone with no account yet).
  const x = id ? state.personnel[id] : { name: "", email: "", position: "", type: "teaching" };
  if (!x) return;
  const all = [...POSITIONS.teaching, ...POSITIONS.nonteaching];
  const position = all.includes(x.position) ? x.position : "";
  const editMail = !id || String(id).startsWith("imp_");
  openModal(`${modalHead(id ? "Edit personnel" : "Add personnel", id ? esc(x.email || "") : "For someone who has no account yet")}
    <div class="p-6 space-y-3">
      ${field("person-name", "Full name", "text", `value="${esc(x.name)}" maxlength="120" placeholder="e.g. Juan A. Dela Cruz"`)}
      ${editMail ? field("person-email", 'Email <span class="font-normal text-slate-400">(optional, DepEd email preferred)</span>', "email", `value="${esc(x.email || "")}" maxlength="200"`) : ""}
      ${positionFields("person", position, position ? x.subject || x.office || "" : "")}
      ${x.position && !position ? `<p class="text-[11px] text-amber-700">Was: ${esc(x.position)}. Choose the matching position from the list.</p>` : ""}
      <div>${lbl("person-advisory", 'Advisory class <span class="font-normal text-slate-400">(class advisers only)</span>')}
        <input id="person-advisory" list="advisory-rooms" maxlength="80" value="${esc(x.advisory || "")}" placeholder="e.g. Grade 7 – Rosal" class="w-full ${inputCls}">
        <datalist id="advisory-rooms">${aorRooms().map((r) => `<option value="${esc(r)}"></option>`).join("")}</datalist>
        <p class="text-[11px] text-slate-500 mt-1">Use the same name the School Clinic uses for the classroom. It links the adviser to the Cleanest Classroom (AOR) results.</p></div>
    </div>
    ${modalFoot("person-save", id ? "Save changes" : "Add to the list", id || "")}`);
}

async function savePerson(id) {
  const name = val("person-name").replace(/\s+/g, " ");
  const position = val("person-position"), dept = val("person-dept");
  if (!name) return toast("Enter the name.", "warn");
  const err = positionError(position, dept);
  if (err) return toast(err, "warn");
  const type = positionType(position);
  const box = $("#person-email");
  const email = box ? box.value.replace(/\s/g, "").toLowerCase() : null;
  if (email && !/^[^@]+@[^@]+\.[a-z]{2,}$/.test(email)) return toast("Check the email, or leave it blank.", "warn");
  if (!id) {
    const k = nameKey(name);
    const same = Object.values(state.personnelRaw || state.personnel).find((x) => nameKey(x.name) === k || (email && String(x.email || "").toLowerCase() === email));
    if (same && !confirm(`${same.name} is already on the list. Add ${name} anyway?`)) return;
  }
  const data = {
    name: name.slice(0, 120), type, position,
    subject: type === "teaching" && SUBJECTS.includes(dept) ? dept : "",
    office: type === "nonteaching" ? dept : "",
    advisory: type === "teaching" ? val("person-advisory").replace(/\s+/g, " ").slice(0, 80) : "",
    ...(email !== null ? { email: email.slice(0, 200) } : {}),
    by: state.user.email, updatedAt: serverTimestamp(), ...demoMark()
  };
  try {
    // Added by HR / admin: same "imp_" kind of entry as an Excel import (replaced by the person's own account later).
    if (!id) await setDoc(doc(db, "personnel", `imp_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`), { ...data, createdAt: serverTimestamp() });
    else await updateDoc(doc(db, "personnel", id), data);
    closeModal();
    toast(id ? "Saved" : `${name} added to the Personnel list.`);
  } catch (e) {
    toast(errorText(e), "error");
  }
}

// ----- Teacher tools: Lesson planning (ILAW) -----
// Teachers write their weekly ILAW (one plan per lesson; several a week is fine), start from a generated draft,
// add sessions or rows, print, and submit. Submitted before the deadline = On time, after = Late; the
// Head / Master Teacher of that learning area sees it in Monitoring → ILAW.
const ILAW_DEADLINE = "Monday 7:30 AM";
const ilawDeadline = (week) => new Date(`${week}T07:30:00+08:00`);
const tsDate = (t) => (t && t.toDate ? t.toDate() : t && t.seconds ? new Date(t.seconds * 1000) : null);
const ilawTiming = (p) => { const d = tsDate(p.submittedAt); return d ? (d <= ilawDeadline(p.week) ? "ontime" : "late") : ""; };
const fmtWhen = (d) => (d ? d.toLocaleString("en-PH", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Manila" }) : "");
function planPill(p) {
  const t = ilawTiming(p);
  const [label, cls] = p.status === "returned" ? ["Returned for revision", "bg-red-50 text-red-800 border-red-200"]
    : p.status === "submitted" ? [`Submitted · ${t === "late" ? "Late" : "On time"}`, t === "late" ? "bg-amber-50 text-amber-800 border-amber-300" : "bg-emerald-50 text-emerald-800 border-emerald-300"]
    : ["Draft", "bg-slate-100 text-slate-700 border-slate-300"];
  return chip(label, cls) + (p.checkedBy ? " " + chip("Checked", "bg-blue-50 text-blue-800 border-blue-200") : "");
}
function watchMyPlans() {
  if (state.watches.myPlans) return;
  state.watches.myPlans = onSnapshot(query(collection(db, "ilaw"), where("uid", "==", state.user.uid)), (snap) => {
    state.myPlans = {};
    snap.forEach((d) => { state.myPlans[d.id] = { id: d.id, ...d.data() }; });
    if (!state.planId) render(); // don't redraw the editor while typing
  }, (e) => toast(errorText(e), "error"));
}

function renderPlans() {
  watchMyPlans();
  aiLoad();
  if (state.planId) return renderPlanEditor();
  const list = Object.values(state.myPlans).sort((a, b) => b.week.localeCompare(a.week) || String(a.title).localeCompare(String(b.title)));
  main.innerHTML = `<div class="flex flex-wrap items-start justify-between gap-4 mb-5">
      <div class="min-w-0"><h2 class="text-[1.6rem] font-bold tracking-tight leading-tight text-brand-950">Lesson planning</h2>
        <p class="mt-1 text-[0.92rem] text-brand-600">Write your weekly ILAW lesson plans, generate a first draft, print them and submit them to your Head / Master Teacher. Deadline: ${ILAW_DEADLINE} of the week.</p></div>
      <button data-act="plan-new" class="${btnDark}"><i data-lucide="plus" class="w-4 h-4"></i>New ILAW</button>
    </div>
    ${aiReady() ? `<div class="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-blue-200 bg-blue-50/60 px-4 py-3">
      <div class="flex items-center gap-2.5 text-sm text-blue-950"><i data-lucide="sparkles" class="w-4 h-4 text-depedGold-500"></i>
        <span><strong>ILAW Assist${aiDemo() ? " (demo)" : ""}</strong> · ${state.ai && state.ai.me ? `${state.ai.me.credits} credit${state.ai.me.credits === 1 ? "" : "s"} left` : "loading credits…"} · AI writes a full ILAW for 1 credit.</span></div>
      <div class="flex gap-2"><button data-act="ai-write" class="${btnDark}"><i data-lucide="sparkles" class="w-4 h-4"></i>Write with AI</button>
        <button data-act="tab" data-tab="ai" class="${btnLight}">Credits &amp; top up</button></div>
    </div>` : ""}
    ${panel(panelHead("My ILAW lesson plans", `<span class="text-sm text-brand-500">${list.length} plan${list.length === 1 ? "" : "s"}</span>`) + (list.length
      ? table(["Week", "Lesson", "Sessions", "Status", ""], list.map((p) => `<tr data-act="plan-open" data-id="${esc(p.id)}" class="cursor-pointer hover:bg-blue-50/50">
          <td class="px-4 py-3 text-xs font-semibold text-slate-700 whitespace-nowrap">${fmtWeek(p.week)}</td>
          <td class="px-4 py-3"><div class="font-semibold text-slate-900">${esc(p.title) || "Untitled lesson"}</div><div class="text-xs text-slate-500">${esc(p.subject)}${p.gradeSection ? ` · ${esc(p.gradeSection)}` : ""}</div></td>
          <td class="px-4 py-3 tabular text-xs text-slate-600">${(p.sessions || []).length}</td>
          <td class="px-4 py-3">${planPill(p)}</td>
          <td class="px-4 py-3 text-right whitespace-nowrap">${iconBtn("plan-print", p.id, "printer", "Print")}${p.status !== "submitted" ? iconBtn("plan-del", p.id, "trash-2", "Delete") : ""}</td>
        </tr>`))
      : empty("No lesson plans yet. Click New ILAW to generate your first draft.")))}`;
}

function openPlanGen(existing) {
  const p = existing ? state.planEdit : {};
  const me = state.me || {};
  const subs = SUBJECTS.map((x) => [x, x]);
  openModal(`${modalHead(existing ? "Generate a new draft" : "New ILAW lesson plan", "Fill in a few details; the portal drafts every part of the ILAW. You edit it after.")}
    <div class="p-6 space-y-3">
      ${existing ? `<p class="text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">This replaces what is written in the plan's parts and sessions.</p>` : ""}
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>${lbl("gen-week", "Week (any day)")}<input id="gen-week" type="date" value="${existing ? p.week : mondayOf(todayIso())}" class="w-full ${inputCls}"></div>
        <div>${lbl("gen-subject", "Learning area")}${selectBox("gen-subject", "", subs, existing ? p.subject : me.subject || SUBJECTS[0], "w-full")}</div>
      </div>
      ${field("gen-title", "Lesson title", "text", `value="${esc(p.title || "")}" maxlength="200" placeholder="e.g. Photosynthesis"`)}
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        ${field("gen-grade", "Grade level and section", "text", `value="${esc(p.gradeSection || me.advisory || "")}" maxlength="120" placeholder="e.g. Grade 7 – Rosal"`)}
        ${field("gen-n", "No. of sessions", "number", `min="1" max="10" value="${existing ? (p.sessions || []).length : 3}"`)}
      </div>
      <div>${lbl("gen-comp", "Learning competency and standards")}<textarea id="gen-comp" rows="3" maxlength="2000" class="w-full ${inputCls}" placeholder="Paste the competency (and code) from the curriculum guide / MELC">${esc(existing ? ((p.cells || {}).competency || [])[0] || "" : "")}</textarea></div>
      <div>${lbl("gen-focus", 'Focus of each session <span class="font-normal text-slate-400">(optional, one line per session)</span>')}<textarea id="gen-focus" rows="3" maxlength="1500" class="w-full ${inputCls}" placeholder="Session 1: parts of a leaf&#10;Session 2: the process&#10;Session 3: importance to life"></textarea></div>
      <div>${lbl("gen-context", 'Learner context <span class="font-normal text-slate-400">(optional)</span>')}<textarea id="gen-context" rows="2" maxlength="1500" class="w-full ${inputCls}" placeholder="Your observations of the class"></textarea></div>
    </div>
    <div class="bg-slate-50 px-6 py-3.5 border-t border-slate-200 flex flex-wrap justify-end gap-2">
      <button data-close class="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900">Cancel</button>
      ${existing ? "" : `<button data-act="plan-blank" class="${btnLight}">Start blank</button>`}
      <button data-act="plan-gen" data-id="${existing ? "1" : ""}" class="${btnLight}" title="Built-in template text (no AI, free)"><i data-lucide="wand-sparkles" class="w-4 h-4"></i>Free template draft</button>
      <button data-act="plan-ai" data-id="${existing ? "1" : ""}" ${aiReady() ? "" : "disabled"} class="${btnDark} ${aiReady() ? "" : "opacity-50 cursor-not-allowed"}"><i data-lucide="sparkles" class="w-4 h-4"></i>Write with AI · 1 credit</button>
    </div>
    <div class="px-6 pb-3 text-[11px] text-slate-500 text-right">${aiReady() ? `ILAW Assist${aiDemo() ? " (demo)" : ""} · ${state.ai && state.ai.me ? `${state.ai.me.credits} credit${state.ai.me.credits === 1 ? "" : "s"} left` : "credits load in the ILAW Assist tab"} · up to 6 sessions` : "AI writing opens soon."}</div>`);
}

function genInput() {
  return {
    week: isDay(val("gen-week")) ? mondayOf(val("gen-week")) : mondayOf(todayIso()),
    subject: SUBJECTS.includes(val("gen-subject")) ? val("gen-subject") : SUBJECTS[0],
    title: val("gen-title").slice(0, 200), gradeSection: val("gen-grade").slice(0, 120), competency: val("gen-comp"),
    sessions: val("gen-n"), focus: val("gen-focus").split("\n").map((x) => x.replace(/^\s*session\s*\d+\s*[:.-]\s*/i, "")), context: val("gen-context")
  };
}
async function createPlan(generate) {
  const inp = genInput();
  if (generate && !inp.title) return toast("Enter the lesson title.", "warn");
  const draft = generate ? generatePlan({ ...inp, area: inp.subject, teacher: myName() }) : { ...blankPlan(), title: inp.title, area: inp.subject, teachers: myName(), gradeSection: inp.gradeSection };
  const ref = doc(collection(db, "ilaw"));
  const plan = { ...draft, uid: state.user.uid, name: myName(), week: inp.week, subject: inp.subject, status: "draft", createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...demoMark() };
  try {
    await setDoc(ref, plan);
    state.planId = ref.id;
    state.planEdit = { ...plan, id: ref.id };
    closeModal();
    toast(generate ? "Draft generated. Review and edit each part." : "Blank ILAW created.");
    render();
  } catch (e) {
    toast(errorText(e), "error");
  }
}
function regeneratePlan() {
  const inp = genInput();
  if (!inp.title) return toast("Enter the lesson title.", "warn");
  const g = generatePlan({ ...inp, area: inp.subject, teacher: state.planEdit.teachers || myName() });
  Object.assign(state.planEdit, { title: g.title, area: g.area, gradeSection: g.gradeSection, sessions: g.sessions, cells: g.cells, week: inp.week, subject: inp.subject,
    references: state.planEdit.references || g.references, aiUse: state.planEdit.aiUse || g.aiUse });
  closeModal();
  savePlan();
  render();
  toast("New draft generated.");
}

function renderPlanEditor() {
  if (!state.planEdit || state.planEdit.id !== state.planId) {
    const src = state.myPlans[state.planId];
    if (!src) { main.innerHTML = `<div class="py-24 text-center text-slate-400 text-sm">Loading…</div>`; return; }
    state.planEdit = JSON.parse(JSON.stringify(src));
  }
  const p = state.planEdit;
  const locked = p.status === "submitted";
  const dis = locked ? "disabled" : "";
  const n = (p.sessions || []).length;
  const ta = (id, act, attrs, value, rows = 3) => `<textarea id="${id}" data-act="${act}" ${attrs} rows="${rows}" ${dis} class="w-full text-sm px-2.5 py-2 rounded-md border border-slate-300 focus:ring-1 focus:ring-blue-500 disabled:bg-slate-50 resize-y">${esc(value || "")}</textarea>`;
  const late = !locked && new Date() > ilawDeadline(p.week);
  main.innerHTML = `
    <button data-act="plan-back" class="mb-3 inline-flex items-center gap-1 text-xs font-semibold text-brand-600 hover:text-brand-900"><i data-lucide="arrow-left" class="w-3.5 h-3.5"></i>All lesson plans</button>
    <div class="flex flex-wrap items-start justify-between gap-3 mb-4">
      <div class="min-w-0"><h2 class="text-[1.4rem] font-bold tracking-tight text-brand-950">${esc(p.title) || "Untitled lesson"}</h2>
        <div class="mt-1 flex flex-wrap items-center gap-2 text-sm text-slate-600">${planPill(p)}<span>Week of ${fmtWeek(p.week)} · deadline ${fmtWhen(ilawDeadline(p.week))}</span>
          <span id="plan-saved" class="text-xs text-slate-400"></span></div></div>
      <div class="flex flex-wrap gap-2">
        ${locked ? "" : `<button data-act="plan-gen-open" class="${btnLight}"><i data-lucide="wand-sparkles" class="w-4 h-4"></i>Generate draft</button>`}
        <button data-act="plan-print" data-id="${esc(p.id)}" class="${btnLight}"><i data-lucide="printer" class="w-4 h-4"></i>Print</button>
        ${locked ? "" : `<button data-act="plan-submit" class="${btnDark}"><i data-lucide="send" class="w-4 h-4"></i>${p.status === "returned" ? "Resubmit" : "Submit"}</button>`}
      </div>
    </div>
    ${p.status === "returned" ? `<div class="mb-4 rounded-[10px] border border-red-200 bg-red-50 p-4 text-sm text-red-900"><strong>Returned for revision.</strong> ${esc(p.returnNote || "")}</div>` : ""}
    ${locked ? `<div class="mb-4 rounded-[10px] border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">Submitted ${fmtWhen(tsDate(p.submittedAt))} (${ilawTiming(p) === "late" ? "late" : "on time"}). It can be edited again if your Head / Master Teacher returns it.${p.checkedBy ? ` Checked by <strong>${esc(p.checkedBy)}</strong>.` : ""}</div>`
      : late ? `<div class="mb-4 rounded-[10px] border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">The deadline for this week has passed; submitting now counts as Late.</div>` : ""}
    ${panel(panelHead("Lesson details") + `<div class="px-5 pb-5 grid grid-cols-1 lg:grid-cols-2 gap-3">
      <div>${lbl("plan-week", "Week (any day)")}<input id="plan-week" type="date" data-act="plan-week" value="${p.week}" ${dis} class="w-full ${inputCls}"></div>
      <div>${lbl("plan-subject", "Learning area (sent to its Head / Master Teacher)")}<select id="plan-subject" data-act="plan-subject" ${dis} class="w-full ${inputCls}">${SUBJECTS.map((x) => `<option ${p.subject === x ? "selected" : ""}>${esc(x)}</option>`).join("")}</select></div>
      ${ILAW_HEAD.map(([k, label, help]) => `<div class="${k === "references" || k === "aiUse" ? "lg:col-span-2" : ""}">${lbl(`pf-${k}`, label)}${help ? `<p class="text-[11px] text-slate-500 -mt-0.5 mb-1">${help}</p>` : ""}${ta(`pf-${k}`, "plan-field", `data-k="${k}"`, p[k], k === "references" || k === "aiUse" ? 3 : 1)}</div>`).join("")}
      <div class="text-sm text-slate-600">No. of sessions: <strong>${n}</strong></div>
    </div>`)}
    <div class="my-4 flex flex-wrap items-center gap-2">
      <span class="text-sm font-semibold text-slate-700">Sessions</span>
      ${(p.sessions || []).map((x, i) => `<span class="inline-flex items-center gap-1 rounded-lg border border-black/10 bg-brand-50 pl-2 pr-1 py-1">
        <input id="ps-${i}" data-act="plan-slabel" data-i="${i}" value="${esc(x)}" maxlength="60" ${dis} class="w-36 text-sm bg-transparent border-0 p-0 focus:ring-0">
        ${!locked && n > 1 ? `<button data-act="plan-sdel" data-i="${i}" title="Remove this session" class="p-1 rounded text-slate-400 hover:text-red-600"><i data-lucide="x" class="w-3.5 h-3.5"></i></button>` : ""}</span>`).join("")}
      ${locked || n >= 10 ? "" : `<button data-act="plan-sadd" class="${btnLight}"><i data-lucide="plus" class="w-4 h-4"></i>Add session</button>`}
    </div>
    <div class="space-y-4">${planRows(p).map((part) => panel(`
      <div class="px-5 py-3 bg-brand-100 border-b border-black/10"><div class="font-bold text-brand-950">${part.title}</div><div class="text-xs text-slate-600 whitespace-pre-line mt-0.5">${esc(part.intro)}</div></div>
      <div class="divide-y divide-black/10">${part.rows.map((r) => `<div class="p-4">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0"><div class="text-sm font-semibold text-slate-900">${esc(r.label)}</div>
            ${r.help ? `<details class="text-[11px] text-slate-500"><summary class="cursor-pointer select-none">Guide</summary><div class="whitespace-pre-line mt-1">${esc(r.help)}</div></details>` : ""}</div>
          ${r.custom && !locked ? `<button data-act="plan-rowdel" data-id="${esc(r.key)}" title="Remove this row" class="p-1.5 rounded-md text-red-500 hover:bg-red-50"><i data-lucide="trash-2" class="w-4 h-4"></i></button>` : ""}
        </div>
        <div class="mt-2 overflow-x-auto"><div class="grid gap-2" style="grid-template-columns:repeat(${n},minmax(240px,1fr))">
          ${(p.sessions || []).map((x, i) => `<div><div class="text-[11px] font-semibold text-slate-500 mb-0.5">${esc(x)}</div>${ta(`pc-${r.key}-${i}`, "plan-cell", `data-k="${esc(r.key)}" data-i="${i}"`, ((p.cells || {})[r.key] || [])[i], r.key === "flow" ? 7 : 4)}</div>`).join("")}
        </div></div>
      </div>`).join("")}
      ${locked ? "" : `<div class="px-4 pb-4"><button data-act="plan-rowadd" data-part="${part.key}" class="text-xs font-semibold text-depedGold-500 hover:underline">+ Add row to ${part.title.replace(".", "")}</button></div>`}</div>`)).join("")}
    </div>`;
}

// Saving: typed text is kept in state.planEdit and saved a second after the last keystroke.
let planTimer;
function savePlanSoon() {
  const el = document.getElementById("plan-saved");
  if (el) el.textContent = "Saving…";
  clearTimeout(planTimer);
  planTimer = setTimeout(savePlan, 1000);
}
function planFields(p) {
  const cells = {};
  for (const [k, arr] of Object.entries(p.cells || {})) cells[k] = (p.sessions || []).map((_, i) => String((arr || [])[i] || "").slice(0, 5000));
  return { title: p.title || "", area: p.area || "", teachers: p.teachers || "", gradeSection: p.gradeSection || "", references: p.references || "", aiUse: p.aiUse || "",
    sessions: (p.sessions || []).map((x) => String(x).slice(0, 60)), cells, custom: p.custom || [], week: p.week, subject: p.subject };
}
async function savePlan(extra = {}) {
  clearTimeout(planTimer);
  const p = state.planEdit;
  if (!p) return;
  try {
    await updateDoc(doc(db, "ilaw", p.id), { ...planFields(p), ...extra, updatedAt: serverTimestamp(), ...demoMark() });
    const el = document.getElementById("plan-saved");
    if (el) el.textContent = "All changes saved";
  } catch (e) {
    toast(errorText(e), "error");
  }
}
function confirmPlanSubmit() {
  const p = state.planEdit;
  if (!p.title.trim()) return toast("Enter the lesson title first.", "warn");
  const late = new Date() > ilawDeadline(p.week);
  openModal(`<div class="p-6 space-y-3">
    <h3 class="text-lg font-bold text-slate-900">${p.status === "returned" ? "Resubmit" : "Submit"} this ILAW?</h3>
    <p class="text-sm text-slate-600"><strong>${esc(p.title)}</strong> goes to the ${esc(p.subject)} Head / Master Teacher for the week of ${fmtWeek(p.week)}.</p>
    <p class="text-sm font-semibold ${late ? "text-amber-700" : "text-emerald-700"}">${late ? "The deadline has passed, so it counts as Late." : `Before the deadline (${fmtWhen(ilawDeadline(p.week))}): On time.`}</p>
    <p class="text-xs text-slate-500">You can't edit it after submitting unless it is returned to you.</p>
  </div>
  <div class="bg-slate-50 px-6 py-3.5 border-t border-slate-200 flex justify-end gap-2">
    <button data-close class="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900">Cancel</button>
    <button data-act="plan-submit-yes" class="${btnDark}">Submit</button>
  </div>`);
}
async function submitPlan() {
  await savePlan({ status: "submitted", submittedAt: serverTimestamp() });
  state.planEdit.status = "submitted";
  state.planEdit.submittedAt = { seconds: Date.now() / 1000 };
  closeModal();
  toast("ILAW submitted.");
  render();
}
function printPlan(id) {
  const p = id && state.myPlans[id] && (!state.planEdit || state.planEdit.id !== id) ? state.myPlans[id]
    : id && anyWeekPlan(id) ? anyWeekPlan(id) : state.planEdit;
  if (!p) return;
  const w = window.open("", "_blank");
  if (!w) return toast("Allow pop-ups for this site to open the plan.", "warn");
  w.document.write(ilawPrint(p, { esc, baseUrl: new URL(".", location.href).href, checkedBy: p.checkedBy }));
  w.document.close();
}

// Head / Master Teacher: open a submitted plan, mark it checked or return it.
function openIlawView(id) {
  const p = anyWeekPlan(id);
  if (!p) return;
  openModal(`${modalHead(esc(p.title || "ILAW"), `${esc(p.name)} · ${esc(p.subject)}${p.gradeSection ? ` · ${esc(p.gradeSection)}` : ""}`)}
    <div class="p-6 space-y-3">
      <div class="text-sm">${planPill(p)} <span class="text-slate-600 ml-1">Submitted ${fmtWhen(tsDate(p.submittedAt))} · deadline ${fmtWhen(ilawDeadline(p.week))}</span></div>
      <button data-act="plan-print" data-id="${esc(id)}" class="${btnLight}"><i data-lucide="file-text" class="w-4 h-4"></i>Open the ILAW (printable)</button>
      <div>${lbl("ilaw-note", 'Note to the teacher <span class="font-normal text-slate-400">(needed to return it)</span>')}
        <textarea id="ilaw-note" rows="3" maxlength="500" class="w-full ${inputCls}">${esc(p.returnNote || "")}</textarea></div>
    </div>
    <div class="bg-slate-50 px-6 py-3.5 border-t border-slate-200 flex flex-wrap justify-end gap-2">
      <button data-close class="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900">Close</button>
      <button data-act="ilaw-return" data-id="${esc(id)}" class="${btnLight} !text-red-700">Return for revision</button>
      <button data-act="ilaw-check" data-id="${esc(id)}" class="${btnDark}"><i data-lucide="check" class="w-4 h-4"></i>Mark as checked</button>
    </div>`);
}
async function ilawDecision(id, ret) {
  const note = val("ilaw-note").slice(0, 500);
  if (ret && !note) return toast("Write a note so the teacher knows what to revise.", "warn");
  try {
    await updateDoc(doc(db, "ilaw", id), ret
      ? { status: "returned", returnNote: note, updatedAt: serverTimestamp() }
      : { checkedBy: myName(), checkedAt: serverTimestamp(), returnNote: note, updatedAt: serverTimestamp() });
    closeModal();
    toast(ret ? "Returned to the teacher" : "Marked as checked");
  } catch (e) {
    toast(errorText(e), "error");
  }
}

// ----- ILAW Assist: AI-written ILAW plans, paid with credits (PayMongo top-ups) -----
// The ILAW Assist service (Cloudflare) writes plans with AI and keeps credit balances; the portal sends the
// user's Firebase ID token. Demo accounts get a demo in the browser: sample text, pretend top-ups.
const AI_PACKS_DEMO = [{ id: "starter", credits: 5, price: 25 }, { id: "teacher", credits: 15, price: 60 }, { id: "pro", credits: 35, price: 120 }];
const aiDemo = () => isDemoUser();
const aiReady = () => aiDemo() || !!aiApiUrl;
function aiDemoDb() {
  const key = `ilaw-ai-demo-${state.user.uid}`;
  let d = null;
  try { d = JSON.parse(localStorage.getItem(key)); } catch { d = null; }
  if (!d) d = { credits: 3, ledger: [{ delta: 3, kind: "signup", amount: 0, note: "Free credits", created_at: Date.now() }] };
  return { d, save: () => { try { localStorage.setItem(key, JSON.stringify(d)); } catch { /* private mode */ } } };
}
async function aiCall(path, body) {
  if (aiDemo()) {
    const { d, save } = aiDemoDb();
    const err = (m) => { throw new Error(m); };
    if (path === "/config") return { app: "ILAW Assist", business: "ILAW Assist (demo)", support: "", packs: AI_PACKS_DEMO, freeCredits: 3, topups: true };
    if (path === "/me") return { user: { name: myName(), email: state.user.email, credits: d.credits, owner: state.role === "admin" } };
    if (path === "/ledger") return { ledger: d.ledger.slice().reverse(), credits: d.credits };
    if (path === "/generate") {
      if (d.credits < 1) err("You have no AI credits left. Top up to keep generating.");
      await new Promise((r) => setTimeout(r, 1200));
      d.credits--; d.ledger.push({ delta: -1, kind: "ai", amount: 0, note: `AI plan: ${body.title}`, created_at: Date.now() }); save();
      const g = generatePlan({ ...body, teacher: myName() });
      return { cells: g.cells, sessions: g.sessions, references: g.references, credits: d.credits, aiUse: "DEMO: this sample text was not written by AI. With ILAW Assist live, the AI writes the plan from your lesson details." };
    }
    if (path === "/checkout") {
      const p = AI_PACKS_DEMO.find((x) => x.id === body.pack);
      d.credits += p.credits; d.ledger.push({ delta: p.credits, kind: "purchase", amount: p.price * 100, note: `${p.id} pack (demo, no real payment)`, created_at: Date.now() }); save();
      return { demo: true, added: p.credits, credits: d.credits };
    }
    if (path === "/checkout/refresh") return { added: 0, credits: d.credits };
    if (path === "/owner/summary") return { users: 41, model: "demo figures", sales: { n: 18, amount: 132500, credits: 395 }, sales30: { n: 11, amount: 78000 }, gens: { n: 263, cost: 1.12 }, gens30: { n: 150, cost: 0.64 },
      recent: [{ email: "teacher1@deped.gov.ph", credits: 15, amount: 6000, paid_at: Date.now() - 3600000 }, { email: "teacher2@deped.gov.ph", credits: 35, amount: 12000, paid_at: Date.now() - 86400000 }] };
    if (path === "/owner/users") return { users: [] };
    err("Not available in the demo.");
  }
  if (!aiApiUrl) throw new Error("ILAW Assist opens soon.");
  const token = await auth.currentUser.getIdToken();
  const r = await fetch(`${aiApiUrl}/api${path}`, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `ILAW Assist error ${r.status}`);
  return j;
}
async function aiLoad(force) {
  if (!aiReady() || (state.ai && state.ai.loaded && !force) || (state.ai && state.ai.loading)) return;
  state.ai = { ...(state.ai || {}), loading: true };
  try {
    const [cfg, me, led] = await Promise.all([aiCall("/config"), aiCall("/me"), aiCall("/ledger")]);
    let owner = null;
    if (me.user.owner) { try { owner = { summary: await aiCall("/owner/summary"), users: (await aiCall("/owner/users")).users }; } catch { owner = null; } }
    state.ai = { loaded: true, cfg, me: me.user, ledger: led.ledger, owner };
  } catch (e) {
    state.ai = { loaded: true, error: e.message };
  }
  render();
}

function renderAi() {
  const peso = (cv) => `₱${(Number(cv || 0) / 100).toLocaleString("en-PH", { maximumFractionDigits: 2 })}`;
  const whenAt = (ms) => new Date(ms).toLocaleString("en-PH", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Manila" });
  const head = pageHead("ILAW Assist", "sparkles", "AI-written ILAW lesson plans. 1 credit writes or rewrites one plan; a failed attempt returns the credit.");
  if (!aiReady()) { main.innerHTML = head + panel(empty("ILAW Assist opens soon. You can already use Lesson planning with the free template draft.")); return; }
  if (!state.ai || !state.ai.loaded) { aiLoad(); main.innerHTML = head + panel(empty("Loading your credits…")); return; }
  const a = state.ai;
  if (a.error) { main.innerHTML = head + panel(empty(esc(a.error))); return; }
  const cfg = a.cfg, o = a.owner;
  const label = { signup: "Free credits", purchase: "Top-up", ai: "AI writing", refund: "Returned", owner: "Adjustment" };
  main.innerHTML = `${head}
    ${aiDemo() ? `<div class="mb-4 rounded-[10px] bg-brand-900 text-[#c9ced6] px-4 py-2.5 text-sm"><strong class="text-white">Demo:</strong> sample text instead of real AI, and top-ups add credits without payment.</div>` : ""}
    <div class="grid grid-cols-1 lg:grid-cols-4 gap-3">
      <div class="bg-brand-50 rounded-[10px] border border-black/10 shadow-sm p-5"><div class="text-sm text-brand-600">Your balance</div><div class="text-4xl font-bold tabular mt-1">${a.me.credits}</div><div class="text-sm text-slate-500">AI credits</div>
        <button data-act="ai-write" class="${btnDark} mt-3 w-full"><i data-lucide="sparkles" class="w-4 h-4"></i>Write a plan with AI</button></div>
      ${cfg.packs.map((p) => `<div class="bg-brand-50 rounded-[10px] border border-black/10 shadow-sm p-5 flex flex-col">
        <div class="text-3xl font-bold">${p.credits}</div><div class="text-sm text-slate-500">credits</div>
        <div class="mt-2 text-xl font-bold text-depedGold-500">₱${p.price}</div><div class="text-xs text-slate-500">₱${(p.price / p.credits).toFixed(2)} per plan</div>
        <button data-act="ai-buy" data-pack="${p.id}" ${cfg.topups ? "" : "disabled"} class="mt-3 ${btnLight} ${cfg.topups ? "" : "opacity-50"}">Buy</button></div>`).join("")}
    </div>
    <p class="mt-2 text-xs text-slate-500">${cfg.topups ? `Pay with GCash, Maya or card through PayMongo. Receipts are issued by ${esc(cfg.business)}.` : "Top-ups open soon."} AI writing by Claude (Anthropic); you review and are responsible for your final plans.</p>
    <div class="mt-5">${panel(panelHead("History") + (a.ledger.length ? table(["When", "What", "Amount", "Credits"], a.ledger.slice(0, 50).map((l) => `<tr>
        <td class="px-4 py-2.5 text-xs text-slate-500 whitespace-nowrap">${whenAt(l.created_at)}</td><td class="px-4 py-2.5">${label[l.kind] || esc(l.kind)}<div class="text-xs text-slate-500">${esc(l.note)}</div></td>
        <td class="px-4 py-2.5 text-xs">${l.amount ? peso(l.amount) : ""}</td><td class="px-4 py-2.5 font-bold tabular ${l.delta > 0 ? "text-[#006300]" : ""}">${l.delta > 0 ? "+" : ""}${l.delta}</td></tr>`)) : empty("No activity yet.")))}</div>
    ${o ? `<h3 class="mt-8 text-lg font-bold">Owner dashboard</h3>
      <div class="mt-3 grid grid-cols-2 lg:grid-cols-4 gap-3">
        ${statTile("Sales (all time)", peso(o.summary.sales.amount), "bg-emerald-50")}${statTile("Sales (30 days)", peso(o.summary.sales30.amount), "bg-emerald-50")}
        ${statTile("AI cost (30 days)", `₱${(o.summary.gens30.cost * 58).toFixed(2)}`, "bg-red-50")}${statTile("Users", o.summary.users, "bg-blue-50")}
      </div>
      <p class="text-xs text-slate-500 mt-2">${o.summary.sales.n} payments · ${o.summary.sales.credits} credits sold · ${o.summary.gens.n} AI plans · model ${esc(o.summary.model)}. AI cost at about ₱58/US$; PayMongo fees not included.</p>
      <div class="mt-3">${panel(panelHead("Recent sales") + (o.summary.recent.length ? table(["When", "Buyer", "Credits", "Amount"], o.summary.recent.map((r) => `<tr><td class="px-4 py-2 text-xs text-slate-500">${whenAt(r.paid_at)}</td><td class="px-4 py-2">${esc(r.email)}</td><td class="px-4 py-2">${r.credits}</td><td class="px-4 py-2 font-semibold">${peso(r.amount)}</td></tr>`)) : empty("No sales yet.")))}</div>` : ""}`;
}
async function aiBuy(pack) {
  try {
    const r = await aiCall("/checkout", { pack });
    if (r.demo) { state.ai.me.credits = r.credits; await aiLoad(true); toast(`Demo: +${r.added} credits added without payment.`); return; }
    location.href = r.url;
  } catch (e) { toast(e.message, "error"); }
}
// Back from PayMongo: confirm the payment (a few tries while it settles).
async function aiConfirmTopup() {
  toast("Confirming your payment…");
  for (let i = 0; i < 8; i++) {
    try { const r = await aiCall("/checkout/refresh", {}); if (r.added) { await aiLoad(true); toast(`Payment received: +${r.added} credits.`); return; } } catch { /* retry */ }
    await new Promise((res) => setTimeout(res, 3000));
  }
  toast("Payment not confirmed yet. If you paid, your credits will appear shortly.", "warn");
}
async function writePlanWithAi(existing) {
  const inp = genInput();
  if (!inp.title) return toast("Enter the lesson title.", "warn");
  const btn = document.querySelector('[data-act="plan-ai"]');
  if (btn) { btn.disabled = true; btn.innerHTML = '<i data-lucide="loader" class="w-4 h-4 animate-spin"></i>Writing… this can take a minute'; icons(); }
  try {
    const r = await aiCall("/generate", { title: inp.title, area: inp.subject, gradeSection: inp.gradeSection, competency: inp.competency,
      sessions: Math.min(6, Math.max(1, Number(inp.sessions) || 1)), focus: inp.focus, context: inp.context, school: "San Vicente National High School" });
    if (state.ai && state.ai.me) state.ai.me.credits = r.credits;
    const filled = { sessions: r.sessions, cells: r.cells, references: r.references, aiUse: r.aiUse };
    if (existing) {
      Object.assign(state.planEdit, filled, { title: inp.title, area: inp.subject, gradeSection: inp.gradeSection, week: inp.week, subject: inp.subject });
      closeModal(); savePlan(); render(); toast("Rewritten with AI. Review each part.");
      return;
    }
    const ref = doc(collection(db, "ilaw"));
    const plan = { ...blankPlan(), title: inp.title, area: inp.subject, teachers: myName(), gradeSection: inp.gradeSection, ...filled,
      uid: state.user.uid, name: myName(), week: inp.week, subject: inp.subject, status: "draft", createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...demoMark() };
    await setDoc(ref, plan);
    state.planId = ref.id;
    state.planEdit = { ...plan, id: ref.id };
    closeModal();
    toast(`Written with AI. ${r.credits} credit${r.credits === 1 ? "" : "s"} left.`);
    render();
  } catch (e) {
    toast(e.message, "error");
    if (btn) { btn.disabled = false; btn.innerHTML = '<i data-lucide="sparkles" class="w-4 h-4"></i>Write with AI · 1 credit'; icons(); }
  }
}

// ----- Scoreboard & awards (admins) -----
// Scores (0–100) for a period, from the monitoring records:
//   Attendance (everyone): 100 − 5 per day absent − 1 per 15 min late − 2 per day without proper uniform.
//                          Official business / official time does not count as absent.
//   ILAW (teachers):       weekly check, on time 100 · late 50 · not submitted 0, averaged.
//   AOR (class advisers):  points of their advisory class in its grade (1st 3 · 2nd 2 · 3rd 1) ÷ the most possible.
//   Overall:               weighted average of the scores a person has: Attendance 40 · ILAW 40 · AOR 20.
const SCORE_W = { att: 40, ilaw: 40, aor: 20 };
const ILAW_PTS = { ontime: 100, late: 50, missing: 0 };
const NOT_ABSENT = ["Official business / official time"];
const roomKey = (r) => String(r || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
const aorRooms = () => [...new Set([...GRADES.flatMap((g) => sectionsOf(g).map((s) => roomName(g, s))), ...Object.values(state.aor).flatMap((w) => GRADES.flatMap((g) => PLACES.map(([k]) => (aorGrades(w)[g] || {})[k]).filter(Boolean)))])].sort();
const round1 = (n) => Math.round(n * 10) / 10;

async function loadScores() {
  const sc = state.score;
  const key = `${sc.from}|${sc.to}`;
  if (sc.key === key || sc.loading) return;
  sc.loading = true;
  render();
  try {
    const get = async (col, field, a, b) => (await getDocs(query(collection(db, col), ...demoOnly(where(field, ">=", a), where(field, "<=", b))))).docs.map((d) => d.data());
    sc.att = await get("attendance", "date", sc.from, sc.to);
    sc.ilaw = await get("dll", "week", mondayOf(sc.from), sc.to);
    sc.key = key;
  } catch (e) {
    toast(errorText(e), "error");
  } finally {
    sc.loading = false;
    render();
  }
}

// ----- Scores from the uploaded sheets (Uploaded records) -----
// A name on a paper sheet ("N.R. Baligwat", "RUBY C. MONTAJES", "Michelle G. De Gorio c/o NLD") is the same person
// as a personnel entry when the surname and the first letter of the first name match.
function sheetNameKey(name) {
  let t = String(name || "").replace(/\bc\/o\b.*$/i, "").replace(/\(.*?\)/g, "");
  if (t.includes(",")) { const [a, ...b] = t.split(","); t = `${b.join(" ")} ${a}`; }
  const w = t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/[\s.]+/).map((x) => x.replace(/[^a-z-]/g, ""))
    .filter((x) => x && !/^(jr|sr|ii|iii|iv|v)$/.test(x));
  if (w.length < 2) return "";
  // A surname written as two words ("Dela Fuente", "De Gorio") ends with the last word either way.
  return `${w[0][0]}|${w[w.length - 1]}`;
}
const CELL_PTS = { ontime: 100, late: 50, nodate: 50, none: 0 };
function uploadedIlaw(p, from, to) {
  const k = sheetNameKey(p.name);
  if (!k) return { score: null, weeks: 0 };
  let pts = 0, n = 0;
  for (const r of Object.values(state.records || {})) {
    if (r.kind !== "ilaw") continue;
    for (const row of r.rows || []) {
      if (sheetNameKey(row.name) !== k) continue;
      (r.weeks || []).forEach((w, i) => {
        if (!isDay(w) || w < mondayOf(from) || w > to) return;
        pts += CELL_PTS[readCell((row.cells || [])[i], w).kind] ?? 0; n++;
      });
    }
  }
  return { score: n ? pts / n : null, weeks: n };
}
// Cleanest classroom: the adviser's class rank in its grade level on each uploaded sheet (1st 3 pts, 2nd 2, 3rd 1), out of 3.
function uploadedAor(p) {
  const room = roomKey(p.advisory), k = sheetNameKey(p.name);
  let pts = 0, sheets = 0;
  for (const r of Object.values(state.records || {})) {
    if (r.kind !== "clean") continue;
    const res = rankClean(r);
    for (const g of res.grades) {
      const hit = g.list.find((x) => (room && room.endsWith(roomKey(x.section)) && room.includes(g.grade)) || (x.adviser && sheetNameKey(x.adviser) === k));
      if (!hit) continue;
      sheets++;
      pts += hit.rank === 1 ? 3 : hit.rank === 2 ? 2 : hit.rank === 3 ? 1 : 0;
    }
  }
  return { score: sheets ? (pts / (3 * sheets)) * 100 : null, pts, sheets };
}

function computeScores() {
  const sc = state.score;
  const weeks = Object.values(state.aor).filter((w) => isDay(w.week) && w.week >= mondayOf(sc.from) && w.week <= sc.to);
  // Everyone is "present unless tagged", which only means something once attendance is being taken:
  // with no attendance record at all in the period, attendance is not scored (no 100s, no Perfect Attendance).
  const attTaken = (sc.att || []).length > 0;
  return Object.values(state.personnel).map((p) => {
    const att = (sc.att || []).filter((r) => r.pid === p.id);
    const absDays = att.filter((r) => r.type === "absent" && !NOT_ABSENT.includes(r.kind)).reduce((n, r) => n + (DURATION[r.duration] || DURATION.whole)[1], 0);
    const late = att.filter((r) => r.type === "late");
    const lateMin = late.reduce((n, r) => n + (Number(r.minutes) || 0), 0);
    const uniform = att.filter((r) => r.type === "uniform").length;
    const attScore = attTaken ? Math.max(0, 100 - 5 * absDays - Math.ceil(lateMin / 15) - 2 * uniform) : null;
    let ilaw = null, ilawWeeks = 0;
    if (p.type === "teaching" && !TYPED_MONITORING) ({ score: ilaw, weeks: ilawWeeks } = uploadedIlaw(p, sc.from, sc.to));
    else if (p.type === "teaching") {
      const recs = (sc.ilaw || []).filter((r) => r.pid === p.id && r.week >= mondayOf(sc.from) && r.week <= sc.to && r.status in ILAW_PTS);
      ilawWeeks = recs.length;
      if (recs.length) ilaw = recs.reduce((n, r) => n + ILAW_PTS[r.status], 0) / recs.length;
    }
    let aor = null, aorPts = 0, aorWeeks = 0, grade = "";
    if (p.type === "teaching" && !TYPED_MONITORING) ({ score: aor, pts: aorPts, sheets: aorWeeks } = uploadedAor(p));
    else if (p.type === "teaching" && p.advisory) {
      grade = (String(p.advisory).match(/grade\s*(\d{1,2})/i) || [])[1] || "";
      for (const w of weeks) {
        const res = aorGrades(w)[grade];
        if (!res || !res.first) continue;
        aorWeeks++;
        PLACES.forEach(([k, , , pts]) => { if (roomKey(res[k]) === roomKey(p.advisory)) aorPts += pts; });
      }
      if (aorWeeks) aor = (aorPts / (3 * aorWeeks)) * 100;
    }
    const parts = [["att", attScore], ["ilaw", ilaw], ["aor", aor]].filter(([, v]) => v !== null);
    const overall = parts.length ? parts.reduce((n, [k, v]) => n + SCORE_W[k] * v, 0) / parts.reduce((n, [k]) => n + SCORE_W[k], 0) : null;
    return { p, absDays, lates: late.length, lateMin, uniform, attScore, ilaw, ilawWeeks, aor, aorPts, aorWeeks, grade, overall,
      perfect: attTaken && !absDays && !late.length && !uniform };
  }).sort((a, b) => (b.overall ?? -1) - (a.overall ?? -1) || (b.attScore ?? -1) - (a.attScore ?? -1) || a.lateMin - b.lateMin || byName(a.p, b.p));
}

function scoreAwards(rows) {
  const scored = rows.filter((r) => r.overall !== null);
  const teach = scored.filter((r) => r.p.type === "teaching"), non = scored.filter((r) => r.p.type === "nonteaching");
  const advisers = rows.filter((r) => r.aor !== null).sort((a, b) => b.aor - a.aor || b.aorPts - a.aorPts || b.overall - a.overall);
  return {
    teach: { title: "Best Teaching Personnel Award", icon: "trophy", people: teach.slice(0, 1), why: (r) => `Overall score ${round1(r.overall)}` },
    non: { title: "Best Non-Teaching Personnel Award", icon: "award", people: non.slice(0, 1), why: (r) => `Overall score ${round1(r.overall)}` },
    perfect: { title: "Perfect Attendance Award", icon: "calendar-check", people: rows.filter((r) => r.perfect).sort((a, b) => byName(a.p, b.p)), why: () => "No absence, tardiness or uniform record" },
    adviser: { title: "Best Adviser Award", icon: "sparkles", people: advisers.slice(0, 1), why: (r) => `${esc(r.p.advisory)} · ${r.aorPts} AOR points` }
  };
}

function renderScores() {
  if (!TYPED_MONITORING) watchRecords();
  const certPage = state.tab === "certs";
  const sc = state.score;
  const ready = sc.key === `${sc.from}|${sc.to}`;
  if (!ready && !sc.loading) setTimeout(loadScores, 0);
  const rows = ready ? computeScores() : [];
  const aw = scoreAwards(rows);
  const shown = rows.filter((r) => !sc.ptype || r.p.type === sc.ptype);
  const presets = [["month", "This month"], ["lastmonth", "Last month"], ["sy", "School year"]];
  const num = (v, cls = "") => (v === null ? `<span class="text-slate-300">—</span>` : `<span class="tabular font-bold ${cls}">${round1(v)}</span>`);
  const awardCard = (k) => {
    const a = aw[k], first = a.people[0];
    return `<div class="bg-brand-50 rounded-[10px] border border-black/10 shadow-sm p-4 flex flex-col gap-2">
      <div class="flex items-center gap-2"><span class="w-9 h-9 rounded-lg bg-blue-50 text-depedGold-500 flex items-center justify-center"><i data-lucide="${a.icon}" class="w-5 h-5"></i></span>
        <h4 class="font-bold text-brand-950 leading-tight">${a.title.replace(" Award", "")}</h4></div>
      ${first
        ? (k === "perfect"
          ? `<div class="text-2xl font-bold text-[#006300] tabular">${a.people.length}</div><div class="text-xs text-slate-600 line-clamp-2">${a.people.slice(0, 4).map((r) => esc(r.p.name)).join(", ")}${a.people.length > 4 ? ` +${a.people.length - 4} more` : ""}</div>`
          : `<div class="font-semibold text-slate-900">${esc(first.p.name)}</div><div class="text-xs text-slate-600">${a.why(first)}</div>`)
        : `<div class="text-sm text-slate-400">${ready ? "No one qualifies in this period." : "Loading…"}</div>`}
      <button data-act="cert" data-k="${k}" ${first ? "" : "disabled"} class="mt-auto ${btnDark} ${first ? "" : "opacity-40 cursor-not-allowed"}"><i data-lucide="file-badge" class="w-4 h-4"></i>${k === "perfect" && a.people.length > 1 ? `Certificates (${a.people.length})` : "Certificate"}</button>
    </div>`;
  };
  main.innerHTML = `${certPage
      ? pageHead("Certificates", "file-badge", "Choose the period; the winners come from the scores. Click Certificate to make and print it.")
      : pageHead("Scoreboard & awards", "medal", "Scores from attendance, ILAW lesson plans and the AOR cleanest classroom. Generate certificates for the winners.")}
    <div class="flex flex-wrap items-end gap-2 mb-5">
      <div>${lbl("score-from", "From")}<input id="score-from" type="date" data-act="score-date" data-i="0" value="${sc.from}" class="${inputCls}"></div>
      <div>${lbl("score-to", "To")}<input id="score-to" type="date" data-act="score-date" data-i="1" value="${sc.to}" class="${inputCls}"></div>
      ${presets.map(([id, t]) => `<button data-act="score-preset" data-p="${id}" class="${btnLight}">${t}</button>`).join("")}
      <span class="text-sm text-slate-500 ml-1">${sc.loading ? "Loading records…" : periodText(sc.from, sc.to)}</span>
    </div>
    ${ready && rows.length && rows.every((r) => r.overall === null) ? `<div class="mb-4 text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-[10px] px-4 py-3"><i data-lucide="info" class="w-4 h-4 inline -mt-0.5"></i>
      No attendance, ILAW or AOR records in this period yet, so there are no scores or award winners. Scores appear once monitoring sheets are uploaded under Uploaded records.</div>` : ""}
    <div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 mb-6">${["teach", "non", "perfect", "adviser"].map(awardCard).join("")}</div>
    ${certPage ? `<p class="text-sm text-slate-600 mb-2">Winners are chosen from the scores. <button data-act="tab" data-tab="scores" class="font-semibold text-brand-700 hover:underline">See everyone's scores in Scoreboard &amp; awards</button>.</p>` : panel(panelHead("Scoreboard", `<div class="flex gap-1">${[["", "All"], ["teaching", "Teaching"], ["nonteaching", "Non-teaching"]].map(([v, t]) => `<button data-act="score-filter" data-v="${v}" class="px-3 py-1 rounded-lg text-sm font-semibold border ${sc.ptype === v ? "bg-depedGold-500 text-white border-depedGold-500" : "border-black/10 text-brand-600 hover:bg-brand-100"}">${t}</button>`).join("")}</div>`)
      + (shown.length ? table(["#", "Personnel", "Attendance", "ILAW", "AOR (adviser)", "Overall"], shown.map((r, i) => `<tr>
          <td class="px-4 py-3 tabular text-xs font-bold text-slate-500">${i + 1}</td>
          <td class="px-4 py-3"><div class="font-semibold text-slate-900 flex items-center gap-1.5">${esc(r.p.name)}${r.perfect ? `<span title="Perfect attendance" class="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-emerald-50 text-[#006300] border border-emerald-200">Perfect</span>` : ""}</div>
            <div class="text-xs text-slate-500">${esc(r.p.position || PTYPE[r.p.type] || "")}${r.p.subject ? ` · ${esc(r.p.subject)}` : ""}</div></td>
          <td class="px-4 py-3">${num(r.attScore)}<div class="text-[11px] text-slate-500 whitespace-nowrap">${[r.absDays ? `${r.absDays} day${r.absDays === 1 ? "" : "s"} absent` : "", r.lates ? `${fmtMins(r.lateMin)} late` : "", r.uniform ? `${r.uniform} no uniform` : ""].filter(Boolean).join(" · ") || (r.attScore === null ? "No records yet" : "Clean record")}</div></td>
          <td class="px-4 py-3">${num(r.ilaw)}${r.p.type === "teaching" ? `<div class="text-[11px] text-slate-500">${r.ilawWeeks} week${r.ilawWeeks === 1 ? "" : "s"}</div>` : ""}</td>
          <td class="px-4 py-3">${num(r.aor)}${r.p.advisory ? `<div class="text-[11px] text-slate-500 whitespace-nowrap">${esc(r.p.advisory)} · ${r.aorPts} pts</div>` : ""}</td>
          <td class="px-4 py-3 text-base">${num(r.overall, "text-depedGold-500")}</td>
        </tr>`)) : empty(ready ? "No personnel yet." : "Loading scores…")))}
    <div class="mt-4 text-xs text-slate-500 leading-relaxed bg-brand-50 border border-black/10 rounded-[10px] p-4">
      <strong class="text-slate-700">How scores work (0–100).</strong>
      Attendance: 100 − 5 per day absent − 1 per 15 minutes late − 2 per day without proper uniform (official business is not counted as absent).
      ILAW: each weekly check, on time 100, late 50, not submitted 0, averaged. AOR: points of the adviser's class in its grade level (1st 3, 2nd 2, 3rd 1) out of the most possible.
      Overall: Attendance 40%, ILAW 40%, AOR 20%, using only the scores a person has (non-teaching personnel: attendance). Set each adviser's class in Monitoring → Personnel.
      Attendance is scored only when at least one attendance record (absence, late or no uniform) is saved in the period; until then it shows —.
      ${TYPED_MONITORING ? "" : "ILAW and AOR come from the sheets in Uploaded records: ILAW weeks in the period (on time 100, late or signed without a date 50, none 0); AOR from every cleanest classroom sheet, by the adviser's class (set in Personnel) or the adviser's name on the sheet. Names on the sheets are matched by surname and first initial."}
    </div>`;
}

// Certificate design follows the school's sample (gold corners, yellow seal band, script title).
// Seals shown in the header band; add more image files to the site and list them here.
const CERT_SEALS = ["logo.png"];
const CERT_SIGNERS = { name1: "MICHAEL S. RUBINO", title1: "Asst. to the School Principal", name2: "BEHNJO S. MARTIN", title2: "School Principal I" };

function openCert(k) {
  const aw = scoreAwards(computeScores())[k];
  if (!aw || !aw.people.length) return;
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem("cert-signers-v2") || "{}"); } catch (e) { saved = {}; }
  const sg = { ...CERT_SIGNERS, ...saved };
  const pair = (i, label) => `<div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
      ${field(`cert-name${i}`, `${label}: name`, "text", `value="${esc(sg["name" + i])}" maxlength="80"`)}
      ${field(`cert-title${i}`, "Position", "text", `value="${esc(sg["title" + i])}" maxlength="80"`)}</div>`;
  openModal(`${modalHead(aw.title, `${aw.people.length === 1 ? esc(aw.people[0].p.name) : `${aw.people.length} certificates`} · ${periodText(state.score.from, state.score.to)}`)}
    <div class="p-6 space-y-3">
      ${field("cert-date", "Date given", "date", `value="${todayIso()}"`)}
      ${pair(1, "Left signatory")}
      ${pair(2, "Right signatory")}
      <p class="text-[11px] text-slate-500">Opens in a new tab, ready to print or save as PDF (A4 landscape). Names are remembered for next time.</p>
    </div>
    ${modalFoot("cert-go", "Generate", k)}`);
}

function generateCerts(k) {
  const aw = scoreAwards(computeScores())[k];
  if (!aw || !aw.people.length) return;
  const signers = { name1: val("cert-name1"), title1: val("cert-title1"), name2: val("cert-name2"), title2: val("cert-title2") };
  try { localStorage.setItem("cert-signers-v2", JSON.stringify(signers)); } catch (e) { /* private mode */ }
  const date = isDay(val("cert-date")) ? val("cert-date") : todayIso();
  const w = window.open("", "_blank");
  if (!w) return toast("Allow pop-ups for this site to open the certificate.", "warn");
  w.document.write(certDoc(aw, k, signers, date));
  w.document.close();
  closeModal();
}

// "for the month of AUGUST 2026" for a whole month, "for School Year 2026–2027" from June, else the dates.
function certPeriod(from, to) {
  const [y, m] = from.split("-").map(Number);
  const last = `${from.slice(0, 7)}-${pad(new Date(y, m, 0).getDate())}`;
  if (from.endsWith("-01") && (to === last || (from.slice(0, 7) === todayIso().slice(0, 7) && to === todayIso())))
    return `for the month of <b>${fmtMonth(from.slice(0, 7)).toUpperCase()}</b>`;
  if (from.endsWith("-06-01") && to > from) return `for <b>School Year ${y}–${y + 1}</b>`;
  return `for the period <b>${esc(periodText(from, to))}</b>`;
}
const ordinal = (n) => `${n}<sup>${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th"}</sup>`;

function certDoc(aw, k, signers, date) {
  const base = new URL(".", location.href).href;
  const period = certPeriod(state.score.from, state.score.to);
  const d = parseDay(date);
  const given = `Given this ${ordinal(d.getDate())} day of ${d.toLocaleDateString("en-PH", { month: "long" })}, ${d.getFullYear()} at San Vicente, Panabo City, Davao del Norte, Philippines.`;
  const text = (r) => ({
    teach: [`In heartfelt recognition of your exemplary performance as a teacher of San Vicente National High School. This award honors your excellent attendance and punctuality, your timely ILAW lesson plans and the care you give to your learners and classroom, earning the highest overall score of ${round1(r.overall)} among the teaching personnel ${period}.`,
      "Your dedication to quality teaching and professional responsibility inspires both students and colleagues to embody character-driven excellence. We deeply appreciate your role in building a culture of commitment and excellence across our entire school community."],
    non: [`In heartfelt recognition of your exemplary service as a non-teaching personnel of San Vicente National High School. This award honors your outstanding attendance, punctuality and adherence to the school uniform policy, earning the highest overall score of ${round1(r.overall)} ${period}.`,
      "Your reliability and genuine commitment to service keep our daily school operations running smoothly. We deeply appreciate your role in cultivating a culture of trust, promptness and integrity across our entire school community."],
    perfect: [`In heartfelt recognition of your exemplary dedication to upholding the core values of the DepEd W.A.T.C.H. Program at San Vicente National High School. This award honors your perfect attendance, outstanding punctuality and complete uniform, serving as a beacon of reliability and time consciousness in our daily school operations ${period}.`,
      "Your genuine commitment to honesty and personal responsibility inspires both students and colleagues to embody character-driven excellence. We deeply appreciate your role in cultivating a culture of trust, promptness, and moral integrity across our entire school community."],
    adviser: [`In heartfelt recognition of your exemplary leadership as class adviser of <b>${esc(r.p.advisory)}</b>, the cleanest classroom of Grade ${r.grade} in the Area of Responsibility (AOR) rating of San Vicente National High School, earning ${r.aorPts} AOR points ${period}.`,
      "Your guidance in keeping a clean, orderly and caring learning space inspires your learners to take pride in their classroom. We deeply appreciate your role in cultivating a culture of discipline and responsibility across our entire school community."]
  }[k]);
  const page = (r) => `<section class="cert">
    <span class="tri tl"></span><span class="tri tl2"></span><span class="tri br"></span><span class="tri br2"></span>
    <span class="sq sq1"></span><span class="sq sq2"></span><span class="sq sq3"></span><span class="sq sq4"></span>
    <span class="dots d1"></span><span class="dots d2"></span><span class="arrow a1"></span><span class="arrow a2"></span>
    <div class="body">
      <div class="band">${k === "perfect"
        ? `<div class="prog">Project W.A.T.C.H.</div><div class="tag">We Advocate Time Consciousness and Honesty</div>`
        : `<div class="prog">BLESS PRAISE · ${esc(aw.title)}</div>`}
        <div class="seals">${CERT_SEALS.map((x) => `<img src="${base + x}" alt="">`).join("")}</div></div>
      <div class="title">Certificate of Recognition</div>
      <div class="to">is awarded to</div>
      <div class="name">${esc(String(r.p.name).replace(/\s*\(Demo\)\s*$/i, "").toUpperCase())}</div>
      ${text(r).map((t) => `<p>${t}</p>`).join("")}
      <p class="given">${given}</p>
      <div class="sigs"><div><div class="sn">${esc(signers.name1) || "&nbsp;"}</div><div class="st">${esc(signers.title1)}</div></div>
        <div><div class="sn">${esc(signers.name2) || "&nbsp;"}</div><div class="st">${esc(signers.title2)}</div></div></div>
    </div></section>`;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${aw.title} · ${esc(periodText(state.score.from, state.score.to))}</title><link rel="icon" href="${base}logo.png">
<link href="https://fonts.googleapis.com/css2?family=Lobster&family=Arimo:wght@400;700&family=Noto+Serif:wght@400;700&display=swap" rel="stylesheet">
<style>
  @page { size: A4 landscape; margin: 0; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #e2e8f0; font: 15px "Arimo", Arial, sans-serif; color: #111; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .toolbar { position: sticky; top: 0; z-index: 9; background: #0d2342; color: #fff; padding: 10px 16px; display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 13px; }
  .toolbar button { font: 700 13px Arimo, sans-serif; border: 0; border-radius: 8px; padding: 9px 16px; cursor: pointer; background: #f5b400; color: #0d2342; }
  .cert { position: relative; overflow: hidden; width: 297mm; height: 210mm; margin: 18px auto; background: #fff; box-shadow: 0 4px 24px rgba(15,23,42,.15); page-break-after: always; break-after: page; }
  /* frame: thin gold line inside the page */
  .cert::before { content: ""; position: absolute; inset: 9mm 11mm; border: 1.4mm solid #f5b400; border-left-width: 1.4mm; border-right-width: 1.4mm; }
  .tri { position: absolute; width: 0; height: 0; }
  .tl { top: 0; left: 0; border-top: 46mm solid #b8741a; border-right: 46mm solid transparent; }
  .tl2 { top: 0; left: 18mm; border-top: 24mm solid #f5b400; border-right: 30mm solid transparent; opacity: .9; }
  .br { bottom: 0; right: 0; border-bottom: 46mm solid #b8741a; border-left: 46mm solid transparent; }
  .br2 { bottom: 0; right: 20mm; border-bottom: 34mm solid #f5b400; border-left: 40mm solid transparent; }
  .sq { position: absolute; width: 16mm; height: 16mm; border: 1.3mm solid #f5b400; }
  .sq1 { top: 14mm; right: 16mm; } .sq2 { top: 22mm; right: 8mm; border-color: #f0a500; }
  .sq3 { bottom: 14mm; left: 16mm; } .sq4 { bottom: 22mm; left: 8mm; border-color: #f0a500; }
  .dots { position: absolute; width: 24mm; height: 14mm; background-image: radial-gradient(#b0b0b0 0.45mm, transparent 0.5mm); background-size: 3mm 3mm; }
  .d1 { top: 6mm; right: 40mm; } .d2 { bottom: 6mm; left: 36mm; }
  .arrow { position: absolute; width: 0; height: 0; border-top: 5mm solid transparent; border-bottom: 5mm solid transparent; }
  .a1 { top: 9mm; right: 58mm; border-left: 9mm solid #f5b400; } .a2 { bottom: 9mm; left: 60mm; border-right: 9mm solid #f5b400; }
  .body { position: relative; z-index: 2; height: 100%; padding: 12mm 30mm 15mm; display: flex; flex-direction: column; align-items: center; text-align: center; }
  .band { background: #fde100; padding: 3mm 10mm 3.5mm; min-width: 92mm; }
  .prog { font: 700 13px Arimo, sans-serif; letter-spacing: .06em; text-transform: uppercase; color: #1d3c8f; }
  .tag { font: italic 10px Arimo, sans-serif; color: #333; }
  .seals { margin: 2mm auto 0; width: fit-content; display: flex; gap: 4mm; justify-content: center; background: #fff; padding: 2mm 4mm; }
  .seals img { width: 20mm; height: 20mm; object-fit: contain; border-radius: 50%; }
  .title { font: 52px "Lobster", cursive; margin-top: 4mm; line-height: 1; }
  .to { font-size: 14px; margin-top: 2mm; }
  .name { font-size: 38px; letter-spacing: .02em; margin-top: 3mm; padding: 0 6mm 1mm; border-bottom: 1.2px solid #111; }
  p { margin: 4mm 0 0; max-width: 232mm; line-height: 1.4; }
  p + p { margin-top: 3mm; }
  .given { font: 15px "Noto Serif", Georgia, serif; margin-top: 4mm; }
  .sigs { margin-top: auto; width: 100%; display: grid; grid-template-columns: 1fr 1fr; gap: 40mm; padding: 0 22mm; }
  .sn { font: 700 15px "Noto Serif", Georgia, serif; text-transform: uppercase; letter-spacing: .02em; }
  .st { font: 14px "Noto Serif", Georgia, serif; }
  @media print { body { background: #fff; } .toolbar { display: none; } .cert { margin: 0; box-shadow: none; } }
</style></head><body>
<div class="toolbar"><span><b>${aw.title}</b> · ${aw.people.length} certificate${aw.people.length === 1 ? "" : "s"}</span><button onclick="window.print()">Print / Save as PDF</button></div>
${aw.people.map(page).join("\n")}
</body></html>`;
}

// ----- Staff access (admins) -----
function monAccess() {
  const list = Object.values(state.monitors).sort((a, b) => String(a.name || a.id).localeCompare(String(b.name || b.id)));
  const reqs = Object.values(state.requests).sort((a, b) => String(a.name || a.id).localeCompare(String(b.name || b.id)));
  const accessChips = (m) => `<div class="flex flex-wrap gap-1">${PERM_LABELS.filter(([k]) => m[k]).map(([, t]) => chip(t, "bg-brand-50 text-brand-900 border-brand-200")).join("")}</div>`;
  const subjectsOf = (m) => (m.dll && (m.subjects || []).length ? esc(m.subjects.join(", ")) : "—");
  return `
    <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
      <p class="text-sm text-slate-600 max-w-2xl">Choose who can open Monitoring. People who sign up as School Clinic or Head / Master Teacher appear under <strong>Waiting for approval</strong>. Admins already have full access.</p>
      <button data-act="access-new" class="${btnDark}"><i data-lucide="user-plus" class="w-4 h-4"></i>Add staff</button>
    </div>
    ${reqs.length ? `<div class="mb-5 rounded-xl border-2 border-amber-300 overflow-hidden">${panel(panelHead(`<span class="inline-flex items-center gap-2"><i data-lucide="hourglass" class="w-4 h-4 text-amber-600"></i>Waiting for approval · ${reqs.length}</span>`)
      + table(["Name", "Asked for", "Subject areas", ""], reqs.map((r) => `<tr class="bg-amber-50/40">
          <td class="px-4 py-3"><div class="font-semibold text-slate-900">${esc(r.name) || "—"}</div><div class="text-xs text-slate-500">${esc(r.id)}${r.position ? ` · ${esc(r.position)}` : ""}</div></td>
          <td class="px-4 py-3">${accessChips(r)}</td>
          <td class="px-4 py-3 text-xs text-slate-600">${subjectsOf(r)}</td>
          <td class="px-4 py-3 text-right whitespace-nowrap">
            <button data-act="access-edit" data-id="${esc(r.id)}" class="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm transition"><i data-lucide="check" class="w-3.5 h-3.5"></i>Approve</button>
            <button data-act="mon-del" data-col="accessRequests" data-id="${esc(r.id)}" class="ml-1 px-3 py-1.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-bold transition">Decline</button>
          </td>
        </tr>`)))}</div>` : ""}
    ${panel(panelHead("Staff with Monitoring access") + (list.length
      ? table(["Name", "Access", "Subject areas", ""], list.map((m) => `<tr>
          <td class="px-4 py-3"><div class="font-semibold text-slate-900">${esc(m.name) || "—"}</div><div class="text-xs text-slate-500">${esc(m.id)}</div></td>
          <td class="px-4 py-3">${accessChips(m)}</td>
          <td class="px-4 py-3 text-xs text-slate-600">${subjectsOf(m)}</td>
          <td class="px-4 py-3 text-right whitespace-nowrap">${iconBtn("access-edit", m.id, "pencil", "Edit")}${delBtn("monitors", m.id)}</td>
        </tr>`))
      : empty("No staff yet. Add the School Clinic and the Head / Master Teachers.")))}`;
}

// Edit someone's access, or approve a request (the form starts with what they asked for).
function openAccess(id) {
  const req = id && !state.monitors[id] ? state.requests[id] : null;
  const m = id ? state.monitors[id] || req : null;
  openModal(`${modalHead(req ? "Approve staff access" : m ? "Edit staff access" : "Add staff access", req ? "Check the access they asked for, then approve" : "Monitoring")}
    <div class="p-6 space-y-3">
      ${field("access-email", "Email", "email", `value="${esc(m ? m.id : "")}" ${m ? "disabled" : ""} placeholder="name@deped.gov.ph"`)}
      ${field("access-name", "Name", "text", `value="${esc(m ? m.name : "")}" maxlength="120"`)}
      ${roleFields("access", m)}
    </div>
    ${modalFoot("access-save", req ? "Approve" : "Save access", id || "")}`);
}

async function saveAccess(id) {
  const email = (id || val("access-email")).toLowerCase();
  if (!/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(email)) return toast("Enter a valid email.", "warn");
  const roles = readRoles("access");
  if (typeof roles === "string") return toast(roles, "warn");
  const data = { name: val("access-name").slice(0, 120), ...roles, by: state.user.email, updatedAt: serverTimestamp() };
  try {
    const b = writeBatch(db);
    if (isDemoUser() && !isDemoEmail(email)) return toast("The demo account can only give access to demo emails (…@svnhs-demo.ph).", "warn");
    b.set(doc(db, "monitors", email), { ...data, ...demoMark() });
    if (state.requests[email]) b.delete(doc(db, "accessRequests", email));
    await b.commit();
    closeModal();
    toast(`Access saved for ${data.name || email}`);
  } catch (e) {
    toast(errorText(e), "error");
  }
}

// ----- Delete (any Monitoring record) -----
const DEL_TEXT = {
  attendance: "this attendance record",
  aor: "this week's cleanest classroom ratings",
  personnel: "this person from the list. Their attendance and ILAW records stay. If they still have an account, they're asked for their position again the next time they sign in",
  monitors: "this staff member's Monitoring access",
  accessRequests: "this access request. They stay a regular user and can ask again"
};
function confirmMonDelete(col, id) {
  if (!DEL_TEXT[col]) return;
  openModal(`<div class="p-6 space-y-3">
    <div class="w-11 h-11 rounded-full bg-red-100 text-red-600 flex items-center justify-center"><i data-lucide="trash-2" class="w-5 h-5"></i></div>
    <h3 class="text-lg font-bold text-slate-900">Delete?</h3>
    <p class="text-sm text-slate-600">This removes ${DEL_TEXT[col]}. It can't be undone.</p>
  </div>
  <div class="bg-slate-50 px-6 py-3.5 border-t border-slate-200 flex justify-end gap-2">
    <button data-close class="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900">Cancel</button>
    <button data-act="mon-del-yes" data-col="${col}" data-id="${esc(id)}" class="px-5 py-2.5 bg-red-600 hover:bg-red-700 text-white rounded-lg text-xs font-bold shadow">Delete</button>
  </div>`);
}
async function doMonDelete(col, id) {
  if (!DEL_TEXT[col]) return;
  try {
    await deleteDoc(doc(db, col, col === "aor" ? aorDocId(id) : id));
    closeModal();
    toast("Deleted");
  } catch (e) {
    toast(errorText(e), "error");
  }
}

// ---------- Reports page ----------
function renderReports() {
  const p = state.perms, r = state.rep;
  const range = (k) => `<div class="grid grid-cols-2 gap-2">
      <div>${lbl(`rep-${k}-0`, "From")}<input id="rep-${k}-0" type="date" data-act="rep-date" data-k="${k}" data-i="0" value="${r[k][0]}" class="w-full ${inputCls}"></div>
      <div>${lbl(`rep-${k}-1`, "To")}<input id="rep-${k}-1" type="date" data-act="rep-date" data-k="${k}" data-i="1" value="${r[k][1]}" class="w-full ${inputCls}"></div>
    </div>
    <div class="flex flex-wrap gap-1.5">${[["week", "This week"], ["month", "This month"], ["lastmonth", "Last month"], ["sy", "School year"]].map(([id, t]) =>
      `<button data-act="rep-preset" data-k="${k}" data-p="${id}" class="text-[11px] font-semibold px-2.5 py-1 rounded-full border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-600">${t}</button>`).join("")}</div>`;
  const card = (kind, icon, color, title, text, inner) => `<div class="bg-white rounded-[10px] border border-slate-200 shadow-sm p-5 flex flex-col gap-3">
      <div class="flex items-start gap-3">
        <div class="w-10 h-10 rounded-xl ${color} flex items-center justify-center flex-shrink-0"><i data-lucide="${icon}" class="w-5 h-5"></i></div>
        <div><h3 class="text-base font-bold text-slate-900">${title}</h3><p class="text-xs text-slate-500">${text}</p></div>
      </div>
      ${inner}
      <button data-act="rep-gen" data-kind="${kind}" class="mt-auto inline-flex items-center justify-center gap-2 py-3 rounded-lg bg-depedGold-500 hover:bg-depedGold-600 text-white text-sm font-bold shadow-sm transition-colors"><i data-lucide="printer" class="w-4 h-4"></i>Generate report</button>
    </div>`;
  const cards = [];
  if (p.hr) cards.push(card("att", "calendar-x", "bg-red-50 text-red-700", "Monthly Attendance Report",
    "Per teacher and non-teaching personnel: absences, tardiness in minutes and hours, and days without the proper uniform.",
    `<div>${lbl("rep-att-month", "Month")}<input id="rep-att-month" type="month" data-act="rep-month" value="${r.att[0].slice(0, 7)}" class="w-full ${inputCls}"></div>
    <div>${lbl("rep-att-type", "Personnel")}${selectBox("rep-att-type", "rep-type", [["", "Teaching and non-teaching"], ["teaching", "Teaching only"], ["nonteaching", "Non-teaching only"]], r.attType, "w-full")}</div>`));
  if (p.clinic) cards.push(card("aor", "sparkles", "bg-emerald-50 text-emerald-700", "AOR · Cleanest Classroom",
    "1st, 2nd and 3rd place per grade level (7–12) each week, plus the standing per grade.", range("aor")));
  if (p.dll) cards.push(card("dll", "book-open-check", "bg-blue-50 text-blue-700", "ILAW · Lesson Plan",
    "Weekly ILAW submissions per subject area and per teacher: on time, late, not submitted.",
    `${range("dll")}<div>${lbl("rep-dll-subject", "Subject area")}${selectBox("rep-dll-subject", "rep-subject",
      p.subjects.length > 1 ? [["", "All my subject areas"], ...p.subjects.map((s) => [s, s])] : p.subjects.map((s) => [s, s]), r.dllSubject, "w-full")}</div>`));
  main.innerHTML = `${pageHead("Reports", "printer", "Each report opens in a new tab. Print it or save it as PDF.")}
    <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">${cards.join("")}</div>`;
}

async function generateMonReport(kind) {
  const [from, to] = state.rep[kind] || [];
  if (!isDay(from) || !isDay(to) || to < from) return toast("Pick a valid From and To date.", "warn");
  // Open the tab right away so pop-up blockers allow it, then fill it.
  const w = window.open("", "_blank");
  if (!w) return toast("Allow pop-ups for this site to open the report.", "warn");
  w.document.write('<p style="font:14px system-ui,sans-serif;padding:24px;color:#475569">Preparing report…</p>');
  try {
    const rows = async (col, field, a, b) => {
      const snap = await getDocs(query(collection(db, col), ...(col === "attendance" || col === "dll" ? demoOnly(where(field, ">=", a), where(field, "<=", b)) : [where(field, ">=", a), where(field, "<=", b)])));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    };
    let html;
    if (kind === "att") html = buildAttendanceReport(await rows("attendance", "date", from, to), from, to, state.rep.attType);
    else if (kind === "aor") html = buildAorReport(from, to);
    else {
      const subs = state.rep.dllSubject && state.perms.subjects.includes(state.rep.dllSubject) ? [state.rep.dllSubject] : state.perms.subjects;
      html = buildDllReport(await rows("dll", "week", mondayOf(from), to), from, to, subs);
    }
    w.document.open();
    w.document.write(html);
    w.document.close();
  } catch (e) {
    w.close();
    toast(errorText(e), "error");
  }
}

// ----- Printable report pages -----
const stat = (v, l) => `<div class="stat"><div class="v">${v}</div><div class="l">${l}</div></div>`;
const rptTable = (heads, rows) => (rows.length
  ? `<table class="movs"><thead><tr>${heads.map((h) => `<th${h === "#" ? ' class="num"' : ""}>${h}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table>`
  : `<div class="empty">None in this period.</div>`);

function reportDoc({ title, subtitle, period, ref, sections, sigs }) {
  const logo = new URL("logo.png", location.href).href;
  const now = new Date().toLocaleString("en-PH", { dateStyle: "long", timeStyle: "short" });
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · ${esc(period)}</title>
<link rel="icon" href="${logo}">
<link href="https://fonts.googleapis.com/css2?family=Public+Sans:wght@400;600;700;800&family=Playfair+Display:ital,wght@0,700;1,600&display=swap" rel="stylesheet">
<style>${REPORT_CSS}</style></head><body>
<div class="toolbar"><span><b>${esc(title)}</b> · ${esc(period)}</span><button onclick="window.print()">Print / Save as PDF</button></div>
<main class="page">
  <header class="doc">
    <img src="${logo}" alt="BLESS seal">
    <div>
      <div class="kicker">Republic of the Philippines · DepEd Region XI · SDO Panabo City</div>
      <div class="school">San Vicente National High School</div>
      <div class="kicker" style="letter-spacing:.06em">Monitoring Report</div>
    </div>
  </header>
  <div class="title">${esc(title)}</div>
  <div class="award">${esc(subtitle)}</div>
  <div class="meta">
    <span>Period: <b>${esc(period)}</b></span>
    <span>Prepared by: <b>${esc(myName())}</b></span>
    <span>Generated: <b>${now}</b></span>
  </div>
  ${sections.map(([h, body], i) => `<section><h2><span class="sn">${i + 1}</span>${h}</h2>${body}</section>`).join("\n  ")}
  <div class="sigs" style="grid-template-columns:repeat(${sigs.length},1fr)">
    ${sigs.map(([n, role]) => `<div class="sig"><div class="line">${n ? esc(n) : "&nbsp;"}</div><div class="role">${role}</div></div>`).join("")}
  </div>
  <footer class="doc"><span>BLESS PRAISE Portal · San Vicente National High School</span><span>${ref}</span></footer>
</main>
</body></html>`;
}

// Monthly attendance: every teacher and non-teaching personnel with their absences, tardiness
// (minutes and hours) and days without the proper uniform, then the details.
function buildAttendanceReport(recs, from, to, ptype) {
  recs = recs.filter((r) => !ptype || r.ptype === ptype).sort((a, b) => a.date.localeCompare(b.date) || byName(a, b));
  const sum = Object.fromEntries(attendanceSummary(recs).map((s) => [s.pid, s]));
  // Everyone on the personnel list, plus anyone with records who was removed since.
  const zero = { days: 0, lates: 0, minutes: 0, uniform: 0 };
  const roster = Object.values(state.personnel).filter((x) => !ptype || x.type === ptype)
    .map((x) => ({ pid: x.id, name: x.name, ptype: x.type, position: x.position || "" }));
  Object.values(sum).forEach((s) => { if (!roster.some((x) => x.pid === s.pid)) roster.push({ pid: s.pid, name: s.name, ptype: s.ptype, position: "" }); });
  const all = roster.map((x) => ({ ...x, ...zero, ...(sum[x.pid] || {}), name: x.name, ptype: x.ptype }));
  const total = (list, k) => list.reduce((n, x) => n + x[k], 0);
  const perfect = all.filter((x) => !x.days && !x.lates && !x.uniform).sort(byName);
  const day = (s) => fmtDay(s, { weekday: "short", month: "short", day: "numeric" });
  const perPerson = (pt) => {
    const list = all.filter((x) => x.ptype === pt).sort(byName);
    if (!list.length) return `<div class="empty">No ${PTYPE[pt].toLowerCase()} personnel on the list.</div>`;
    const cell = (v) => `<td class="mark">${v || "—"}</td>`;
    const tot = (k) => `<td class="mark"><b>${total(list, k) || "—"}</b></td>`;
    return `<table class="movs"><thead><tr><th class="num">#</th><th>Name</th><th>Position</th><th>Days absent</th><th>Times late</th>
      <th>Tardiness (minutes)</th><th>Tardiness (hours)</th><th>Days without proper uniform</th></tr></thead><tbody>
      ${list.map((x, i) => `<tr><td class="num">${i + 1}</td><td><b>${esc(x.name)}</b></td><td>${esc(x.position) || "—"}</td>
        ${cell(x.days)}${cell(x.lates)}${cell(x.minutes)}<td class="mark" style="white-space:nowrap">${fmtMins(x.minutes)}</td>${cell(x.uniform)}</tr>`).join("")}
      <tr><td></td><td colspan="2"><b>Total</b></td>${tot("days")}${tot("lates")}${tot("minutes")}
        <td class="mark" style="white-space:nowrap"><b>${fmtMins(total(list, "minutes"))}</b></td>${tot("uniform")}</tr>
      </tbody></table>`;
  };
  const types = ptype ? [ptype] : ["teaching", "nonteaching"];
  const month = from.slice(0, 7);
  return reportDoc({
    title: "Monthly Attendance Report",
    subtitle: ptype ? `${PTYPE[ptype]} personnel` : "Teaching and non-teaching personnel",
    period: fmtMonth(month),
    ref: `ATT-${month.replace("-", "")}${ptype ? "-" + ptype.toUpperCase() : ""}`,
    sections: [
      ["Summary", `<div class="stats">${stat(roster.length, "Personnel")}${stat(total(all, "days"), "Days absent")}${stat(fmtMins(total(all, "minutes")), "Total tardiness")}${stat(total(all, "uniform"), "Days without proper uniform")}</div>`],
      ...types.map((pt) => [`${PTYPE[pt]} Personnel`, perPerson(pt)]),
      ["Absences", rptTable(["#", "Date", "Name", "Kind of absence", "Duration", "Remarks"], recs.filter((r) => r.type === "absent").map((r, i) => `<tr>
        <td class="num">${i + 1}</td><td style="white-space:nowrap">${day(r.date)}</td><td><b>${esc(r.name)}</b></td><td>${esc(r.kind) || "—"}</td>
        <td style="white-space:nowrap">${(DURATION[r.duration] || DURATION.whole)[0]}</td><td>${esc(r.remarks) || "—"}</td></tr>`))],
      ["Tardiness", rptTable(["#", "Date", "Name", "Time in", "Minutes late", "Remarks"], recs.filter((r) => r.type === "late").map((r, i) => `<tr>
        <td class="num">${i + 1}</td><td style="white-space:nowrap">${day(r.date)}</td><td><b>${esc(r.name)}</b></td>
        <td style="white-space:nowrap">${fmtTime(r.timeIn) || "—"}</td><td class="mark">${r.minutes || "—"}</td><td>${esc(r.remarks) || "—"}</td></tr>`))],
      ["Without Proper Uniform", rptTable(["#", "Date", "Name", "Remarks"], recs.filter((r) => r.type === "uniform").map((r, i) => `<tr>
        <td class="num">${i + 1}</td><td style="white-space:nowrap">${day(r.date)}</td><td><b>${esc(r.name)}</b></td><td>${esc(r.remarks) || "—"}</td></tr>`))],
      ["Perfect Attendance", perfect.length
        ? `<p class="lead">No absence, tardiness or uniform record this month.</p><ol class="names">${perfect.map((x) => `<li>${esc(x.name)} <span class="muted">· ${PTYPE[x.ptype] || ""}</span></li>`).join("")}</ol>`
        : `<div class="empty">None this month.</div>`]
    ],
    sigs: [[myName(), "Prepared by · Human Resource"], ["", "Noted by · School Head"]]
  });
}

function buildAorReport(from, to) {
  const weeks = Object.values(state.aor).filter((w) => isDay(w.week) && w.week >= mondayOf(from) && w.week <= to).sort((a, b) => a.week.localeCompare(b.week));
  const tops = GRADES.map((g) => [g, aorRanking(weeks, g)[0]]).filter(([, t]) => t);
  const gradeSection = (g) => {
    const rank = aorRanking(weeks, g);
    const rows = weeks.filter((w) => (aorGrades(w)[g] || {}).first);
    return [`Grade ${g}`, rptTable(["#", "Week", "🥇 1st", "🥈 2nd", "🥉 3rd"], rows.map((w, i) => { const r = aorGrades(w)[g]; return `<tr>
        <td class="num">${i + 1}</td><td style="white-space:nowrap">${fmtWeek(w.week)}</td>${PLACES.map(([k]) => `<td>${r[k] ? `<b>${esc(r[k])}</b>` : "—"}</td>`).join("")}</tr>`; }))
      + (rank.length ? `<p class="lead" style="margin-top:10px">Standing for Grade ${g} (1st = 3, 2nd = 2, 3rd = 1):</p>` + rptTable(["Rank", "Classroom", "1st", "2nd", "3rd", "Points"], rank.map((r, i) => `<tr>
        <td class="num">${i + 1}</td><td><b>${esc(r.room)}</b></td>${r.counts.map((c) => `<td class="mark">${c || "—"}</td>`).join("")}<td class="mark"><b>${r.points}</b></td></tr>`)) : "")];
  };
  return reportDoc({
    title: "AOR · Cleanest Classroom Report",
    subtitle: "Area of Responsibility · top 3 per grade level, rated weekly by the School Clinic",
    period: periodText(from, to),
    ref: `AOR-${from.replace(/-/g, "")}-${to.replace(/-/g, "")}`,
    sections: [
      ["Summary", `<div class="stats">${stat(weeks.length, "Weeks rated")}${stat(tops.length, "Grade levels with results")}${stat(weeks.reduce((n, w) => n + ratedGrades(w).length, 0), "Grade ratings")}</div>
        ${tops.length ? `<div class="best">Cleanest classroom per grade level: ${tops.map(([g, t]) => `<b>Grade ${g}</b>: ${esc(t.room)} (${t.points} pts)`).join(" · ")}</div>` : ""}`],
      ...GRADES.map(gradeSection)
    ],
    sigs: [[myName(), "Prepared by · School Clinic"], ["", "Noted by · School Head"]]
  });
}

function buildDllReport(recs, from, to, subjects) {
  const weekList = [];
  for (let w = mondayOf(from); w <= to; w = addDays(w, 7)) weekList.push(w);
  recs = recs.filter((r) => subjects.includes(r.subject) && r.week >= mondayOf(from) && r.week <= to && DLL_STATUS[r.status]);
  let teacherTotal = 0;
  const perSubject = subjects.map((s) => {
    const rows = recs.filter((r) => r.subject === s).sort((a, b) => a.week.localeCompare(b.week) || byName(a, b));
    const people = new Map(dllTeachers(s).map((t) => [t.id, { name: t.name, ontime: 0, late: 0, missing: 0 }]));
    for (const r of rows) {
      if (!people.has(r.pid)) people.set(r.pid, { name: r.name, ontime: 0, late: 0, missing: 0 });
      people.get(r.pid)[r.status]++;
    }
    const list = [...people.values()].sort(byName);
    teacherTotal += list.length;
    const issues = rows.filter((r) => r.status !== "ontime" || r.remarks);
    const body = rptTable(["#", "Teacher", "On time", "Late", "Not submitted", "Weeks checked", "Submitted"], list.map((t, i) => {
      const checked = t.ontime + t.late + t.missing;
      return `<tr><td class="num">${i + 1}</td><td><b>${esc(t.name)}</b></td><td class="mark">${t.ontime || "—"}</td><td class="mark">${t.late || "—"}</td>
        <td class="mark">${t.missing || "—"}</td><td class="mark">${checked} / ${weekList.length}</td><td class="mark">${checked ? Math.round(((t.ontime + t.late) / checked) * 100) + "%" : "—"}</td></tr>`;
    })) + (issues.length ? `<p class="lead" style="margin-top:12px"><b>Late, not submitted, or with remarks</b></p>` + rptTable(["#", "Week", "Teacher", "Status", "Remarks"], issues.map((r, i) => `<tr>
        <td class="num">${i + 1}</td><td style="white-space:nowrap">${fmtWeek(r.week)}</td><td><b>${esc(r.name)}</b></td><td>${DLL_STATUS[r.status].label}</td><td>${esc(r.remarks) || "—"}</td></tr>`)) : "");
    return [esc(s), body];
  });
  return reportDoc({
    title: "ILAW (Lesson Plan) Monitoring Report",
    subtitle: subjects.length === 1 ? `Subject area: ${subjects[0]}` : `Subject areas: ${subjects.join(", ")}`,
    period: periodText(from, to),
    ref: `ILAW-${from.replace(/-/g, "")}-${to.replace(/-/g, "")}`,
    sections: [
      ["Summary", `<div class="stats">${stat(subjects.length, "Subject areas")}${stat(teacherTotal, "Teachers")}${stat(weekList.length, "Weeks in period")}${stat(recs.length, "ILAW checks")}</div>
        <p class="lead">Submitted = (on time + late) ÷ weeks checked.</p>`],
      ...perSubject
    ],
    sigs: [[myName(), "Prepared by · Head Teacher / Master Teacher"], ["", "Noted by · School Head"]]
  });
}

// ----- Guidelines (both roles) -----
function renderGuide() {
  const step = (n, title, text, cls) => `<div class="rounded-xl border p-4 ${cls}"><div class="tabular text-xs font-extrabold opacity-70">STEP ${n}</div><div class="text-sm font-bold mt-0.5">${title}</div><div class="text-xs mt-0.5 opacity-80">${text}</div></div>`;
  const L = (c) => `<span class="text-depedGold-600 font-extrabold">${c}</span>`;
  main.innerHTML = `<div class="max-w-4xl mx-auto bg-white rounded-[10px] border border-slate-200 shadow-sm p-6 sm:p-8 space-y-7">
    <div>
      <div class="text-xs font-bold text-depedGold-600 uppercase tracking-widest">DepEd Panabo City</div>
      <h2 class="text-xl sm:text-2xl font-bold text-slate-900 mt-1">Program on Awards and Incentives for Service Excellence</h2>
      <p class="text-sm text-slate-700 mt-2"><strong class="text-brand-900">BLESS</strong>: ${L("B")}uilding ${L("L")}eadership, ${L("E")}xcellence &amp; ${L("S")}teadfast ${L("S")}ervice.</p>
    </div>
    <section class="space-y-3">
      <h3 class="text-base font-bold text-brand-900 border-l-4 border-brand-800 pl-3">How it works</h3>
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
        ${step(1, "Choose your award", "General MOVs are added automatically.", "bg-blue-50 border-blue-200 text-blue-900")}
        ${step(2, "Put your MOVs in one Drive folder", "Name each file as listed, share the folder, paste its link, click Check files.", "bg-amber-50 border-amber-200 text-amber-900")}
        ${step(3, "Committee verifies", "Watch for the green Verified badge.", "bg-emerald-50 border-emerald-200 text-emerald-900")}
      </div>
      <p class="text-xs text-slate-500">Set Drive files to <strong class="text-slate-700">Anyone with the link can view</strong> so the committee can open them.</p>
    </section>
    <section class="space-y-3">
      <div class="flex flex-wrap items-baseline justify-between gap-2">
        <h3 class="text-base font-bold text-brand-900 border-l-4 border-depedGold-500 pl-3">${GUIDE_TITLE}</h3>
        <span class="text-[11px] font-bold uppercase tracking-widest text-amber-700 bg-amber-50 border border-amber-200 rounded-full px-2.5 py-0.5">Draft</span>
      </div>
      <p class="text-xs text-slate-500">Activity design and guidelines for the School Search for Best Teacher, Best Non-Teaching Personnel, and Best Class Adviser.</p>
      <div class="flex flex-wrap gap-1.5">
        ${GUIDE_SECTIONS.map((g) => `<button data-act="guide-go" data-id="${g.id}" class="text-xs font-semibold px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 border border-slate-200 hover:bg-blue-50 hover:border-blue-200 hover:text-blue-800">${g.title}</button>`).join("")}
      </div>
      <div class="divide-y divide-slate-200 border-y border-slate-200">
        ${GUIDE_SECTIONS.map((g, i) => `<details id="guide-${g.id}" class="group py-1" ${i === 0 ? "open" : ""}>
          <summary class="flex items-center justify-between gap-3 cursor-pointer list-none py-3 text-sm font-bold text-slate-900 hover:text-depedGold-600">${g.title}<i data-lucide="chevron-down" class="w-4 h-4 shrink-0 text-slate-400 transition-transform group-open:rotate-180"></i></summary>
          <div class="space-y-3 pb-5">${g.body}</div>
        </details>`).join("")}
      </div>
    </section>
  </div>`;
}

// ----- Awardee showcase (sign-in page; admins manage it) -----
const byOrder = (a, b) => (a.order ?? 0) - (b.order ?? 0) || String(a.name).localeCompare(String(b.name));
// Public list: real (non-demo) awardees only. Until there are some, illustrated samples show.
async function loadAwardees() {
  try {
    const snap = await getDocs(query(collection(db, "awardees"), where("demo", "==", false)));
    state.awardees = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort(byOrder);
  } catch (e) {
    state.awardees = [];
  }
  const el = document.getElementById("aw-show");
  if (el) { el.innerHTML = publicShowcase(); reveal(main); }
}
function showcaseSub(list) {
  const years = {};
  list.forEach((a) => { if (a.year) years[a.year] = (years[a.year] || 0) + 1; });
  const y = Object.keys(years).sort((a, b) => years[b] - years[a])[0];
  return `${y ? y + " · " : ""}Teaching and non-teaching personnel honored at the BLESS Awarding.`;
}
function publicShowcase() {
  if (state.awardees === null) return "";
  return state.awardees.length ? showcaseHTML(state.awardees, { sub: showcaseSub(state.awardees) }) : "";
}

function watchAwardees() {
  if (state.watches.aw) return;
  state.watches.aw = onSnapshot(query(collection(db, "awardees"), where("demo", "==", isDemoUser())), (snap) => {
    state.awAdmin = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort(byOrder);
    if (!isDemoUser()) state.awardees = state.awAdmin;
    if (state.tab === "showcase" && $("#modal").classList.contains("hidden")) render();
  }, (e) => toast(errorText(e), "error"));
}
function renderShowcaseAdmin() {
  watchAwardees();
  const list = state.awAdmin;
  const head = `<div class="flex flex-wrap items-start justify-between gap-4 mb-5">
      <div class="min-w-0"><h2 class="text-[1.6rem] font-bold tracking-tight leading-tight text-brand-950">Awardee showcase</h2>
        <p class="mt-1 text-[0.92rem] text-brand-600">Last year's awardees on the sign-in page. Photos show in grayscale; hovering reveals the colour photo.</p></div>
      <button data-act="aw-add" class="${btnDark}"><i data-lucide="plus" class="w-4 h-4"></i>Add awardee</button>
    </div>`;
  if (!list) { main.innerHTML = head + panel(empty("Loading…")); return; }
  const note = isDemoUser()
    ? `<p class="mb-4 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">Demo account: awardees you add here are seen only by demo accounts (in the preview below), not on the public sign-in page.</p>`
    : `<p class="mb-4 text-xs text-slate-500">Post a photo only with the awardee's consent (Data Privacy Act of 2012). Tip: a cut-out photo (PNG with a transparent background) looks best.</p>`;
  main.innerHTML = head + note + panel(panelHead("Awardees", `<span class="text-sm text-brand-500">${list.length ? list.length + " on the sign-in page" : "None yet: the section is hidden on the sign-in page"}</span>`) + (list.length
      ? table(["", "Awardee", "Line", "Order", ""], list.map((a, i) => `<tr>
          <td class="px-4 py-2.5 w-16"><img src="${esc(a.photo)}" alt="" class="w-11 h-11 rounded-full object-cover bg-[#fc5d3b]"></td>
          <td class="px-4 py-2.5"><div class="font-semibold text-slate-900">${esc(a.name)}</div><div class="text-xs text-slate-500">${esc(a.award)}${a.year ? " · " + esc(a.year) : ""}${a.photo2 ? " · hover photo" : ""}</div></td>
          <td class="px-4 py-2.5 text-xs text-slate-600">${esc(a.line)}</td>
          <td class="px-4 py-2.5 whitespace-nowrap">${i ? iconBtn("aw-up", a.id, "arrow-up", "Move up") : ""}${i < list.length - 1 ? iconBtn("aw-down", a.id, "arrow-down", "Move down") : ""}</td>
          <td class="px-4 py-2.5 text-right whitespace-nowrap">${iconBtn("aw-edit", a.id, "pencil", "Edit")}${iconBtn("aw-del", a.id, "trash-2", "Delete")}</td></tr>`))
      : empty("No awardees yet. Click Add awardee.")))
    + `<div class="mt-6"><div class="text-sm font-bold text-brand-950 mb-2">Preview <span class="font-normal text-brand-500">· hover a photo</span></div>
      ${list.length ? `<div class="aw-preview">${showcaseHTML(list, { sub: showcaseSub(list) })}</div>` : panel(empty("The section appears on the sign-in page once you add an awardee."))}</div>`;
}

const awDisc = (src, cut) => src
  ? `<img src="${esc(src)}" alt="" class="w-24 h-24 rounded-full object-cover ${cut ? "bg-[#fc5d3b]" : ""}">`
  : `<div class="w-24 h-24 rounded-full bg-slate-100 border border-dashed border-slate-300 flex items-center justify-center text-slate-400"><i data-lucide="image" class="w-6 h-6"></i></div>`;
function openAwardee(id) {
  const a = (state.awAdmin || []).find((x) => x.id === id) || {};
  state.awDraft = { id: a.id || "", photo: a.photo || "", cutout: !!a.cutout, photo2: a.photo2 || "", cutout2: !!a.cutout2 };
  openModal(`${modalHead(a.id ? "Edit awardee" : "Add awardee", "Shown on the sign-in page.")}
    <div class="p-6 space-y-3">
      ${field("aw-name", "Name", "text", `value="${esc(a.name || "")}" maxlength="120" placeholder="e.g. Juan Dela Cruz"`)}
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>${lbl("aw-award", "Award")}<input id="aw-award" list="aw-awards" value="${esc(a.award || "")}" maxlength="120" class="w-full ${inputCls}" placeholder="Best Teacher">
          <datalist id="aw-awards">${AWARD_NAMES.map((n) => `<option value="${esc(n)}">`).join("")}</datalist></div>
        ${field("aw-year", "School year", "text", `value="${esc(a.year ?? "SY 2025–2026")}" maxlength="40"`)}
      </div>
      ${field("aw-line", 'Short line <span class="font-normal text-slate-400">(optional)</span>', "text", `value="${esc(a.line || "")}" maxlength="90" placeholder="e.g. Action research, robotics club, early mornings."`)}
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
        <div class="flex items-center gap-3"><div id="aw-p1">${awDisc(state.awDraft.photo, state.awDraft.cutout)}</div>
          <div class="min-w-0"><div class="text-xs font-semibold text-slate-700">Photo</div><div class="text-[11px] text-slate-500 mb-1.5">Shown in grayscale</div>
            <label class="${btnLight} !px-3 !py-1.5 !text-xs cursor-pointer">Choose…<input id="aw-file1" data-act="aw-file" data-n="1" type="file" accept="image/*" class="hidden"></label></div></div>
        <div class="flex items-center gap-3"><div id="aw-p2">${awDisc(state.awDraft.photo2, state.awDraft.cutout2)}</div>
          <div class="min-w-0"><div class="text-xs font-semibold text-slate-700">Hover photo <span class="font-normal text-slate-400">(optional)</span></div><div class="text-[11px] text-slate-500 mb-1.5">Colour; empty = same photo in colour</div>
            <label class="${btnLight} !px-3 !py-1.5 !text-xs cursor-pointer">Choose…<input id="aw-file2" data-act="aw-file" data-n="2" type="file" accept="image/*" class="hidden"></label>
            <button type="button" data-act="aw-clear2" class="ml-1 text-[11px] font-semibold text-slate-500 hover:text-red-700 ${state.awDraft.photo2 ? "" : "hidden"}">Remove</button></div></div>
      </div>
      <label class="flex items-start gap-2 pt-2"><input id="aw-consent" type="checkbox" ${a.id ? "checked" : ""} class="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600">
        <span class="text-xs text-slate-700">The awardee agreed to have this photo posted on the portal's public sign-in page (Data Privacy Act of 2012).</span></label>
    </div>
    <div class="bg-slate-50 px-6 py-3.5 border-t border-slate-200 flex justify-end gap-2">
      <button data-close class="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900">Cancel</button>
      <button data-act="aw-save" class="${btnDark}">Save</button>
    </div>`);
}
async function awFile(input) {
  const n = input.dataset.n;
  try {
    const { data, cutout } = await resizePhoto(input.files[0]);
    if (n === "1") Object.assign(state.awDraft, { photo: data, cutout });
    else Object.assign(state.awDraft, { photo2: data, cutout2: cutout });
    $("#aw-p" + n).innerHTML = awDisc(data, cutout);
    if (n === "2") $("[data-act=aw-clear2]").classList.remove("hidden");
  } catch (e) {
    toast(e.message, "error");
  }
  input.value = "";
}
async function saveAwardee() {
  const d = state.awDraft;
  const name = val("aw-name"), award = val("aw-award");
  if (!name || !award) return toast("Enter the name and the award.", "warn");
  if (!d.photo) return toast("Choose a photo.", "warn");
  if (!$("#aw-consent").checked) return toast("Confirm the awardee's consent first.", "warn");
  const list = state.awAdmin || [];
  const data = { name, award, year: val("aw-year").slice(0, 40), line: val("aw-line").slice(0, 160), photo: d.photo, photo2: d.photo2 || "",
    cutout: !!d.cutout, cutout2: !!(d.photo2 && d.cutout2), consent: true, demo: isDemoUser(), by: state.user.email, updatedAt: serverTimestamp() };
  try {
    if (d.id) await updateDoc(doc(db, "awardees", d.id), data);
    else await setDoc(doc(collection(db, "awardees")), { ...data, order: list.length ? Math.max(...list.map((x) => x.order || 0)) + 1 : 0, createdAt: serverTimestamp() });
    closeModal();
    toast(d.id ? "Awardee updated." : "Awardee added.");
    render();
  } catch (e) {
    toast(errorText(e), "error");
  }
}
async function moveAwardee(id, step) {
  const list = state.awAdmin || [];
  const i = list.findIndex((x) => x.id === id), j = i + step;
  if (i < 0 || j < 0 || j >= list.length) return;
  // Renumber everything so equal or missing orders can't get stuck.
  const next = list.slice();
  [next[i], next[j]] = [next[j], next[i]];
  try {
    const b = writeBatch(db);
    next.forEach((a, k) => { if (a.order !== k) b.update(doc(db, "awardees", a.id), { order: k, updatedAt: serverTimestamp() }); });
    await b.commit();
  } catch (e) {
    toast(errorText(e), "error");
  }
}
// ---------- Events ----------

// ---------- Uploaded records (admins): photos of the paper monitoring sheets + the results typed from them ----------
// records/{id}       { kind: "ilaw" | "clean", title, term, weeks | ratedWeeks + period, rows, notes, sigs, photos, by, updatedAt }
// recordPhotos/{id}  { recordId, photo (JPEG data URL), by, createdAt }   One per photo (a Firestore document holds up to 1 MB).
const REC_KINDS = [
  ["ilaw", "DLL-ILAW submissions", "notebook-pen"],
  ["clean", "Cleanest classroom", "sparkles"],
  ["watch", "WATCH attendance", "clock"]
];
const ILAW_DEPTS = ["English", "Filipino", "Mathematics", "Science", "Araling Panlipunan", "MAPEH", "TLE", "Values Education", "SHS Grade 11", "SHS Grade 12"];
const DEFAULT_SIGS = [
  { role: "Prepared by", name: "", title: "Coordinator" },
  { role: "Checked by", name: "EMELI P. INFIESTO", title: "JHS Academic Head" },
  { role: "Reviewed by", name: "MICHAEL S. RUBINO", title: "Assistant to the School Principal" },
  { role: "Noted by", name: "BEHNJO S. MARTIN", title: "School Principal" }
];
const CELL_CLS = { ontime: "bg-emerald-50 border-emerald-300", late: "bg-amber-50 border-amber-300", nodate: "bg-slate-100 border-slate-300", none: "bg-white border-slate-300" };

function watchRecords() {
  if (state.watches.records) return;
  watch("records", query(collection(db, "records"), ...demoOnly()), (d) => { state.records = d; });
}
const recList = (kind) => Object.values(state.records || {}).filter((r) => r.kind === kind)
  .sort((a, b) => (tsDate(b.updatedAt) || 0) - (tsDate(a.updatedAt) || 0));
const recPeriod = (r) => (r.kind === "ilaw"
  ? (r.weeks && r.weeks.length ? `${fmtDay(r.weeks[0], { month: "short", day: "numeric" })} – ${fmtDay(addDays(r.weeks[r.weeks.length - 1], 4))} · ${r.weeks.length} week${r.weeks.length === 1 ? "" : "s"}` : "No weeks yet")
  : `${r.period || "—"} · ${r.ratedWeeks || "?"} rated weeks`);

function newRecord(kind) {
  const id = doc(collection(db, "records")).id;
  const base = { id, kind, isNew: true, notes: "", sigs: DEFAULT_SIGS.map((s) => ({ ...s })), photos: 0 };
  state.recEdit = kind === "ilaw"
    ? { ...base, title: "", term: "Term 1", weeks: mondays(mondayOf(todayIso()), 10), rows: [{ name: "", grade: "", cells: [] }] }
    : { ...base, title: "Cleanest Classroom", period: "", ratedWeeks: 12, rows: [] };
  if (kind === "clean") fillSections(true);
  state.recPhotos = {}; state.recDirty = false; state.recReading = false;
  render();
}
async function openRecord(id) {
  const r = state.records[id];
  if (!r) return;
  state.recEdit = JSON.parse(JSON.stringify({ ...r, updatedAt: null }));
  state.recDirty = false; state.recReading = false;
  state.recPhotos = {};
  render();
  try {
    const snap = await getDocs(query(collection(db, "recordPhotos"), ...demoOnly(where("recordId", "==", id))));
    snap.forEach((d) => { state.recPhotos[d.id] = { id: d.id, ...d.data() }; });
    render();
  } catch (e) { toast(errorText(e), "error"); }
}
function closeRecord() {
  const r = state.recEdit;
  if (r && state.recDirty && !confirm("You have unsaved changes on this sheet. Leave without saving?")) return;
  // A new sheet that was never saved: its photos go too.
  if (r && r.isNew && !state.records[r.id]) Object.keys(state.recPhotos || {}).forEach((pid) => deleteDoc(doc(db, "recordPhotos", pid)).catch(() => undefined));
  state.recEdit = null; state.recPhotos = {}; state.recDirty = false;
  render();
}
function recTouch() {
  state.recDirty = true;
  const b = $("#rec-save");
  if (b) { b.disabled = false; b.classList.remove("opacity-40"); b.innerHTML = `<i data-lucide="save" class="w-4 h-4"></i>Save changes`; icons(); }
}

async function saveRecord() {
  const r = state.recEdit;
  if (!r) return;
  if (!String(r.title || "").trim()) return toast(r.kind === "ilaw" ? "Choose the department first." : "Write a title first.", "warn");
  const clean = (s, n) => String(s ?? "").trim().slice(0, n);
  const data = {
    kind: r.kind, title: clean(r.title, 120), notes: clean(r.notes, 3000),
    sigs: (r.sigs || []).slice(0, 6).map((s) => ({ role: clean(s.role, 40), name: clean(s.name, 120), title: clean(s.title, 120) })),
    photos: Object.keys(state.recPhotos || {}).length, by: state.user.email, updatedAt: serverTimestamp(), ...demoMark()
  };
  if (r.kind === "ilaw") {
    data.term = clean(r.term, 80);
    data.weeks = (r.weeks || []).filter(isDay).slice(0, 30);
    data.rows = (r.rows || []).filter((x) => clean(x.name, 120)).slice(0, 80)
      .map((x) => ({ name: clean(x.name, 120), grade: clean(x.grade, 20), cells: data.weeks.map((_, i) => clean((x.cells || [])[i], 30)) }));
  } else {
    data.period = clean(r.period, 120);
    data.ratedWeeks = Math.max(1, Math.min(60, Number(r.ratedWeeks) || 1));
    data.rows = (r.rows || []).filter((x) => clean(x.section, 80)).slice(0, 120)
      .map((x) => ({ grade: GRADES.includes(String(x.grade)) ? String(x.grade) : "7", section: clean(x.section, 80), adviser: clean(x.adviser, 120), points: clean(x.points, 12) }));
  }
  try {
    await setDoc(doc(db, "records", r.id), data);
    r.isNew = false; state.recDirty = false;
    toast("Saved.");
    render();
  } catch (e) { toast(errorText(e), "error"); }
}
async function deleteRecord(id) {
  try {
    const snap = await getDocs(query(collection(db, "recordPhotos"), ...demoOnly(where("recordId", "==", id))));
    const b = writeBatch(db);
    snap.forEach((d) => b.delete(d.ref));
    b.delete(doc(db, "records", id));
    await b.commit();
    closeModal(); toast("Sheet deleted."); render();
  } catch (e) { toast(errorText(e), "error"); }
}
async function addRecordPhotos(input) {
  const r = state.recEdit;
  const files = Array.from(input.files || []);
  input.value = "";
  if (!r || !files.length) return;
  for (const f of files) {
    try {
      toast(`Uploading ${f.name}…`);
      const photo = await shrinkPhoto(f);
      const ref = doc(collection(db, "recordPhotos"));
      await setDoc(ref, { recordId: r.id, photo, by: state.user.email, createdAt: serverTimestamp(), ...demoMark() });
      state.recPhotos[ref.id] = { id: ref.id, recordId: r.id, photo };
      // Keep the photo count on a saved sheet right.
      if (state.records[r.id]) await updateDoc(doc(db, "records", r.id), { photos: Object.keys(state.recPhotos).length, updatedAt: serverTimestamp() });
    } catch (e) { toast(e.message || errorText(e), "error"); }
  }
  render();
  if (state.recEdit === r && recEmpty(r)) readRecordWithAI(true);
  else toast("Photo saved. Click Read with AI to fill the sheet from the photos.");
}
async function removeRecordPhoto(pid) {
  if (!confirm("Remove this photo?")) return;
  try {
    await deleteDoc(doc(db, "recordPhotos", pid));
    delete state.recPhotos[pid];
    const r = state.recEdit;
    if (r && state.records[r.id]) await updateDoc(doc(db, "records", r.id), { photos: Object.keys(state.recPhotos).length, updatedAt: serverTimestamp() });
    render();
  } catch (e) { toast(errorText(e), "error"); }
}
// Choose photos with a file box that is not part of the page (the page redraws on live updates and would lose it).
function pickPhotos(then) {
  const inp = document.createElement("input");
  inp.type = "file"; inp.accept = "image/*"; inp.multiple = true;
  inp.addEventListener("change", () => { if (inp.files && inp.files.length) then(inp); });
  inp.click();
}
// One step: choose the photo(s) → a new sheet is made → the photos are saved → the AI reads them.
function uploadNewSheet(kind) {
  if (state.recEdit && state.recDirty && !confirm("You have unsaved changes on the open sheet. Leave it without saving?")) return;
  pickPhotos((inp) => {
    state.tab = "records"; state.recKind = kind;
    newRecord(kind);
    addRecordPhotos(inp);
  });
}

// ----- AI reading of the photos (School Hub server → Claude; the API key stays on the server) -----
const READER_URL = "https://school-hub-ten-orcin.vercel.app/api/bless-read";
const READ_MAX = 4; // photos per reading (request size limit)
const recEmpty = (r) => !(r.rows || []).some((x) => String(r.kind === "ilaw" ? x.name : x.points ?? "").trim());
function deptOf(t) {
  const s = String(t || "").toLowerCase();
  const map = [[/english/, "English"], [/filipino/, "Filipino"], [/math/, "Mathematics"], [/science/, "Science"], [/araling|\bap\b|panlipunan/, "Araling Panlipunan"],
    [/mapeh/, "MAPEH"], [/\btle\b|technology|livelihood/, "TLE"], [/values|\besp\b/, "Values Education"], [/grade\s*11/, "SHS Grade 11"], [/grade\s*12/, "SHS Grade 12"]];
  return (map.find(([re]) => re.test(s)) || [])[1] || "";
}
async function readRecordWithAI(auto) {
  const r = state.recEdit;
  const photos = Object.values(state.recPhotos || {});
  if (!r || !photos.length) return toast("Upload a photo of the sheet first.", "warn");
  if (!auto && !recEmpty(r) && !confirm("Replace what is on this sheet with what the AI reads from the photos?")) return;
  if (photos.length > READ_MAX) toast(`Reading the first ${READ_MAX} photos.`, "warn");
  state.recReading = true; render();
  try {
    const token = await auth.currentUser.getIdToken();
    const res = await fetch(READER_URL, {
      method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ kind: r.kind, files: photos.slice(0, READ_MAX).map((p) => ({ mime: "image/jpeg", b64: String(p.photo).split(",")[1] || "" })) })
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || !j.sheet) throw new Error(j.error || `The reader answered ${res.status}.`);
    if (state.recEdit !== r) { state.recReading = false; return; } // closed meanwhile
    const sh = j.sheet;
    if (r.kind === "ilaw") {
      const weeks = [...new Set((sh.weeks || []).filter(isDay).map(mondayOf))];
      const idx = (sh.weeks || []).map((w) => (isDay(w) ? weeks.indexOf(mondayOf(w)) : -1));
      if (weeks.length) r.weeks = weeks;
      r.rows = (sh.rows || []).filter((x) => String(x.name || "").trim()).map((x) => {
        const cells = r.weeks.map(() => "");
        (x.cells || []).forEach((c, i) => { const k = idx[i]; if (k >= 0 && !cells[k]) cells[k] = String(c || "").trim(); });
        return { name: String(x.name).trim(), grade: String(x.grade || "").trim(), cells };
      });
      r.title = deptOf(sh.title) || r.title;
      if (sh.term) r.term = String(sh.term).slice(0, 80);
    } else {
      r.rows = (sh.rows || []).filter((x) => String(x.section || "").trim()).map((x) => ({ grade: String(x.grade), section: String(x.section).trim(), adviser: String(x.adviser || "").trim(), points: String(x.points ?? "") }));
      if (sh.title && !r.title) r.title = String(sh.title).slice(0, 120);
      if (sh.period) r.period = String(sh.period).slice(0, 120);
      if (Number(sh.ratedWeeks) > 0) r.ratedWeeks = Number(sh.ratedWeeks);
    }
    if (String(sh.notes || "").trim()) r.notes = [String(r.notes || "").trim(), `Checked by AI: ${String(sh.notes).trim()}`].filter(Boolean).join("\n\n").slice(0, 3000);
    state.recDirty = true;
    state.recReading = false;
    if (String(r.title || "").trim()) await saveRecord(); else render();
    toast(String(r.title || "").trim()
      ? "Read and saved. Check the entries against the photo, then Print report."
      : "Read. Choose the department, check the entries, then Save.", "ok");
  } catch (e) {
    state.recReading = false; render();
    toast(e.message || "The photos could not be read.", "error");
  }
}
function openRecordPhoto(pid) {
  const p = state.recPhotos[pid];
  if (!p) return;
  const w = window.open("", "_blank");
  if (!w) return toast("Allow pop-ups to open the photo.", "warn");
  w.document.write(`<!DOCTYPE html><title>Monitoring sheet photo</title><body style="margin:0;background:#111;display:grid;place-items:center"><img src="${p.photo}" style="max-width:100%;height:auto"></body>`);
  w.document.close();
}
// Cleanest classroom: one empty row per section on the list (Monitoring → AOR sections), per grade level.
function fillSections(quiet) {
  const r = state.recEdit;
  if (!r || r.kind !== "clean") return;
  const have = new Set(r.rows.map((x) => `${x.grade}|${x.section.toLowerCase()}`));
  let n = 0;
  for (const g of GRADES) for (const s of sectionsOf(g)) {
    if (have.has(`${g}|${String(s).toLowerCase()}`)) continue;
    r.rows.push({ grade: g, section: String(s), adviser: "", points: "" }); n++;
  }
  if (!quiet) { if (n) recTouch(); toast(n ? `${n} section${n === 1 ? "" : "s"} added from the list.` : "Every section on the list is already here.", n ? "ok" : "warn"); render(); }
}

function renderRecords() {
  watchRecords();
  if (state.recEdit) return (main.innerHTML = state.recEdit.kind === "ilaw" ? recIlawEditor() : recCleanEditor());
  const kind = state.recKind || "ilaw";
  const tabs = REC_KINDS.map(([k, t, icon]) => `<button data-act="rec-kind" data-kind="${k}" class="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-sm font-semibold border transition-colors ${kind === k ? "bg-brand-50 text-brand-950 border-black/20 shadow-sm" : "text-brand-600 border-transparent hover:bg-brand-100 hover:text-brand-950"}"><i data-lucide="${icon}" class="w-4 h-4"></i>${t}</button>`).join("");
  let body;
  if (kind === "watch") {
    body = panel(empty(`The WATCH attendance sheet (We Advocate Time Consciousness and Honesty) is set up once a photo of the sheet is shared. Until then, attendance stays under Monitoring → Attendance.`));
  } else {
    const list = recList(kind);
    body = `<div class="flex flex-wrap gap-2 mb-4">
        <button data-act="rec-upload" data-kind="${kind}" class="${btnDark} !text-base !px-5 !py-3"><i data-lucide="camera" class="w-5 h-5"></i>Upload photo of ${kind === "ilaw" ? "a DLL-ILAW sheet" : "a cleanest classroom sheet"}</button>
        <button data-act="rec-new" data-kind="${kind}" class="${btnLight}"><i data-lucide="pencil" class="w-4 h-4"></i>Type a sheet instead</button>
        ${kind === "ilaw" && list.length ? `<button data-act="rec-summary" class="${btnLight}"><i data-lucide="printer" class="w-4 h-4"></i>All departments: top teachers</button>` : ""}
      </div>
      ${panel(panelHead(`${kind === "ilaw" ? "DLL-ILAW submission sheets" : "Cleanest classroom sheets"} · ${list.length}`) + (list.length
        ? table(["Sheet", "Period", "Entries", "Photos", ""], list.map((r) => `<tr>
            <td class="px-4 py-3"><button data-act="rec-open" data-id="${esc(r.id)}" class="font-semibold text-slate-900 hover:underline text-left">${esc(r.title)}${r.term ? ` <span class="font-normal text-slate-500">· ${esc(r.term)}</span>` : ""}</button>
              <div class="text-xs text-slate-500">Saved ${fmtWhen(tsDate(r.updatedAt)) || "just now"}</div></td>
            <td class="px-4 py-3 text-xs text-slate-600">${esc(recPeriod(r))}</td>
            <td class="px-4 py-3 text-sm">${(r.rows || []).length} ${kind === "ilaw" ? "teachers" : "sections"}</td>
            <td class="px-4 py-3 text-sm">${r.photos || 0}</td>
            <td class="px-4 py-3 whitespace-nowrap text-right">
              <button data-act="rec-open" data-id="${esc(r.id)}" class="${btnLight}"><i data-lucide="pencil" class="w-4 h-4"></i>Open</button>
              <button data-act="rec-print" data-id="${esc(r.id)}" class="${btnLight}"><i data-lucide="printer" class="w-4 h-4"></i>Report</button>
              <button data-act="rec-del" data-id="${esc(r.id)}" title="Delete" class="p-1.5 rounded-md text-red-500 hover:text-red-700 hover:bg-red-50 transition"><i data-lucide="trash-2" class="w-4 h-4"></i></button>
            </td></tr>`))
        : empty(`No sheets yet. Click <b>Upload photo</b> above and choose the photo(s) of the paper sheet; the AI fills in the results and the report is ready to print.`)))}`;
  }
  main.innerHTML = `${pageHead("Uploaded records", "upload", "Upload the photo of a paper monitoring sheet: the AI reads it and the report is made for you")}
    <div class="flex flex-wrap gap-2 mb-5">${tabs}</div>${body}`;
}

// ----- Reports: every report made from the uploaded sheets, in one place -----
function renderUpReports() {
  watchRecords();
  const ilaw = recList("ilaw").slice().sort((a, b) => String(a.title).localeCompare(String(b.title)));
  const clean = recList("clean");
  const rows = (list, what) => list.length
    ? table(["Report", "Period", "Entries", ""], list.map((r) => `<tr>
        <td class="px-4 py-3"><div class="font-semibold text-slate-900">${esc(r.title)}${r.term ? ` <span class="font-normal text-slate-500">· ${esc(r.term)}</span>` : ""}</div>
          <div class="text-xs text-slate-500">Saved ${fmtWhen(tsDate(r.updatedAt)) || "just now"} · ${r.photos || 0} photo${r.photos === 1 ? "" : "s"}</div></td>
        <td class="px-4 py-3 text-xs text-slate-600">${esc(recPeriod(r))}</td>
        <td class="px-4 py-3 text-sm">${(r.rows || []).length} ${what}</td>
        <td class="px-4 py-3 text-right whitespace-nowrap"><button data-act="rec-print" data-id="${esc(r.id)}" class="${btnDark}"><i data-lucide="printer" class="w-4 h-4"></i>Open report</button></td></tr>`))
    : empty("No sheet uploaded yet.");
  main.innerHTML = `${pageHead("Reports", "printer", "Reports made from the uploaded monitoring sheets. Each opens in a new tab, ready to print or save as PDF.")}
    <div class="grid sm:grid-cols-2 gap-3 mb-5">
      <div class="bg-brand-50 rounded-[10px] border border-black/10 shadow-sm p-4 flex flex-col gap-2">
        <div class="flex items-center gap-2"><i data-lucide="trophy" class="w-5 h-5 text-depedGold-500"></i><h4 class="font-bold text-brand-950">DLL-ILAW: all departments</h4></div>
        <p class="text-xs text-slate-600">The top three teachers of every department, from all DLL-ILAW sheets.</p>
        <button data-act="rec-summary" ${ilaw.length ? "" : "disabled"} class="mt-auto ${btnDark} ${ilaw.length ? "" : "opacity-40 cursor-not-allowed"}"><i data-lucide="printer" class="w-4 h-4"></i>Open report</button></div>
      <div class="bg-brand-50 rounded-[10px] border border-black/10 shadow-sm p-4 flex flex-col gap-2">
        <div class="flex items-center gap-2"><i data-lucide="file-badge" class="w-5 h-5 text-depedGold-500"></i><h4 class="font-bold text-brand-950">Awards and certificates</h4></div>
        <p class="text-xs text-slate-600">Best Teaching and Non-Teaching Personnel, Perfect Attendance and Best Adviser, from the scores.</p>
        <button data-act="tab" data-tab="certs" class="mt-auto ${btnLight}"><i data-lucide="arrow-right" class="w-4 h-4"></i>Go to Certificates</button></div>
    </div>
    ${panel(panelHead(`DLL-ILAW submission reports · ${ilaw.length}`) + rows(ilaw, "teachers"))}
    <div class="mt-5">${panel(panelHead(`Cleanest classroom reports · ${clean.length}`) + rows(clean, "sections"))}</div>`;
}

// Shared top of both editors: back, save, report, photos, signatories, notes.
function recTop(r, what) {
  const saved = !!state.records[r.id];
  return `<div class="flex flex-wrap items-center gap-2 mb-4">
      <button data-act="rec-close" class="${btnLight}"><i data-lucide="arrow-left" class="w-4 h-4"></i>All sheets</button>
      <span class="flex-1"></span>
      <button id="rec-save" data-act="rec-save" ${state.recDirty || !saved ? "" : "disabled"} class="${btnDark} ${state.recDirty || !saved ? "" : "opacity-40"}"><i data-lucide="save" class="w-4 h-4"></i>${saved ? (state.recDirty ? "Save changes" : "Saved") : "Save sheet"}</button>
      <button data-act="rec-print" data-id="${esc(r.id)}" class="${btnLight}"><i data-lucide="printer" class="w-4 h-4"></i>Print report</button>
    </div>
    ${state.recReading ? `<div class="mb-3 text-sm text-blue-900 bg-blue-50 border border-blue-200 rounded-[10px] px-4 py-3 flex items-center gap-2"><i data-lucide="loader" class="w-4 h-4 animate-spin"></i>Reading the photos with AI… this takes about a minute. Keep this page open.</div>` : ""}
    ${panel(`${panelHead(`Photos of the ${what}`, `<div class="flex gap-2">
        ${Object.keys(state.recPhotos || {}).length ? `<button data-act="rec-ai" ${state.recReading ? "disabled" : ""} class="${btnDark} ${state.recReading ? "opacity-50" : ""}"><i data-lucide="sparkles" class="w-4 h-4"></i>${state.recReading ? "Reading…" : "Read with AI"}</button>` : ""}
        <button data-act="rec-add-photo" class="${btnLight}"><i data-lucide="camera" class="w-4 h-4"></i>Upload photo</button></div>`)}
      <div class="px-5 pb-4 flex flex-wrap gap-3">${Object.values(state.recPhotos || {}).map((p) => `<div class="relative">
          <button data-act="rec-photo-open" data-id="${esc(p.id)}" title="Open the photo"><img src="${p.photo}" alt="Monitoring sheet photo" class="h-28 w-auto rounded-lg border border-slate-300 object-cover"></button>
          <button data-act="rec-photo-del" data-id="${esc(p.id)}" title="Remove" class="absolute -top-2 -right-2 bg-white rounded-full border border-slate-300 p-1 text-red-600 hover:bg-red-50"><i data-lucide="x" class="w-3.5 h-3.5"></i></button></div>`).join("")
        || `<p class="text-sm text-slate-500">No photo yet. Take a clear, straight photo of the whole sheet and upload it: the AI reads it, fills in the sheet and saves it, and the report is ready to print. Check the entries against the photo. The photo is kept with the results as proof.</p>`}</div>`)}`;
}
function recBottom(r) {
  return `<div class="grid lg:grid-cols-2 gap-4 mt-5">
    ${panel(`${panelHead("Notes on the report")}<div class="px-5 pb-5"><textarea id="rec-notes" data-act="rec-field" data-k="notes" rows="4" maxlength="3000" placeholder="For example: Week 1 was the opening block and is not counted." class="w-full ${inputCls}">${esc(r.notes || "")}</textarea></div>`)}
    ${panel(`${panelHead("Signatories")}<div class="px-5 pb-5 space-y-2">${(r.sigs || []).map((s, i) => `<div class="grid grid-cols-[6.5rem_1fr_1fr] gap-2 items-center">
        <span class="text-xs font-semibold text-slate-600">${esc(s.role)}</span>
        <input id="rec-sn-${i}" data-act="rec-sig" data-i="${i}" data-k="name" value="${esc(s.name)}" placeholder="Name" maxlength="120" class="${inputCls}">
        <input id="rec-st-${i}" data-act="rec-sig" data-i="${i}" data-k="title" value="${esc(s.title)}" placeholder="Position" maxlength="120" class="${inputCls}"></div>`).join("")}</div>`)}
  </div>`;
}

function ilawSummaryHtml(r) {
  const rows = scoreIlaw(r);
  if (!rows.length) return empty("Type the teachers' names and dates to see the ranking.");
  return table(["Rank", "Teacher", "Submitted", "On time", "Late", "Days late", "No date", "Missing"], rows.map((x) => `<tr>
    <td class="px-4 py-2 font-bold">${x.rank}</td><td class="px-4 py-2">${esc(x.name)}${x.grade ? ` <span class="text-xs text-slate-500">(Gr. ${esc(x.grade)})</span>` : ""}</td>
    <td class="px-4 py-2">${x.submitted} / ${(r.weeks || []).length}</td><td class="px-4 py-2 text-emerald-700 font-semibold">${x.ontime}</td>
    <td class="px-4 py-2 text-amber-700">${x.late}</td><td class="px-4 py-2">${x.daysLate}</td><td class="px-4 py-2">${x.nodate}</td><td class="px-4 py-2 text-red-700">${x.missing}</td></tr>`));
}
function recIlawEditor() {
  const r = state.recEdit;
  const weeks = r.weeks || [];
  const names = Object.values(state.personnel || {}).filter((x) => x.type === "teaching").map((x) => x.name).sort();
  const cellInput = (row, i, w) => {
    const v = (r.rows[row].cells || [])[i] || "";
    const k = readCell(v, w).kind;
    return `<td class="px-1 py-1"><input id="rc-${row}-${i}" data-act="rec-cell" data-row="${row}" data-i="${i}" value="${esc(v)}" maxlength="30" placeholder="m/d" title="Date submitted (e.g. 6/15). ✓ = signed, no date. Blank = none."
      class="w-[4.6rem] text-xs text-center px-1.5 py-1.5 rounded-md border ${CELL_CLS[k]} focus:ring-1 focus:ring-blue-500"></td>`;
  };
  return `${pageHead(r.title ? `${esc(r.title)} · DLL-ILAW` : "New DLL-ILAW sheet", "notebook-pen", "Type the date each teacher submitted, week by week, exactly as written on the sheet")}
    ${recTop(r, "monitoring sheet")}
    <div class="mt-5">${panel(`${panelHead("The sheet")}
      <div class="px-5 pb-4 grid sm:grid-cols-4 gap-3">
        <div>${lbl("rec-title", "Department")}<input id="rec-title" list="rec-depts" data-act="rec-field" data-k="title" value="${esc(r.title)}" maxlength="120" placeholder="e.g. English" class="w-full ${inputCls}">
          <datalist id="rec-depts">${ILAW_DEPTS.map((d) => `<option value="${esc(d)}">`).join("")}</datalist></div>
        <div>${lbl("rec-term", "Term")}<input id="rec-term" data-act="rec-field" data-k="term" value="${esc(r.term || "")}" maxlength="80" placeholder="Term 1" class="w-full ${inputCls}"></div>
        <div>${lbl("rec-first", "Week 1 starts")}<input id="rec-first" type="date" data-act="rec-first" value="${esc(weeks[0] || "")}" class="w-full ${inputCls}"></div>
        <div>${lbl("rec-count", "Number of weeks")}<input id="rec-count" type="number" min="1" max="30" data-act="rec-count" value="${weeks.length}" class="w-full ${inputCls}"></div>
      </div>
      <p class="px-5 pb-3 text-xs text-slate-500">Each week's date is its Monday, the deadline. Skip a term break by changing a week's date in the table header. In a cell type the date written (<b>6/15</b>), <b>✓</b> if it is signed with no date, or leave it blank if nothing was submitted.</p>
      <div class="overflow-x-auto px-3 pb-4"><table class="text-sm"><thead><tr class="text-[11px] uppercase text-slate-500">
        <th class="text-left px-2 py-1.5">Teacher</th><th class="text-left px-1 py-1.5">Grade</th>
        ${weeks.map((w, i) => `<th class="px-1 py-1.5"><div>Wk ${i + 1}</div><input id="rw-${i}" type="date" data-act="rec-week" data-i="${i}" value="${w}" title="Monday of week ${i + 1}" class="w-[7.2rem] text-[11px] px-1 py-1 rounded border border-slate-300 normal-case"></th>`).join("")}
        <th></th></tr></thead>
        <tbody>${r.rows.map((row, ri) => `<tr>
          <td class="px-2 py-1"><input id="rn-${ri}" list="rec-names" data-act="rec-row" data-row="${ri}" data-k="name" value="${esc(row.name)}" maxlength="120" placeholder="Name of teacher" class="w-56 text-sm px-2 py-1.5 rounded-md border border-slate-300"></td>
          <td class="px-1 py-1"><input id="rg-${ri}" data-act="rec-row" data-row="${ri}" data-k="grade" value="${esc(row.grade || "")}" maxlength="20" placeholder="7" class="w-14 text-sm px-2 py-1.5 rounded-md border border-slate-300"></td>
          ${weeks.map((w, i) => cellInput(ri, i, w)).join("")}
          <td class="px-1"><button data-act="rec-row-del" data-row="${ri}" title="Remove this teacher" class="p-1.5 rounded-md text-red-500 hover:bg-red-50"><i data-lucide="x" class="w-4 h-4"></i></button></td></tr>`).join("")}</tbody></table>
        <datalist id="rec-names">${names.map((n) => `<option value="${esc(n)}">`).join("")}</datalist>
        <button data-act="rec-row-add" class="${btnLight} mt-3 ml-2"><i data-lucide="plus" class="w-4 h-4"></i>Add teacher</button>
        <span class="ml-3 text-xs text-slate-500"><span class="inline-block w-3 h-3 rounded-sm bg-emerald-100 border border-emerald-300 align-middle"></span> on time
          <span class="inline-block w-3 h-3 rounded-sm bg-amber-100 border border-amber-300 align-middle ml-2"></span> late
          <span class="inline-block w-3 h-3 rounded-sm bg-slate-200 border border-slate-300 align-middle ml-2"></span> signed, no date</span>
      </div>`)}</div>
    <div class="mt-5">${panel(`${panelHead("Ranking (updates as you type)")}<div id="rec-summary">${ilawSummaryHtml(r)}</div>`)}</div>
    ${recBottom(r)}`;
}

function recCleanEditor() {
  const r = state.recEdit;
  const res = rankClean(r);
  const rankOf = new Map(res.grades.flatMap((g) => g.list.map((x) => [`${x.grade}|${x.section}`, x])));
  return `${pageHead("Cleanest classroom", "sparkles", "Type each section's total points for the period, grade by grade")}
    ${recTop(r, "ranking sheet")}
    <div class="mt-5">${panel(`${panelHead("The sheet")}
      <div class="px-5 pb-4 grid sm:grid-cols-3 gap-3">
        <div>${lbl("rec-title", "Title")}<input id="rec-title" data-act="rec-field" data-k="title" value="${esc(r.title)}" maxlength="120" class="w-full ${inputCls}"></div>
        <div>${lbl("rec-period", "Period")}<input id="rec-period" data-act="rec-field" data-k="period" value="${esc(r.period || "")}" maxlength="120" placeholder="June 29 – September 25, 2026" class="w-full ${inputCls}"></div>
        <div>${lbl("rec-weeks", "Rated weeks")}<input id="rec-weeks" type="number" min="1" max="60" data-act="rec-field" data-k="ratedWeeks" value="${esc(r.ratedWeeks)}" class="w-full ${inputCls}"></div>
      </div>
      <div class="px-5 pb-4"><button data-act="rec-fill" class="${btnLight}"><i data-lucide="list-plus" class="w-4 h-4"></i>Add the sections from the list</button>
        <span class="ml-2 text-xs text-slate-500">Weekly average = total ÷ rated weeks. Sections are ranked by total points within their grade level.</span></div>`)}</div>
    <div class="grid lg:grid-cols-2 gap-4 mt-5">${GRADES.map((g) => {
      const rows = r.rows.map((x, i) => [x, i]).filter(([x]) => String(x.grade) === g);
      return panel(`${panelHead(`Grade ${g}`, `<button data-act="rec-sec-add" data-grade="${g}" class="${btnLight}"><i data-lucide="plus" class="w-4 h-4"></i>Section</button>`)}
        ${rows.length ? `<div class="px-3 pb-3"><table class="w-full text-sm"><thead><tr class="text-[11px] uppercase text-slate-500"><th class="text-left px-1 py-1">Rank</th><th class="text-left px-1">Section</th><th class="text-left px-1">Adviser</th><th class="text-left px-1">Total points</th><th class="text-left px-1">Avg</th><th></th></tr></thead><tbody>
          ${rows.map(([x, i]) => { const k = rankOf.get(`${g}|${String(x.section).trim()}`); return `<tr>
            <td class="px-1 py-1 font-bold text-slate-700" id="rk-${i}">${k ? k.rank : ""}</td>
            <td class="px-1 py-1"><input id="cs-${i}" data-act="rec-sec" data-row="${i}" data-k="section" value="${esc(x.section)}" maxlength="80" class="w-full text-sm px-2 py-1.5 rounded-md border border-slate-300"></td>
            <td class="px-1 py-1"><input id="ca-${i}" data-act="rec-sec" data-row="${i}" data-k="adviser" value="${esc(x.adviser || "")}" maxlength="120" placeholder="optional" class="w-full text-sm px-2 py-1.5 rounded-md border border-slate-300"></td>
            <td class="px-1 py-1"><input id="cp-${i}" data-act="rec-sec" data-row="${i}" data-k="points" value="${esc(x.points)}" inputmode="numeric" maxlength="12" placeholder="0" class="w-24 text-sm px-2 py-1.5 rounded-md border border-slate-300"></td>
            <td class="px-1 py-1 text-xs text-slate-600" id="av-${i}">${k ? k.average.toFixed(1) : ""}</td>
            <td><button data-act="rec-sec-del" data-row="${i}" title="Remove" class="p-1 rounded-md text-red-500 hover:bg-red-50"><i data-lucide="x" class="w-4 h-4"></i></button></td></tr>`; }).join("")}
          </tbody></table></div>` : `<p class="px-5 pb-4 text-sm text-slate-500">No sections yet.</p>`}`);
    }).join("")}</div>
    ${recBottom(r)}`;
}
// After typing in the cleanest classroom table: refresh the ranks and averages without redrawing the page.
function refreshCleanRanks() {
  const r = state.recEdit;
  const res = rankClean(r);
  const rankOf = new Map(res.grades.flatMap((g) => g.list.map((x) => [`${x.grade}|${x.section}`, x])));
  r.rows.forEach((x, i) => {
    const k = rankOf.get(`${x.grade}|${String(x.section).trim()}`);
    const a = document.getElementById(`rk-${i}`), b = document.getElementById(`av-${i}`);
    if (a) a.textContent = k ? k.rank : "";
    if (b) b.textContent = k ? k.average.toFixed(1) : "";
  });
}

// ----- Printed reports -----
const recSigs = (r) => (r.sigs || []).filter((s) => s.name || s.title).map((s) => [s.name, `${s.role}${s.title ? " · " + esc(s.title) : ""}`]);
const recPhotosHtml = (photos) => (photos.length
  ? photos.map((p, i) => `<figure style="margin:0 0 14px;break-inside:avoid"><img src="${p.photo}" alt="Photo ${i + 1}" style="width:100%;border:1px solid #cbd5e1;border-radius:6px"><figcaption class="muted" style="font-size:11px">Photo ${i + 1} of the original sheet</figcaption></figure>`).join("")
  : `<div class="empty">No photo uploaded.</div>`);
const CELL_STYLE = { ontime: "background:#dcfce7", late: "background:#fde68a", nodate: "background:#e2e8f0", none: "background:#fee2e2;color:#b91c1c" };

function buildIlawRecordReport(r, photos) {
  const weeks = r.weeks || [];
  const rows = scoreIlaw(r);
  const md = (s) => { const d = parseDay(s); return `${d.getMonth() + 1}/${d.getDate()}`; };
  const period = weeks.length ? `${fmtDay(weeks[0])} – ${fmtDay(addDays(weeks[weeks.length - 1], 4))}` : "—";
  const perfect = rows.filter((x) => weeks.length && x.ontime === weeks.length);
  return reportDoc({
    title: `${r.title} DLL-ILAW Submission Ranking`,
    subtitle: `${r.term ? r.term + " · " : ""}Weeks 1–${weeks.length}. On time = submitted on or before the Monday of that week.`,
    period, ref: `ILAW-${String(r.title).replace(/[^A-Za-z0-9]+/g, "").slice(0, 12).toUpperCase()}-${(weeks[0] || "").replace(/-/g, "")}`,
    sections: [
      ["Summary", `<div class="stats">${stat(rows.length, "Teachers")}${stat(weeks.length, "Weeks")}${stat(rows.reduce((n, x) => n + x.ontime, 0), "On-time submissions")}${stat(rows.reduce((n, x) => n + x.missing, 0), "Missing")}</div>`],
      ["Ranking", `<p class="lead">Ranked by weeks submitted, then on-time submissions, then fewest total days late. Equal records share a rank.</p>` +
        rptTable(["Rank", "Name of Teacher", "Grade", `Weeks Submitted (of ${weeks.length})`, "On Time", "Late", "Total Days Late", "Submitted, No Date", "Missing"],
          rows.map((x) => `<tr${x.rank <= 3 ? ' style="background:#fef9c3"' : ""}><td class="num"><b>${x.rank}</b></td><td><b>${esc(x.name)}</b></td><td>${esc(x.grade) || "—"}</td>
            <td class="mark">${x.submitted}</td><td class="mark">${x.ontime}</td><td class="mark">${x.late}</td><td class="mark">${x.daysLate}</td><td class="mark">${x.nodate}</td><td class="mark">${x.missing}</td></tr>`))],
      ["Weekly Submission Log", `<div style="overflow-x:auto"><table class="movs" style="font-size:10.5px"><thead><tr><th>Name of Teacher</th>${weeks.map((w, i) => `<th style="text-align:center">Wk ${i + 1}<br>${fmtDay(w, { month: "short", day: "numeric" })}</th>`).join("")}</tr></thead><tbody>
        ${rows.map((x) => `<tr><td><b>${esc(x.name)}</b></td>${x.cells.map((c) => `<td style="text-align:center;${CELL_STYLE[c.kind]}">${c.kind === "none" ? "—" : c.kind === "nodate" ? "✓" : md(c.date)}${c.kind === "late" ? `<br><span style="font-size:9px">${c.days}d late</span>` : ""}</td>`).join("")}</tr>`).join("")}
        </tbody></table></div><p class="muted" style="font-size:11px">Green = on time · Yellow = late · Grey ✓ = submitted/signed, no date written · Red — = no submission recorded</p>`],
      ["Perfect On-Time Record", perfect.length ? `<ol class="names">${perfect.map((x) => `<li>${esc(x.name)}</li>`).join("")}</ol>` : `<div class="empty">No teacher was on time every week.</div>`],
      ...(r.notes ? [["Notes", `<p style="white-space:pre-line">${esc(r.notes)}</p>`]] : []),
      ["Photos of the Monitoring Sheet", recPhotosHtml(photos)]
    ],
    sigs: recSigs(r)
  });
}
function buildCleanRecordReport(r, photos) {
  const res = rankClean(r);
  return reportDoc({
    title: r.title || "Cleanest Classroom",
    subtitle: `Ranking per grade level · total points over ${res.weeks} rated weeks · weekly average = total ÷ ${res.weeks}`,
    period: r.period || "—", ref: `CLEAN-${(r.period || "").replace(/[^0-9]/g, "").slice(0, 8) || "SY"}`,
    sections: [
      ...(res.top ? [["Top Classroom Overall", `<p class="lead"><b>${esc(res.top.section)}</b> (Grade ${esc(res.top.grade)})${res.top.adviser ? ` · ${esc(res.top.adviser)}` : ""} with <b>${res.top.points.toLocaleString("en-PH")}</b> points.</p>`]] : []),
      ...res.grades.map((g) => [`Grade ${g.grade}`, rptTable(["Rank", "Section", "Adviser", "Total Points", "Weekly Average"],
        g.list.map((x) => `<tr${x.rank <= 3 ? ' style="background:#fef9c3"' : ""}><td class="num"><b>${x.rank}</b></td><td><b>${esc(x.section)}</b></td><td>${esc(x.adviser) || "—"}</td>
          <td class="mark">${x.points.toLocaleString("en-PH")}</td><td class="mark">${x.average.toFixed(1)}</td></tr>`))]),
      ...(r.notes ? [["Notes", `<p style="white-space:pre-line">${esc(r.notes)}</p>`]] : []),
      ["Photos of the Ranking Sheet", recPhotosHtml(photos)]
    ],
    sigs: recSigs(r)
  });
}
// Every department's top three, for the awards.
function buildIlawSummaryReport() {
  const sheets = recList("ilaw").slice().sort((a, b) => String(a.title).localeCompare(String(b.title)));
  const all = sheets.flatMap((s) => scoreIlaw(s).map((x) => ({ ...x, dept: s.title, weeks: (s.weeks || []).length })));
  const perfect = all.filter((x) => x.weeks && x.ontime === x.weeks).sort(byName);
  return reportDoc({
    title: "DLL-ILAW Submission: Top Teachers", subtitle: "The top three of every department, from the uploaded monitoring sheets",
    period: sheets.map((s) => s.term).filter(Boolean).filter((t, i, a) => a.indexOf(t) === i).join(", ") || "School year", ref: "ILAW-TOP",
    sections: [
      ...sheets.map((s) => [`${esc(s.title)}${s.term ? ` · ${esc(s.term)}` : ""}`, rptTable(["Rank", "Teacher", "Weeks Submitted", "On Time", "Late", "Total Days Late"],
        scoreIlaw(s).filter((x) => x.rank <= 3).map((x) => `<tr><td class="num"><b>${x.rank}</b></td><td><b>${esc(x.name)}</b></td><td class="mark">${x.submitted} / ${(s.weeks || []).length}</td><td class="mark">${x.ontime}</td><td class="mark">${x.late}</td><td class="mark">${x.daysLate}</td></tr>`))]),
      ["On Time Every Week", perfect.length ? `<ol class="names">${perfect.map((x) => `<li>${esc(x.name)} <span class="muted">· ${esc(x.dept)}</span></li>`).join("")}</ol>` : `<div class="empty">No teacher was on time every week.</div>`]
    ],
    sigs: [["EMELI P. INFIESTO", "Checked by · JHS Academic Head"], ["MICHAEL S. RUBINO", "Reviewed by · Assistant to the School Principal"], ["BEHNJO S. MARTIN", "Noted by · School Principal"]]
  });
}
async function printRecord(id) {
  const r = state.recEdit && state.recEdit.id === id ? state.recEdit : state.records[id];
  if (!r) return;
  const w = window.open("", "_blank");
  if (!w) return toast("Allow pop-ups to open the report.", "warn");
  w.document.write(`<p style="font:14px system-ui;padding:20px">Preparing the report…</p>`);
  let photos = Object.values(state.recEdit && state.recEdit.id === id ? state.recPhotos : {});
  if (!photos.length && state.records[id] && state.records[id].photos) {
    try {
      const snap = await getDocs(query(collection(db, "recordPhotos"), ...demoOnly(where("recordId", "==", id))));
      photos = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    } catch (e) { toast(errorText(e), "error"); }
  }
  w.document.open();
  w.document.write(r.kind === "ilaw" ? buildIlawRecordReport(r, photos) : buildCleanRecordReport(r, photos));
  w.document.close();
}
function printIlawSummary() {
  const w = window.open("", "_blank");
  if (!w) return toast("Allow pop-ups to open the report.", "warn");
  w.document.write(buildIlawSummaryReport());
  w.document.close();
}

document.addEventListener("click", async (e) => {
  if (e.target.closest("[data-close]")) return closeModal();
  if (e.target.id === "modal") return closeModal();
  const el = e.target.closest("[data-act]");
  if (!el) return;
  const act = el.dataset.act;
  switch (act) {
    case "home":
      // Logo = home: teachers go to "Choose your award", admins to the applicants list.
      e.preventDefault();
      closeModal();
      Object.assign(state, { tab: state.role === "admin" ? "main" : "home", selected: null, authMode: "login" });
      render();
      window.scrollTo({ top: 0, behavior: "smooth" });
      break;
    case "signout": await signOut(auth); break;
    case "tab":
      if (state.tab === "records" && state.recEdit && el.dataset.tab !== "records") {
        if (state.recDirty && !confirm("You have unsaved changes on this sheet. Leave without saving?")) break;
        state.recDirty = false; closeRecord();
      }
      state.tab = el.dataset.tab; render(); break;
    // Uploaded records
    case "rec-kind": state.recKind = el.dataset.kind; render(); break;
    case "rec-new": newRecord(el.dataset.kind); break;
    case "rec-open": openRecord(el.dataset.id); break;
    case "rec-close": closeRecord(); break;
    case "rec-save": saveRecord(); break;
    case "rec-print": printRecord(el.dataset.id); break;
    case "rec-summary": printIlawSummary(); break;
    case "rec-del": {
      const r = state.records[el.dataset.id] || {};
      openModal(`<div class="p-6 space-y-2"><h3 class="text-lg font-bold">Delete this sheet?</h3><p class="text-sm text-slate-600">${esc(r.title || "")} with its typed results and photos will be deleted. This cannot be undone.</p></div>
        <div class="bg-slate-50 px-6 py-3.5 border-t border-slate-200 flex justify-end gap-2"><button data-close class="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900">Cancel</button>
        <button data-act="rec-del-yes" data-id="${esc(el.dataset.id)}" class="inline-flex items-center px-3.5 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-sm font-semibold">Delete</button></div>`);
      break;
    }
    case "rec-del-yes": deleteRecord(el.dataset.id); break;
    case "rec-ai": readRecordWithAI(false); break;
    case "rec-upload": uploadNewSheet(el.dataset.kind === "clean" ? "clean" : "ilaw"); break;
    case "rec-add-photo": pickPhotos((inp) => addRecordPhotos(inp)); break;
    case "rec-photo-open": openRecordPhoto(el.dataset.id); break;
    case "rec-photo-del": removeRecordPhoto(el.dataset.id); break;
    case "rec-row-add": if (state.recEdit) { state.recEdit.rows.push({ name: "", grade: "", cells: [] }); recTouch(); render(); } break;
    case "rec-row-del":
      if (state.recEdit && confirm("Remove this teacher from the sheet?")) { state.recEdit.rows.splice(Number(el.dataset.row), 1); recTouch(); render(); }
      break;
    case "rec-fill": fillSections(false); break;
    case "rec-sec-add": if (state.recEdit) { state.recEdit.rows.push({ grade: el.dataset.grade, section: "", adviser: "", points: "" }); recTouch(); render(); } break;
    case "rec-sec-del": if (state.recEdit) { state.recEdit.rows.splice(Number(el.dataset.row), 1); recTouch(); render(); } break;
    case "aw-tap":
      // Touch screens have no hover: a tap shows the colour photo.
      if (matchMedia("(hover: none)").matches) {
        const on = !el.classList.contains("is-on");
        document.querySelectorAll(".aw-card.is-on").forEach((c) => c.classList.remove("is-on"));
        el.classList.toggle("is-on", on);
      }
      break;
    case "aw-add": openAwardee(""); break;
    case "aw-edit": openAwardee(el.dataset.id); break;
    case "aw-save": saveAwardee(); break;
    case "aw-clear2": Object.assign(state.awDraft, { photo2: "", cutout2: false }); $("#aw-p2").innerHTML = awDisc("", false); el.classList.add("hidden"); icons(); break;
    case "aw-up": moveAwardee(el.dataset.id, -1); break;
    case "aw-down": moveAwardee(el.dataset.id, 1); break;
    case "aw-del": {
      const a = (state.awAdmin || []).find((x) => x.id === el.dataset.id) || {};
      openModal(`<div class="p-6 space-y-2"><h3 class="text-lg font-bold">Remove this awardee?</h3><p class="text-sm text-slate-600">${esc(a.name || "")} and the photos will be removed from the sign-in page.</p></div>
        <div class="bg-slate-50 px-6 py-3.5 border-t border-slate-200 flex justify-end gap-2"><button data-close class="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900">Cancel</button>
        <button data-act="aw-del-yes" data-id="${esc(el.dataset.id)}" class="inline-flex items-center px-3.5 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-sm font-semibold">Remove</button></div>`);
      break;
    }
    case "aw-del-yes":
      try { await deleteDoc(doc(db, "awardees", el.dataset.id)); closeModal(); toast("Awardee removed."); render(); } catch (err) { toast(errorText(err), "error"); }
      break;    case "guide-go": {
      const d = document.getElementById(`guide-${el.dataset.id}`);
      if (d) { d.open = true; d.scrollIntoView({ behavior: "smooth", block: "start" }); }
      break;
    }
    case "auth-mode": state.authMode = el.dataset.mode; render(); break;
    case "verify-continue": {
      await state.user.reload();
      await state.user.getIdToken(true);
      if (auth.currentUser.emailVerified) onUser(auth.currentUser);
      else toast("Not verified yet. Open the link in your email first.", "warn");
      break;
    }
    case "verify-resend":
      try { await sendEmailVerification(state.user); toast("Link sent again."); } catch (err) { toast(errorText(err), "error"); }
      break;
    case "pick":
      if (myAppFor(el.dataset.key)) { state.cur = myAppFor(el.dataset.key).id; state.tab = "main"; render(); window.scrollTo({ top: 0 }); }
      else if (!canPick(el.dataset.key)) toast(myPType() ? `This award is only for ${PTYPE_NAME[awardType(el.dataset.key)]}.` : "Choose your position in My profile first.", "warn");
      else confirmPick(el.dataset.key);
      break;
    case "confirm-pick": if (canPick(el.dataset.key) && !myAppFor(el.dataset.key)) savePick(el.dataset.key); break;
    case "cur-app": state.cur = el.dataset.id; state.folderCheck = null; render(); break;
    case "remove-award": confirmRemoveAward(); break;
    case "remove-award-yes": removeAward(); break;
    case "change-award": state.tab = "home"; render(); window.scrollTo({ top: 0 }); break;
    case "go-award": state.tab = "main"; render(); window.scrollTo({ top: 0 }); break;
    case "check-folder": checkFolder(); break;
    case "copy-name": navigator.clipboard.writeText(el.dataset.text).then(() => toast("File name copied"), () => toast(el.dataset.text)); break;
    case "open-submit": openSubmit(); break;
    case "do-submit": doSubmit(); break;
    case "open": state.selected = el.dataset.uid; window.scrollTo({ top: 0 }); render(); break;
    case "back": state.selected = null; render(); break;
    case "report": generateReport(el.dataset.uid); break;
    case "delete": confirmDelete(el.dataset.uid); break;
    case "do-delete": doDelete(el.dataset.uid); break;
    case "verify-ticked": {
      const app = state.apps[state.selected];
      const map = {};
      checklist(app.award).forEach((r) => { if (hasLink(app.items && app.items[r.key])) map[r.key] = true; });
      if (!Object.keys(map).length) return toast("No links saved yet.", "warn");
      await setVerified(map);
      toast(`${Object.keys(map).length} MOVs verified`);
      break;
    }
    case "save-decision": saveDecision(); break;
    // Monitoring
    case "aor-wk": state.mon.aorWeek = addDays(state.mon.aorWeek || mondayOf(todayIso()), Number(el.dataset.step)); render(); break;
    case "aor-wk-now": state.mon.aorWeek = mondayOf(todayIso()); render(); break;
    case "aor-grade": state.mon.aorGrade = el.dataset.g; render(); break;
    case "score-preset": [state.score.from, state.score.to] = PRESETS[el.dataset.p](); render(); break;
    case "score-filter": state.score.ptype = el.dataset.v; render(); break;
    case "cert": openCert(el.dataset.k); break;
    case "cert-go": generateCerts(el.dataset.id); break;
    case "plan-new": aiLoad(); openPlanGen(false); break;
    case "plan-ai": writePlanWithAi(!!el.dataset.id); break;
    case "ai-buy": aiBuy(el.dataset.pack); break;
    case "ai-write": state.tab = "plans"; state.planId = null; state.planEdit = null; render(); aiLoad(); openPlanGen(false); break;
    case "plan-blank": createPlan(false); break;
    case "plan-gen": if (el.dataset.id) regeneratePlan(); else createPlan(true); break;
    case "plan-gen-open": openPlanGen(true); break;
    case "plan-open": state.planId = el.dataset.id; state.planEdit = null; render(); window.scrollTo({ top: 0 }); break;
    case "plan-back": if (state.planEdit) savePlan(); state.planId = null; state.planEdit = null; render(); break;
    case "plan-print": printPlan(el.dataset.id); break;
    case "plan-del": openModal(`<div class="p-6 space-y-2"><h3 class="text-lg font-bold">Delete this lesson plan?</h3><p class="text-sm text-slate-600">${esc((state.myPlans[el.dataset.id] || {}).title || "Untitled lesson")} will be deleted. This can't be undone.</p></div>
      <div class="bg-slate-50 px-6 py-3.5 border-t border-slate-200 flex justify-end gap-2"><button data-close class="px-4 py-2 text-xs font-semibold text-slate-600">Cancel</button><button data-act="plan-del-yes" data-id="${esc(el.dataset.id)}" class="px-5 py-2.5 bg-red-600 hover:bg-red-700 text-white rounded-lg text-sm font-semibold">Delete</button></div>`); break;
    case "plan-del-yes": try { await deleteDoc(doc(db, "ilaw", el.dataset.id)); closeModal(); toast("Deleted"); } catch (err) { toast(errorText(err), "error"); } break;
    case "plan-sadd": state.planEdit.sessions.push(`Session ${state.planEdit.sessions.length + 1}`); savePlan(); render(); break;
    case "plan-sdel": {
      const i = Number(el.dataset.i);
      state.planEdit.sessions.splice(i, 1);
      for (const k of Object.keys(state.planEdit.cells || {})) (state.planEdit.cells[k] || []).splice(i, 1);
      savePlan(); render(); break;
    }
    case "plan-rowadd": openModal(`${modalHead("Add a row", "Your own row in this part of the ILAW")}<div class="p-6">${field("row-label", "Row title", "text", 'maxlength="80" placeholder="e.g. Values integration"')}</div>${modalFoot("plan-rowadd-yes", "Add row", el.dataset.part)}`); break;
    case "plan-rowadd-yes": {
      const label = val("row-label");
      if (!label) return toast("Enter the row title.", "warn");
      (state.planEdit.custom ||= []).push({ id: `c${Date.now()}`, part: el.dataset.id, label: label.slice(0, 80) });
      closeModal(); savePlan(); render(); break;
    }
    case "plan-rowdel":
      state.planEdit.custom = (state.planEdit.custom || []).filter((c) => c.id !== el.dataset.id);
      delete (state.planEdit.cells || {})[el.dataset.id];
      savePlan(); render(); break;
    case "plan-submit": confirmPlanSubmit(); break;
    case "plan-submit-yes": submitPlan(); break;
    case "ilaw-view": openIlawView(el.dataset.id); break;
    case "ilaw-check": ilawDecision(el.dataset.id, false); break;
    case "ilaw-return": ilawDecision(el.dataset.id, true); break;
    case "mon-view":
      if (state.mon.view === "dll" && !dllDiscardOk()) break;
      if (state.mon.view === "dll") state.dllDrafts = {};
      state.mon.view = el.dataset.view; render(); break;
    case "att-new": openAttendance(); break;
    case "att-mode": state.mon.attMode = el.dataset.mode; render(); break;
    case "att-day": setAttDay(addDays(state.mon.day, Number(el.dataset.step))); break;
    case "att-day-today": setAttDay(todayIso()); break;
    case "att-mark":
      if (el.dataset.mark === "present") confirmAttClear(el.dataset.pid);
      else tagAttendance(el.dataset.pid, state.mon.day, el.dataset.mark);
      break;
    case "att-cell": tagAttendance(el.dataset.pid, el.dataset.date); break;
    case "att-clear-yes": clearAttendance(el.dataset.pid); break;
    case "req-open": openRequest(); break;
    case "profile": openProfile(false); break;
    case "profile-save": saveProfile(); break;
    case "subjects-edit": openMySubjects(); break;
    case "subjects-save": saveMySubjects(); break;
    case "req-save": saveRequest(); break;
    case "req-cancel": cancelRequest(); break;
    case "att-edit": openAttendance(el.dataset.id); break;
    case "att-save": saveAttendance(el.dataset.id); break;
    case "aor-edit": openAor(el.dataset.id); break;
    case "aor-sections": openSections(false); break;
    case "sections-save": saveSections(); break;
    case "aor-save": saveAor(); break;
    case "dll-week": setDllWeek(addDays(state.mon.week, Number(el.dataset.step))); break;
    case "dll-today": setDllWeek(mondayOf(todayIso())); break;
    case "dll-all-ontime": markAllOnTime(); break;
    case "dll-save": saveDll(); break;
    case "person-edit": openPerson(el.dataset.id); break;
    case "person-new": openPerson(""); break;
    case "person-save": savePerson(el.dataset.id); break;
    case "imp-save": saveImportedPeople(el); break;
    case "people-unimport": confirmUnimport(); break;
    case "people-unimport-yes": removeImported(el); break;
    case "people-import": {
      // The file box lives outside the page: the page redraws on live updates, which would lose the chosen file.
      const inp = document.createElement("input");
      inp.type = "file"; inp.accept = ".xlsx,.xls,.csv";
      inp.addEventListener("change", () => importPeopleFile(inp));
      inp.click();
      break;
    }
    case "imp-all": { const cs = [...document.querySelectorAll(".imp-pick")]; const on = !cs.every((c) => c.checked); cs.forEach((c) => { c.checked = on; }); break; }
    case "access-new": openAccess(); break;
    case "access-edit": openAccess(el.dataset.id); break;
    case "access-save": saveAccess(el.dataset.id); break;
    case "mon-del": confirmMonDelete(el.dataset.col, el.dataset.id); break;
    case "mon-del-yes": doMonDelete(el.dataset.col, el.dataset.id); break;
    case "rep-preset": state.rep[el.dataset.k] = PRESETS[el.dataset.p](); render(); break;
    case "rep-gen": generateMonReport(el.dataset.kind); break;
  }
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeModal();
  if (e.key === "Enter" && e.target.id === "delete-confirm") { const b = document.querySelector("[data-act=do-delete]"); if (b) doDelete(b.dataset.uid); }
  if (e.key === "Enter" && e.target.matches("tr[data-act=open]")) e.target.click();
  if (e.key === "Enter" && e.target.dataset && e.target.dataset.act === "folder") { e.preventDefault(); checkFolder(); }
});

document.addEventListener("change", (e) => {
  const el = e.target;
  switch (el.dataset.act) {
    case "verify": setVerified({ [el.dataset.key]: el.checked }); break;
    case "aw-file": awFile(el); break;
    case "decision": (state.drafts[state.selected] ||= {}).status = el.value; render(); break;
    case "filter": state.filter[el.dataset.f] = el.value; render(); break;
    case "assign": assignChecker(el.dataset.uid, el.value); break;
    // Monitoring
    case "mon-month": setAttMonth(el.value); break;
    case "att-day-pick": setAttDay(el.value); break;
    case "pick-position": positionPicked(el.dataset.prefix, el.value); break;
    case "su-role":
      $("#su-subjects").classList.toggle("hidden", el.value !== "dll");
      $("#su-role-note").classList.toggle("hidden", !el.value);
      break;
    case "mon-ptype": state.mon.ptype = el.value; render(); break;
    case "att-type":
      $("#att-absent").classList.toggle("hidden", el.value !== "absent");
      $("#att-late").classList.toggle("hidden", el.value !== "late");
      $("#att-uniform").classList.toggle("hidden", el.value !== "uniform");
      break;
    case "aor-week": aorWeekChanged(el.value); break;
    case "dll-subject":
      if (dllDiscardOk()) { state.mon.subject = el.value; state.dllDrafts = {}; }
      render(); break;
    case "dll-week-pick": if (isDay(el.value)) setDllWeek(mondayOf(el.value)); break;
    case "dll-status": (state.dllDrafts[el.dataset.pid] ||= {}).status = el.value; render(); break;
    case "rep-date": state.rep[el.dataset.k][Number(el.dataset.i)] = el.value; break;
    case "rep-type": state.rep.attType = el.value; break;
    case "plan-week": if (isDay(el.value) && state.planEdit) { state.planEdit.week = mondayOf(el.value); savePlan(); render(); } break;
    case "plan-subject": if (state.planEdit && SUBJECTS.includes(el.value)) { state.planEdit.subject = el.value; savePlan(); render(); } break;
    case "score-date": if (isDay(el.value)) { state.score[el.dataset.i === "0" ? "from" : "to"] = el.value; render(); } break;
    case "rep-month": if (/^\d{4}-\d{2}$/.test(el.value)) state.rep.att = monthRange(el.value); break;
    case "rep-subject": state.rep.dllSubject = el.value; break;
    // Uploaded records
    case "rec-photo": addRecordPhotos(el); break;
    case "rec-first":
      if (state.recEdit && isDay(el.value)) { state.recEdit.weeks = mondays(el.value, Math.max(1, state.recEdit.weeks.length)); recTouch(); render(); }
      break;
    case "rec-count": if (state.recEdit) {
      const r = state.recEdit, n = Math.max(1, Math.min(30, Number(el.value) || 1));
      const extra = r.weeks.length ? mondays(addDays(r.weeks[r.weeks.length - 1], 7), Math.max(0, n - r.weeks.length)) : mondays(mondayOf(todayIso()), n);
      r.weeks = r.weeks.slice(0, n).concat(r.weeks.length ? extra : []).slice(0, n);
      if (!r.weeks.length) r.weeks = extra;
      recTouch(); render();
    } break;
    case "rec-week": if (state.recEdit && isDay(el.value)) { state.recEdit.weeks[Number(el.dataset.i)] = mondayOf(el.value); recTouch(); render(); } break;
  }
});

document.addEventListener("input", (e) => {
  const el = e.target;
  if (el.dataset.act === "remarks") (state.drafts[state.selected] ||= {}).remarks = el.value;
  if (el.dataset.act === "folder") state.folderDraft = el.value;
  if (el.dataset.act === "filter" && el.tagName === "INPUT") { state.filter.q = el.value; render(); }
  if (el.dataset.act === "mon-q") { state.mon.q = el.value; render(); }
  if (el.dataset.act === "plan-field" && state.planEdit) { state.planEdit[el.dataset.k] = el.value; savePlanSoon(); }
  if (el.dataset.act === "plan-cell" && state.planEdit) { const c = (state.planEdit.cells ||= {}); (c[el.dataset.k] ||= [])[Number(el.dataset.i)] = el.value; savePlanSoon(); }
  if (el.dataset.act === "plan-slabel" && state.planEdit) { state.planEdit.sessions[Number(el.dataset.i)] = el.value; savePlanSoon(); }
  if (el.dataset.act === "dll-remarks") { (state.dllDrafts[el.dataset.pid] ||= {}).remarks = el.value; render(); }
  if (el.dataset.act === "att-time") $("#att-late-calc").innerHTML = lateText(el.value);
  // Uploaded records: typing never redraws the page (photos are large); only the ranking updates.
  const rec = state.recEdit;
  if (rec && el.dataset.act && el.dataset.act.startsWith("rec-")) {
    const a = el.dataset.act;
    if (a === "rec-field") { rec[el.dataset.k] = el.value; recTouch(); if (rec.kind === "clean" && el.dataset.k === "ratedWeeks") refreshCleanRanks(); }
    if (a === "rec-sig") { rec.sigs[Number(el.dataset.i)][el.dataset.k] = el.value; recTouch(); }
    if (a === "rec-row") { rec.rows[Number(el.dataset.row)][el.dataset.k] = el.value; recTouch(); const box = $("#rec-summary"); if (box) box.innerHTML = ilawSummaryHtml(rec); }
    if (a === "rec-cell") {
      const row = rec.rows[Number(el.dataset.row)], i = Number(el.dataset.i);
      (row.cells ||= [])[i] = el.value;
      for (const c of Object.values(CELL_CLS).join(" ").split(" ")) el.classList.remove(c);
      el.classList.add(...CELL_CLS[readCell(el.value, rec.weeks[i]).kind].split(" "));
      recTouch();
      const box = $("#rec-summary"); if (box) box.innerHTML = ilawSummaryHtml(rec);
    }
    if (a === "rec-sec") { rec.rows[Number(el.dataset.row)][el.dataset.k] = el.value; recTouch(); refreshCleanRanks(); }
  }
});

document.addEventListener("submit", (e) => {
  if (e.target.id === "auth-form") { e.preventDefault(); handleAuthSubmit(e.target); }
  if (e.target.id === "newpass-form") { e.preventDefault(); saveNewPassword(e.target); }
});
