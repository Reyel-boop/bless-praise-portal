// Import personnel from an Excel/CSV list (admins and HR, Monitoring → Personnel).
// Reads a sheet with a header row, e.g. the Google Form export:
//   LASTNAME | FIRST NAME | MIDDLE NAME | DEPED EMAIL ADDRESS | PERSONAL EMAIL ADDRESS
// or one NAME column. Only the name and one email are kept (no phone numbers).
// Imported entries get the ID "imp_…"; once that person creates an account, the account's own entry is used instead.

const SUFFIX = /^(jr|sr|ii|iii|iv|v)$/i;
const ROMAN = /^(ii|iii|iv|v|vi)$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;

const clean = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
const blank = (v) => !v || /^(n\/?a|none|no|na|nil|-+)$/i.test(v);

function titleWord(w) {
  if (ROMAN.test(w)) return w.toUpperCase();
  if (/^(jr|sr)\.?$/i.test(w)) return w[0].toUpperCase() + w.slice(1, 2).toLowerCase() + ".";
  return w.toLocaleLowerCase("en").replace(/(^|[-'])(\p{L})/gu, (_, a, b) => a + b.toLocaleUpperCase("en"));
}
const titleCase = (s) => clean(s).split(" ").filter(Boolean).map(titleWord).join(" ");

/** "Jhon Reyel E. Jimenez", from the three name parts. */
export function displayName(first, middle, last) {
  // "Joseph Jr" / "Alfredo III" typed as the first name: the suffix goes after the surname.
  const words = titleCase(first).split(" ").filter(Boolean);
  const suffix = words.filter((w) => SUFFIX.test(w.replace(".", "")));
  const f = words.filter((w) => !suffix.includes(w)).join(" "), l = titleCase(last), m = clean(middle).replace(/\./g, "");
  const mi = !blank(m) && /\p{L}/u.test(m) ? `${m.match(/\p{L}/u)[0].toLocaleUpperCase("en")}.` : "";
  const tail = suffix.filter((x) => !l.split(" ").includes(x)).join(" ");
  return [f, mi, l, tail].filter(Boolean).join(" ");
}

/** Same person, however the name is typed: first given name + surname ("jhon|jimenez"). */
export function nameKey(name) {
  let s = clean(name);
  if (s.includes(",")) { const [a, ...b] = s.split(","); s = `${b.join(" ")} ${a}`; }
  const t = s.toLocaleLowerCase("en").normalize("NFD").replace(/[̀-ͯ]/g, "")
    .split(/[\s.]+/).map((w) => w.replace(/[^a-z-]/g, "")).filter((w) => w && !SUFFIX.test(w) && w.length > 1);
  return t.length ? `${t[0]}|${t[t.length - 1]}` : "";
}

function pickEmail(...vals) {
  const all = vals.map((v) => clean(v).replace(/\s/g, "").toLowerCase()).filter((v) => EMAIL.test(v));
  return all.find((v) => v.endsWith("@deped.gov.ph")) || all[0] || "";
}

/**
 * Rows of cells (first row = headers) → people to add.
 * `existing`: the current personnel list (to skip people already on it).
 * Returns { people: [{name, email, key, type, position, dept, id?}], already: [names], merged: count, updates: count, error }.
 * A person with an `id` is already on the list and is updated.
 */
export function readPeople(rows, existing = []) {
  const hi = rows.findIndex((r) => r.some((c) => /name/i.test(clean(c))));
  if (hi < 0) return { error: "No header row with a NAME column was found." };
  const head = rows[hi].map((c) => clean(c).toLowerCase());
  const col = (re, not) => head.findIndex((h) => re.test(h) && !(not && not.test(h)));
  const cLast = col(/last\s*name|surname/), cFirst = col(/first\s*name|given/), cMid = col(/middle/);
  const cName = col(/name/, /last|first|middle|sur|given|user/);
  const cDeped = col(/deped/), cMail = col(/e-?mail/, /deped/);
  // Optional: TYPE (Teaching / Non-teaching), POSITION, SUBJECT (or OFFICE).
  const cType = col(/^type$|teaching/), cPos = col(/position|designation/), cSub = col(/subject|office|department/);
  const extra = (r) => {
    const t = clean(cType >= 0 ? r[cType] : "").toLowerCase();
    return {
      type: !t ? "" : /non/.test(t) ? "nonteaching" : /teach/.test(t) ? "teaching" : "",
      position: clean(cPos >= 0 ? r[cPos] : "").slice(0, 120),
      dept: clean(cSub >= 0 ? r[cSub] : "").slice(0, 80)
    };
  };
  if (cFirst < 0 && cName < 0) return { error: "The sheet needs FIRST NAME and LASTNAME columns, or one NAME column." };

  const byKey = new Map();
  let merged = 0;
  for (const r of rows.slice(hi + 1)) {
    const name = cFirst >= 0 ? displayName(r[cFirst], cMid >= 0 ? r[cMid] : "", cLast >= 0 ? r[cLast] : "") : titleCase(r[cName]);
    const key = nameKey(name);
    if (!key) continue;
    const email = pickEmail(cDeped >= 0 ? r[cDeped] : "", cMail >= 0 ? r[cMail] : "");
    // The same surname and email = the same person who typed the name differently (e.g. "Cerely" / "Cerelyn").
    const twin = [...byKey.values()].find((p) => p.key !== key && email && p.email === email && p.key.split("|")[1] === key.split("|")[1]);
    if (byKey.has(key) || twin) merged++;
    if (twin) {
      byKey.delete(twin.key);
      // Keep the fuller spelling of the name ("Cerelyn", not "Cerely").
      if (twin.name.length > name.length) { byKey.set(twin.key, { name: twin.name, email, key: twin.key, ...extra(r) }); continue; }
    }
    byKey.set(key, { name, email, key, ...extra(r) }); // a later answer replaces an earlier one
  }

  // Two different people with one email: it stays with the person it is named after.
  const people = [...byKey.values()];
  const owner = (p) => { const local = p.email.split("@")[0].replace(/[^a-z]/g, ""); const [f, l] = p.key.split("|"); return local.includes(l.replace(/-/g, "")) || local.includes(f); };
  for (const p of people) {
    if (!p.email) continue;
    const same = people.filter((q) => q.email === p.email);
    if (same.length > 1) { const keep = same.find(owner) || same[same.length - 1]; same.forEach((q) => { if (q !== keep) q.email = ""; }); }
  }

  // Someone already on the list: an imported entry is updated from the file; an account's own entry only gets
  // the type, position and subject filled in when it has no position yet. Anyone else on the list is skipped.
  const byName = new Map(), byMail = new Map();
  existing.forEach((x) => { byName.set(nameKey(x.name), x); if (x.email) byMail.set(String(x.email).toLowerCase(), x); });
  const fresh = [], updates = [], already = [];
  for (const p of people) {
    const x = byName.get(p.key) || (p.email && byMail.get(p.email));
    if (!x) { fresh.push(p); continue; }
    const imported = String(x.id || "").startsWith("imp_");
    const changes = p.type || p.position || p.dept;
    const differs = (p.type && p.type !== x.type) || (p.position && p.position !== (x.position || "")) || (p.dept && p.dept !== (x.subject || x.office || ""))
      || (imported && p.email && p.email !== (x.email || ""));
    if (changes && differs && (imported || !x.position)) updates.push({ ...p, id: x.id, name: imported ? p.name : x.name, email: imported ? p.email : x.email || "", account: !imported });
    else already.push(p.name);
  }
  const byNm = (a, b) => a.name.localeCompare(b.name);
  return { people: [...fresh.sort(byNm), ...updates.sort(byNm)], already: already.sort(), merged, updates: updates.length };
}

/** Imported entries whose person now has an account entry (same email or name) are hidden: the account's entry is used. */
export function dropJoined(list) {
  const own = Object.values(list).filter((x) => !String(x.id).startsWith("imp_"));
  const keys = new Set(own.map((x) => nameKey(x.name))), mails = new Set(own.map((x) => String(x.email || "").toLowerCase()).filter(Boolean));
  const out = {};
  for (const [id, x] of Object.entries(list)) {
    if (id.startsWith("imp_") && (keys.has(nameKey(x.name)) || (x.email && mails.has(String(x.email).toLowerCase())))) continue;
    out[id] = x;
  }
  return out;
}

/** The sheet's rows from an .xlsx/.xls/.csv file (SheetJS is loaded only when needed). */
export async function readSheetFile(file) {
  const XLSX = await import("https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs");
  const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
  // The first sheet that has a name column (the Form Responses sheet, not a salary table).
  for (const n of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: false, defval: "" });
    if (rows.slice(0, 5).some((r) => r.some((c) => /name/i.test(String(c))))) return rows;
  }
  return [];
}
