// Shared data helpers for the dashboard.
// All data lives in the browser's localStorage under one key, so Meagan's
// gradebook stays on her own device and nothing is sent to a server.

export const STORAGE_KEY = "megs-dashboard-v2";
const LEGACY_KEY = "megs-dashboard-v1";
export const MAX_STUDENTS = 30;

let nextId = () =>
  Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export function makeStudent(name, sid = "", grade = "", shsm = "") {
  return {
    id: nextId(),
    name,
    sid: String(sid || ""),
    grade: String(grade || ""),
    shsm: String(shsm || ""),
  };
}

// Finalized attendance list (Sept 2026). Student # and grade carried over
// from the August Student List export; SHSM pathway from Meagan's list.
const SEED_ROSTER = [
  ["69061", "Trykes Alejaga", "12", ""],
  ["65410", "Abir Ali", "12", ""],
  ["2501566", "Muhammad Badar", "12", ""],
  ["75816", "Jenkin Bustillo", "12", ""],
  ["26490", "Edmund-Alexander Canlas", "11", ""],
  ["57190", "Francis Andre Castillano", "12", "Aviation"],
  ["63608", "Dyllan Collens", "11", ""],
  ["71779", "Brandon Daoust", "11", ""],
  ["48213", "Janell Foanyi", "12", "Non-Profit"],
  ["74215", "Prestyn Johnstone", "11", ""],
  ["25805", "Aiden Keo", "11", ""],
  ["74900", "Julia Lariosa", "12", "Non-Profit"],
  ["768129", "Trinity Masterson", "12", ""],
  ["66369", "Elysee Ngazi", "12", ""],
  ["61847", "Daniel Olokesusi", "12", ""],
  ["70212", "Oluwafikunayo Olumide", "11", ""],
  ["24631", "Fernando Reynaldo", "11", ""],
];
export const ROSTER_VERSION = 7;

// Students removed from the Dance ATC20 class by mistake — restored by the
// v6 migration (fresh ids; their marks come back separately, from a backup
// or re-entry, since removal before v6 also deleted the marks).
const DANCE_RESTORE = [
  ["2504396", "Sophia Ebert", "9"],
  ["27099", "Eli Hartman", "10"],
  ["32042", "Florian Jumerovski", "11"],
  ["26655", "Lyssa Youden", "11"],
];

// her rosters are ordered by last name
const lastKey = (name) => {
  const t = String(name).trim().split(/\s+/);
  return (t[t.length - 1] || "").toLowerCase();
};

export function insertByLastName(students, st) {
  const i = students.findIndex((x) => lastKey(x.name) > lastKey(st.name));
  const out = [...students];
  out.splice(i === -1 ? out.length : i, 0, st);
  return out;
}

// Dance ATC20 roster (Student List export, Sept 2026)
const DANCE_ROSTER = [
  ["2503948", "Madalynn Aird", "9"],
  ["61994", "Timothy Avila", "10"],
  ["79369", "Kiva Brathwaite", "10"],
  ["2501532", "Ellyshia Bustillo", "9"],
  ["2501348", "Stephanie Cordero Bicho", "9"],
  ["2504396", "Sophia Ebert", "9"],
  ["2503956", "Esey Embaye", "9"],
  ["31225", "Abigail Fonseca", "9"],
  ["2506705", "Rebekah Fretz", "10"],
  ["27099", "Eli Hartman", "10"],
  ["79575", "Mikayla Jobson", "12"],
  ["32042", "Florian Jumerovski", "11"],
  ["29732", "Kendra McIntosh", "9"],
  ["2504279", "Lashelle Mullings", "9"],
  ["30247", "Nancy Okeny", "9"],
  ["2503693", "Alyssa Pham", "9"],
  ["68716", "Hana Floriane Santhosh", "10"],
  ["30886", "Audrey Stapleton", "9"],
  ["26655", "Lyssa Youden", "11"],
];

// Dance ATC3M roster (Student List export, Sept 2026)
const DANCE_3M_ROSTER = [
  ["2501046", "Stephen Christian", "10"],
  ["774179", "Makenna Hoefnagels", "12"],
  ["75255", "Princess Charmy Lauron", "10"],
  ["25801", "Stella Meuleman", "11"],
  ["31101", "Sophia Simoes", "10"],
  ["70043", "Samantha Yu", "10"],
];

// Dance ATC4M roster (Student List export, Sept 2026)
const DANCE_4M_ROSTER = [
  ["74213", "Buenamy Sulimanan", "12"],
];

export function makeDanceClass(course = "ATC20") {
  const roster =
    course === "ATC3M" ? DANCE_3M_ROSTER :
    course === "ATC4M" ? DANCE_4M_ROSTER : DANCE_ROSTER;
  return {
    id: nextId(),
    name: `Dance ${course}`,
    type: "dance",
    danceCourse: course,
    students: roster.map(([sid, name, grade]) => makeStudent(name, sid, grade)),
    cells: {},
  };
}

