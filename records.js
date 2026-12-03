// Uploaded records (admins): the photo of a paper monitoring sheet plus the results typed from it.
// This file only computes results; app.js shows the pages and prints the reports.
//
//   DLL-ILAW submission sheet: per teacher, the date each week's DLL/ILAW was submitted.
//     On time = submitted on or before the Monday of that week. Late = after it (days late are counted).
//     A signature or note with no date ("✓", "c/o PVA") = submitted, but not on time and no days counted.
//     Ranking: most weeks submitted, then most on time, then fewest total days late. Ties share a rank.
//   Cleanest classroom: per grade level, each section's total points for the period.
//     Weekly average = total ÷ rated weeks. Ranked by total points per grade level.

const DAY = 86400000;
const pad = (n) => String(n).padStart(2, "0");
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseIso = (s) => { const [y, m, d] = String(s).split("-").map(Number); return new Date(y, m - 1, d); };

/**
 * One cell of the weekly grid, for the week starting `monday` (YYYY-MM-DD).
 *   "6/15", "6/15/26", "06-15-2026" → a date (the year written on the sheet is ignored: it comes from the week)
 *   "", "-", "—", "none", "x"       → nothing submitted
 *   anything else ("✓", "/", "c/o PVA", "signed") → submitted, no date
 */
export function readCell(text, monday) {
  const t = String(text ?? "").trim();
  if (!t || /^(-+|—+|–+|none|x|n\/?a|blank)$/i.test(t)) return { kind: "none" };
  const m = t.match(/^(\d{1,2})\s*[/.-]\s*(\d{1,2})(?:\s*[/.-]\s*\d{2,4})?$/);
  if (!m) return { kind: "nodate", text: t };
  const month = Number(m[1]), day = Number(m[2]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return { kind: "nodate", text: t };
  const mon = parseIso(monday);
  // The year nearest the week: a December date on a January week belongs to the year before.
  let year = mon.getFullYear();
  if (month - (mon.getMonth() + 1) > 6) year -= 1;
  if ((mon.getMonth() + 1) - month > 6) year += 1;
  const date = new Date(year, month - 1, day);
  if (date.getMonth() !== month - 1) return { kind: "nodate", text: t }; // e.g. 2/30
  const late = Math.round((date - mon) / DAY);
  return late > 0 ? { kind: "late", date: iso(date), days: late } : { kind: "ontime", date: iso(date) };
}

/** Competition ranking: equal keys share a rank, the next rank skips (1, 1, 3). */
function rankBy(list, same) {
  list.forEach((x, i) => { x.rank = i > 0 && same(x, list[i - 1]) ? list[i - 1].rank : i + 1; });
  return list;
}

/** Every teacher on a DLL-ILAW sheet with their totals and rank. */
export function scoreIlaw(sheet) {
  const weeks = sheet.weeks || [];
  const rows = (sheet.rows || []).filter((r) => String(r.name || "").trim()).map((r) => {
    const cells = weeks.map((w, i) => readCell((r.cells || [])[i], w));
    const count = (k) => cells.filter((c) => c.kind === k).length;
    const ontime = count("ontime"), late = count("late"), nodate = count("nodate"), missing = count("none");
    return {
      name: String(r.name).trim(), grade: String(r.grade || "").trim(), cells,
      submitted: ontime + late + nodate, ontime, late, nodate, missing,
      daysLate: cells.reduce((n, c) => n + (c.days || 0), 0),
      rate: weeks.length ? Math.round((ontime / weeks.length) * 100) : 0
    };
  });
  rows.sort((a, b) => b.submitted - a.submitted || b.ontime - a.ontime || a.daysLate - b.daysLate || a.name.localeCompare(b.name));
  return rankBy(rows, (a, b) => a.submitted === b.submitted && a.ontime === b.ontime && a.daysLate === b.daysLate);
}

export const GRADES = ["7", "8", "9", "10", "11", "12"];

/** Each grade level's sections ranked by total points, and the top classroom overall. */
export function rankClean(sheet) {
  const weeks = Math.max(1, Number(sheet.ratedWeeks) || 1);
  const all = (sheet.rows || []).filter((r) => String(r.section || "").trim() && String(r.points ?? "").trim() !== "")
    .map((r) => {
      const points = Number(String(r.points).replace(/,/g, "")) || 0;
      return { grade: String(r.grade), section: String(r.section).trim(), adviser: String(r.adviser || "").trim(), points, average: Math.round((points / weeks) * 10) / 10 };
    });
  const grades = GRADES.map((g) => {
    const list = all.filter((r) => r.grade === g).sort((a, b) => b.points - a.points || a.section.localeCompare(b.section));
    return { grade: g, list: rankBy(list, (a, b) => a.points === b.points) };
  }).filter((g) => g.list.length);
  const top = all.slice().sort((a, b) => b.points - a.points)[0] || null;
  return { weeks, grades, top };
}

/** Consecutive Mondays from `first` (any day of the first week), `count` of them. */
export function mondays(first, count) {
  const d = parseIso(first);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return Array.from({ length: count }, (_, i) => iso(new Date(d.getFullYear(), d.getMonth(), d.getDate() + i * 7)));
}

/**
 * A phone photo of a sheet, made small enough to keep (under ~900 KB as text) but still readable:
 * at most 1800 px on the long side, JPEG.
 */
export function shrinkPhoto(file) {
  return new Promise((resolve, reject) => {
    if (!file || !/^image\//.test(file.type)) return reject(new Error("Choose a photo (JPG or PNG)."));
    if (file.size > 25 * 1024 * 1024) return reject(new Error("That photo is over 25 MB."));
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      for (const [long, q] of [[1800, 0.7], [1600, 0.6], [1400, 0.55], [1200, 0.5], [1000, 0.5]]) {
        const s = Math.min(1, long / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement("canvas");
        c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
        const g = c.getContext("2d");
        g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
        g.drawImage(img, 0, 0, c.width, c.height);
        const out = c.toDataURL("image/jpeg", q);
        if (out.length <= 900000) return resolve(out);
      }
      reject(new Error("That photo is too large even after shrinking. Try a smaller one."));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("That photo could not be opened.")); };
    img.src = url;
  });
}