// Fuzzy name match between the old "Last, First Middle" seed entries and
// the finalized "First Last" list: last name must match a token exactly,
// and another token must share a 3-letter prefix (catches Dylan/Dyllan).
function tokens(name) {
  return String(name).toLowerCase().replace(/[^a-z\s-]/g, " ").split(/[\s-]+/).filter(Boolean);
}
function sameStudent(finalName, existingName) {
  const f = tokens(finalName);
  const e = tokens(existingName);
  if (!f.length || !e.length) return false;
  const last = f[f.length - 1];
  if (!e.includes(last)) return false;
  const first = f[0].slice(0, 3);
  return e.some((t) => t !== last && t.slice(0, 3) === first);
}
export { sameStudent };

// One-time roster upgrades, keyed by state.rosterV.
// v2: rewrite a class that still carries the August seed roster to the
//     finalized list, keeping each continuing student's id (so entered
//     grades survive) and dropping students no longer enrolled.
// v3: add the Dance ATC20 class (its own gradebook structure).
export function migrateRoster(state) {
  if (!state || state.rosterV >= ROSTER_VERSION) return state;
  let classes = state.classes;
  if (!(state.rosterV >= 2)) {
    classes = classes.map((c) => {
      const matched = SEED_ROSTER.map(([sid, name, grade, shsm]) => {
        const hit = (c.students || []).find((st) => sameStudent(name, st.name));
        return hit
          ? { ...hit, name, sid: hit.sid || sid, grade: hit.grade || grade, shsm }
          : makeStudent(name, sid, grade, shsm);
      });
      // only rewrite classes that clearly are this roster — most finalized
      // students already present; hand-built classes stay untouched
      const hits = matched.filter((m) => (c.students || []).some((st) => st.id === m.id)).length;
      if (hits < SEED_ROSTER.length * 0.7) return c;
      return { ...c, students: matched };
    });
  }
  const hasDance = (course) =>
    classes.some((c) => c.type === "dance" && (c.danceCourse || "ATC20") === course);
  if (!hasDance("ATC20")) classes = [...classes, makeDanceClass("ATC20")];
  if (!hasDance("ATC3M")) classes = [...classes, makeDanceClass("ATC3M")];
  if (!hasDance("ATC4M")) classes = [...classes, makeDanceClass("ATC4M")];
  // v6: put the four removed ATC20 students back on the roster. Marks a
  // student removed before v6 can't come back automatically (removal used
  // to delete them); restore from a trashed copy or re-enter.
  if (!(state.rosterV >= 6)) {
    classes = classes.map((c) => {
      if (!(c.type === "dance" && (c.danceCourse || "ATC20") === "ATC20")) return c;
      let students = c.students || [];
      for (const [sid, name, grade] of DANCE_RESTORE) {
        if (students.some((st) => sameStudent(name, st.name))) continue;
        const trashed = (c.trash || []).find((t) => sameStudent(name, t.student?.name));
        if (trashed) continue; // leave it to the in-app Restore button
        students = insertByLastName(students, makeStudent(name, sid, grade));
      }
      return students === c.students ? c : { ...c, students };
    });
  }
  // v7: those four come OFF the ATC20 roster again (plans changed). Any
  // marks they carry move to the class trash — restorable, never deleted.
  if (!(state.rosterV >= 7)) {
    classes = classes.map((c) => {
      if (!(c.type === "dance" && (c.danceCourse || "ATC20") === "ATC20")) return c;
      const leaving = (c.students || []).filter((st) =>
        DANCE_RESTORE.some(([, name]) => sameStudent(name, st.name))
      );
      if (!leaving.length) return c;
      const cells = { ...c.cells };
      const trash = [...(c.trash || [])];
      for (const st of leaving) {
        if (Object.keys(cells[st.id] || {}).length) {
          trash.push({ student: st, cells: cells[st.id] });
        }
        delete cells[st.id];
      }
      return {
        ...c,
        students: (c.students || []).filter((st) => !leaving.includes(st)),
        cells,
        trash,
      };
    });
  }
  return { ...state, classes, rosterV: ROSTER_VERSION };
}

export function defaultState() {
  const students = SEED_ROSTER.map(([sid, name, grade, shsm]) =>
    makeStudent(name, sid, grade, shsm)
  );
  const cls = {
    id: nextId(),
    name: "Co-op",
    type: "coop",
    students,
    cells: {},
  };
  return { classes: [cls, makeDanceClass("ATC20"), makeDanceClass("ATC3M"), makeDanceClass("ATC4M")], activeClassId: cls.id, rosterV: ROSTER_VERSION };
}

export function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const s = JSON.parse(raw);
      if (s && Array.isArray(s.classes) && s.classes.length) {
        const m = migrateRoster(s);
        if (m !== s) {
          // a real roster change: stamp it so sync carries it to other devices
          const stamped = { ...m, updatedAt: Date.now() };
          rawSaveState(stamped);
          return stamped;
        }
        return s;
      }
    }
    // migrate rosters from the old simple gradebook, if present
    const legacy = localStorage.getItem(LEGACY_KEY);
    if (legacy) {
      const old = JSON.parse(legacy);
      if (old && Array.isArray(old.classes) && old.classes.length) {
        const classes = old.classes.map((c) => ({
          id: c.id,
          name: c.name,
          students: (c.students || []).slice(0, MAX_STUDENTS),
          cells: {},
        }));
        return { classes, activeClassId: old.activeClassId || classes[0].id };
      }
    }
  } catch {
    // fall through to a fresh state
  }
  return defaultState();
}

// Persist without touching updatedAt (used when applying a cloud copy)
export function rawSaveState(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // storage full or unavailable — nothing else to do client-side
  }
}

// Persist a local edit: stamps updatedAt so sync can pick the newer copy.
// Also freezes the first state saved each day as an on-device snapshot
// (kept 7 days) — a last-resort backup even with sync off.
const LOCAL_BK_PREFIX = "megs-backup-";
export function saveState(state) {
  const stamped = { ...state, updatedAt: Date.now() };
  try {
    const day = new Date().toISOString().slice(0, 10);
    const bk = LOCAL_BK_PREFIX + day;
    if (!localStorage.getItem(bk)) {
      localStorage.setItem(bk, localStorage.getItem(STORAGE_KEY) || JSON.stringify(stamped));
      const cutoff = new Date(Date.now() - 7 * 86400e3).toISOString().slice(0, 10);
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (k && k.startsWith(LOCAL_BK_PREFIX) && k.slice(LOCAL_BK_PREFIX.length) < cutoff) {
          localStorage.removeItem(k);
        }
      }
    }
  } catch {}
  rawSaveState(stamped);
  return stamped;
}

// ---------- Roster parsing ----------
// Accepts rows (array of arrays, from a spreadsheet) or pasted text and
// pulls out student names, plus IDs and grade levels when present.
// Handles SIS "Student List" exports with columns like:
//   ID | Name | Grade | Gender | Birth Date

const NAME_RE = /^[A-Za-zÀ-ÿ'’.\- ]+,\s*[A-Za-zÀ-ÿ'’.\- ]+$/;

function looksLikeName(cell) {
  const s = String(cell ?? "").trim();
  if (!s || s.length < 3) return false;
  if (NAME_RE.test(s)) return true;
  // "First Last" style: 2+ alphabetic words, no digits
  return /^[A-Za-zÀ-ÿ'’.\-]+( [A-Za-zÀ-ÿ'’.\-]+)+$/.test(s);
}

export function parseRosterRows(rows) {
  if (!rows || !rows.length) return [];
  const clean = rows
    .map((r) => (Array.isArray(r) ? r.map((c) => String(c ?? "").trim()) : []))
    .filter((r) => r.some((c) => c));

  // Look for a header row that names its columns
  let nameCol = -1;
  let idCol = -1;
  let gradeCol = -1;
  let startRow = 0;
  for (let i = 0; i < Math.min(clean.length, 10); i++) {
    const row = clean[i].map((c) => c.toLowerCase());
    const n = row.findIndex((c) => /(^|\b)(name|student)($|\b)/.test(c));
    if (n !== -1) {
      nameCol = n;
      idCol = row.findIndex((c) => /^(id|student ?id|number)$/.test(c));
      gradeCol = row.findIndex((c) => /^grade/.test(c));
      startRow = i + 1;
      break;
    }
  }

  const out = [];
  for (let i = startRow; i < clean.length; i++) {
    const row = clean[i];
    let name = "";
    let sid = "";
    let grade = "";
    if (nameCol !== -1) {
      name = row[nameCol] || "";
      if (idCol !== -1) sid = row[idCol] || "";
      if (gradeCol !== -1) grade = row[gradeCol] || "";
      if (!looksLikeName(name)) continue;
    } else {
      // No header: find the first name-looking cell in the row
      const ni = row.findIndex(looksLikeName);
      if (ni === -1) continue;
      name = row[ni];
      const digits = row.find((c, j) => j !== ni && /^\d{3,}$/.test(c));
      if (digits) sid = digits;
      const g = row.find((c, j) => j !== ni && /^(9|10|11|12|[1-8])$/.test(c));
      if (g) grade = g;
    }
    out.push(makeStudent(name, sid, grade));
  }
  return out;
}

export function parseRosterText(text) {
  const rows = [];
  for (const line of String(text || "").split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    // Pasted SIS report line: "69061 Alejaga, Trykes Huer 12 Male 05/08/2009"
    const m = t.match(
      /^(\d{3,})?\s*([A-Za-zÀ-ÿ'’.\- ]+,\s*[A-Za-zÀ-ÿ'’.\- ]+?)(?:\s+(\d{1,2}))?(?:\s+(?:Male|Female|M|F))?(?:\s+\d{1,2}\/\d{1,2}\/\d{2,4})?\s*$/
    );
    if (m && looksLikeName(m[2])) {
      rows.push([m[1] || "", m[2].trim(), m[3] || ""]);
      continue;
    }
    // Otherwise split on tabs/commas and let the row parser figure it out
    rows.push(t.split(/\t|,(?=\S)/).map((c) => c.trim()));
  }
  // Reuse the row heuristics for anything that wasn't a report line
  return parseRosterRows(rows);
}

export function sortRoster(students) {
  return [...students].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
  );
}
