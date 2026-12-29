"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  loadState, saveState, rawSaveState, makeStudent, parseRosterRows,
  parseRosterText, sortRoster, sameStudent, insertByLastName, MAX_STUDENTS,
} from "../../lib/data";
import { getSyncCode, setSyncCode, pushRemote, syncLoad, listBackups, fetchBackup } from "../../lib/sync";
import {
  GT_GROUPS, GT_PP_IDS, FJ_WEEKS, FC_COLS,
  isValidLevel, levelToPct, effPct, parsePct, calcStudent, fmtPct, pctToLevel,
} from "../../lib/coop";
import { DANCE_COURSES, danceCourse, danceId, calcDance } from "../../lib/dance";

const TABS = [
  { key: "gt", label: "Mid Term Marking Sheet" },
  { key: "fj", label: "Final Journals" },
  { key: "fc", label: "Final Marking Sheet" },
];
const DANCE_TABS = [{ key: "dn", label: "Dance Marking Sheet" }];

export default function Gradebook() {
  const [state, setState] = useState(null);
  const [tab, setTab] = useState("gt");
  const [showUpload, setShowUpload] = useState(false);
  // "table" = full class grid; "student" = one-student mobile-friendly view
  const [view, setView] = useState("table");
  const [studentIdx, setStudentIdx] = useState(0);
  const [sync, setSync] = useState({ status: "off", message: "" });
  const [showSync, setShowSync] = useState(false);
  const pushTimer = useRef(null);
  // Loaded/cloud states must NOT bump updatedAt — only real user edits do,
  // otherwise a fresh device would claim its seed roster is "newer" than
  // the cloud copy and overwrite it.
  const skipStamp = useRef(false);
  const applyState = (s) => {
    skipStamp.current = true;
    setState(s);
  };

  useEffect(() => {
    // Phones get the one-student view by default
    try {
      if (window.matchMedia("(max-width: 760px)").matches) setView("student");
    } catch {}
    (async () => {
      const local = loadState();
      applyState(local); // paint immediately from this device
      if (!getSyncCode()) return;
      // Reconcile with the cloud copy; only apply if it actually differs
      const r = await syncLoad();
      if (r.state !== local) applyState(r.state);
      setSync({ status: r.status, message: r.message || "" });
    })();
  }, []);

  // Save every change locally; push user edits to the cloud (debounced)
  useEffect(() => {
    if (!state) return;
    if (skipStamp.current) {
      skipStamp.current = false;
      rawSaveState(state);
      return;
    }
    const stamped = saveState(state);
    const code = getSyncCode();
    if (!code) return;
    setSync((s) => (s.status === "error" ? s : { status: "syncing", message: "" }));
    clearTimeout(pushTimer.current);
    pushTimer.current = setTimeout(async () => {
      try {
        await pushRemote(code, stamped);
        setSync({ status: "synced", message: "" });
      } catch (e) {
        setSync({ status: "error", message: e.message });
      }
    }, 1200);
    return () => clearTimeout(pushTimer.current);
  }, [state]);

  if (!state) return <p className="page-sub">Loading your gradebook…</p>;

  const cls = state.classes.find((c) => c.id === state.activeClassId) || state.classes[0];
  const isDance = cls.type === "dance";
  const course = isDance ? danceCourse(cls) : null;
  const tabs = isDance ? DANCE_TABS : TABS;
  const activeTab = tabs.some((t) => t.key === tab) ? tab : tabs[0].key;

  const updateClass = (updater) =>
    setState((s) => ({
      ...s,
      classes: s.classes.map((c) => (c.id === cls.id ? updater(c) : c)),
    }));

  // Entering a level clears the direct %, and vice versa — only one
  // of the two ever holds data for an assignment (mirrors the workbook).
  const setCell = (studentId, colId, field, value) =>
    updateClass((c) => {
      const forStudent = { ...(c.cells?.[studentId] || {}) };
      const prev = forStudent[colId] || {};
      const next = { ...prev, [field]: value };
      if (value !== "" && field === "lv") next.pc = "";
      if (value !== "" && field === "pc") next.lv = "";
      forStudent[colId] = next;
      return { ...c, cells: { ...c.cells, [studentId]: forStudent } };
    });

  const addClass = () => {
    const name = prompt("Name for the new class (e.g. Coop AM 2026-27):");
    if (!name) return;
    const type = confirm(
      "Which gradebook should this class use?\n\nOK = Co-op (Mid Term / Journals / Final)\nCancel = Dance"
    ) ? "coop" : "dance";
    let danceKey;
    if (type === "dance") {
      const codes = Object.keys(DANCE_COURSES);
      const pick = prompt(`Which dance course? (${codes.join(", ")})`, codes[0]);
      if (!pick) return;
      danceKey = codes.find((c) => c.toLowerCase() === pick.trim().toLowerCase()) || codes[0];
    }
    const id = Math.random().toString(36).slice(2, 10);
    setState((s) => ({
      ...s,
      classes: [...s.classes, { id, name, type, danceCourse: danceKey, students: [], cells: {} }],
      activeClassId: id,
    }));
  };

  const renameClass = () => {
    const name = prompt("Rename this class:", cls.name);
    if (name) updateClass((c) => ({ ...c, name }));
  };

  const deleteClass = () => {
    if (state.classes.length === 1) return alert("You need at least one class.");
    if (!confirm(`Delete "${cls.name}" and all its grades? This can't be undone.`)) return;
    setState((s) => {
      const classes = s.classes.filter((c) => c.id !== cls.id);
      return { ...s, classes, activeClassId: classes[0].id };
    });
  };

  const addStudent = () => {
    if (cls.students.length >= MAX_STUDENTS)
      return alert(`This class is at the ${MAX_STUDENTS}-student limit.`);
    const name = prompt('Student name (e.g. "Smith, Jordan"):');
    if (!name) return;
    updateClass((c) => ({ ...c, students: sortRoster([...c.students, makeStudent(name)]) }));
  };

  const removeStudent = (st) => {
    if (!confirm(`Remove ${st.name} from the roster?\n\nTheir marks are kept and can be brought back with ↩ Restore.`)) return;
    updateClass((c) => {
      const cells = { ...c.cells };
      const saved = cells[st.id] || {};
      delete cells[st.id];
      const trash = [...(c.trash || []), { student: st, cells: saved }];
      return { ...c, students: c.students.filter((x) => x.id !== st.id), cells, trash };
    });
  };

  const restoreStudent = () => {
    const trash = cls.trash || [];
    if (!trash.length) return;
    const list = trash.map((t, i) => `${i + 1}. ${t.student.name}`).join("\n");
    const pick = prompt(`Restore which student (with their marks)?\n${list}\n\nEnter a number:`, "1");
    if (!pick) return;
    const idx = parseInt(pick, 10) - 1;
    if (!(idx >= 0 && idx < trash.length)) return;
    const t = trash[idx];
    updateClass((c) => {
      // drop any blank re-added copy of the same student first
      const dupes = (c.students || []).filter(
        (st) => sameStudent(t.student.name, st.name) &&
          !Object.keys(c.cells?.[st.id] || {}).length
      );
      let students = (c.students || []).filter((st) => !dupes.includes(st));
      if (!students.some((st) => st.id === t.student.id)) {
        students = insertByLastName(students, t.student);
      }
      return {
        ...c,
        students,
        cells: { ...c.cells, [t.student.id]: { ...t.cells, ...(c.cells?.[t.student.id] || {}) } },
        trash: (c.trash || []).filter((x) => x !== t),
      };
    });
  };

  const applyRoster = (students, mode) => {
    updateClass((c) => {
      if (mode === "replace") {
        const next = students.map((ns) => {
          const hit = (c.students || []).find((st) => sameStudent(ns.name, st.name));
          return hit ? { ...hit, name: ns.name, sid: ns.sid || hit.sid, grade: ns.grade || hit.grade } : ns;
        });
        const keptIds = new Set(next.map((st) => st.id));
        const cells = {};
        for (const st of next) if (c.cells?.[st.id]) cells[st.id] = c.cells[st.id];
        const trash = [...(c.trash || [])];
        for (const st of c.students || []) {
          if (!keptIds.has(st.id) && Object.keys(c.cells?.[st.id] || {}).length) {
            trash.push({ student: st, cells: c.cells[st.id] });
          }
        }
        return { ...c, students: sortRoster(next).slice(0, MAX_STUDENTS), cells, trash };
      }
      const existing = new Set(c.students.map((s) => s.name.toLowerCase()));
      const added = students.filter((s) => !existing.has(s.name.toLowerCase()));
      return {
        ...c,
        students: sortRoster([...c.students, ...added]).slice(0, MAX_STUDENTS),
      };
    });
    setShowUpload(false);
  };

  const exportAllReports = async () => {
    try {
      const { generateClassReportsPdf } = await import("../../lib/studentReportPdf");
      const { blob, filename } = await generateClassReportsPdf(cls);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      alert(`Sorry, the reports didn't generate (${e.message}).`);
    }
  };

  const exportCsv = () => {
    const rows = isDance ? buildDanceCsv(cls, course) : buildCsv(cls, activeTab);
    const csv = rows
      .map((r) => r.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(","))
      .join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${cls.name} - ${tabs.find((t) => t.key === activeTab).label}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const results = Object.fromEntries(
    cls.students.map((st) => [
      st.id,
      isDance ? calcDance(cls.cells?.[st.id], course) : calcStudent(cls.cells?.[st.id]),
    ])
  );

  return (
    <>
      <h1 className="page-title">Gradebook</h1>
      <p className="page-sub">
        Enter an Ontario level (4+, 3-, R …) in a green row <em>or</em> a percent
        (75 or 0.75) in an orange row — the yellow row converts levels
        automatically. Turn on ☁ Sync to share grades across your devices.
      </p>

      <div className="toolbar">
        <select
          value={cls.id}
          onChange={(e) => setState((s) => ({ ...s, activeClassId: e.target.value }))}
        >
          {state.classes.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
        <button className="btn small" onClick={addClass}>＋ Class</button>
        <button className="btn small" onClick={renameClass}>Rename</button>
        <button className="btn small danger" onClick={deleteClass}>Delete</button>
        <span className="spacer" />
        <button className="btn" onClick={() => setShowUpload(true)}>📄 Upload student list</button>
        <button className="btn" onClick={addStudent}>＋ Student</button>
        {(cls.trash || []).length > 0 && (
          <button className="btn" onClick={restoreStudent} title="Bring back a removed student with their marks">↩ Restore</button>
        )}
        <button className="btn" onClick={exportCsv}>⬇ Export CSV</button>
        <button className="btn" onClick={exportAllReports} title="One PDF with a one-page report for every student in this class">⬇ All Reports (PDF)</button>
        <button
          className={`btn sync-btn s-${sync.status}`}
          title={sync.message || ""}
          onClick={() => setShowSync(true)}
        >
          {sync.status === "off" && "☁ Sync off"}
          {sync.status === "syncing" && "☁ Syncing…"}
          {sync.status === "synced" && "☁ Synced ✓"}
          {sync.status === "error" && "☁ Sync issue"}
        </button>
      </div>

      <div className="tabs">
        {tabs.map((t) => (
          <button
            key={t.key}
            className={`tab${activeTab === t.key ? " active" : ""}`}
            onClick={() => setTab(t.key)}
          >
            {t.label}
          </button>
        ))}
        <span className="view-toggle">
          <button className={`btn small${view === "table" ? " primary" : ""}`} onClick={() => setView("table")}>Class grid</button>
          <button className={`btn small${view === "student" ? " primary" : ""}`} onClick={() => setView("student")}>One student</button>
        </span>
      </div>

      {cls.students.length === 0 ? (
        <div className="card">No students yet — upload a student list or add one by hand.</div>
      ) : view === "student" ? (
        isDance ? (
          <DanceStudentView
            cls={cls}
            course={course}
            results={results}
            setCell={setCell}
            idx={Math.min(studentIdx, cls.students.length - 1)}
            setIdx={setStudentIdx}
          />
        ) : (
          <StudentView
            cls={cls}
            results={results}
            setCell={setCell}
            idx={Math.min(studentIdx, cls.students.length - 1)}
            setIdx={setStudentIdx}
          />
        )
      ) : isDance ? (
        <DanceTracker cls={cls} course={course} results={results} setCell={setCell} removeStudent={removeStudent} />
      ) : activeTab === "gt" ? (
        <GradeTracker cls={cls} results={results} setCell={setCell} removeStudent={removeStudent} />
      ) : activeTab === "fj" ? (
        <FinalJournals cls={cls} results={results} setCell={setCell} />
      ) : (
        <FinalCoop cls={cls} results={results} setCell={setCell} />
      )}

      {showUpload && (
        <UploadModal onClose={() => setShowUpload(false)} onApply={applyRoster} />
      )}

      {showSync && (
        <SyncModal
          sync={sync}
          onRestore={(restored) => {
            setShowSync(false);
            setState(restored); // a real edit: stamps updatedAt and syncs out
          }}
          onClose={() => setShowSync(false)}
          onSave={async (code) => {
            setSyncCode(code);
            setShowSync(false);
            if (!code) {
              setSync({ status: "off", message: "" });
              return;
            }
            setSync({ status: "syncing", message: "" });
            const r = await syncLoad();
            if (r.state !== state) applyState(r.state);
            setSync({ status: r.status, message: r.message || "" });
          }}
        />
      )}
    </>
  );
}

// ---------- Shared cell inputs ----------

function LevelInput({ cell, onChange }) {
  const v = cell?.lv ?? "";
  const bad = v !== "" && !isValidLevel(v);
  return (
    <input
      className={`entry${bad ? " bad" : ""}`}
      value={v}
      placeholder=""
      title={bad ? "Not a valid level — use 4+, 4, 4-, 3+ … 1-, R, or 0-4" : ""}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

function PctInput({ cell, onChange }) {
  return (
    <input
      className="entry"
      value={cell?.pc ?? ""}
      onChange={(e) => {
        const v = e.target.value;
        if (v === "" || /^\d*\.?\d*%?$/.test(v)) onChange(v);
      }}
    />
  );
}

function AutoCell({ cell }) {
  const v = cell?.lv ? levelToPct(cell.lv) : null;
  return <span className="auto-val">{v === null ? "" : fmtPct(v, 1)}</span>;
}

// A merged (3-row) result cell showing % and level
function ResultCell({ pct, rows = 3, cls = "" }) {
  return (
    <td rowSpan={rows} className={`result ${cls}`}>
      {pct === null ? "—" : (
        <>
          <div className="result-pct">{fmtPct(pct)}</div>
          <div className="result-lv">{pctToLevel(pct)}</div>
        </>
      )}
    </td>
  );
}

// ---------- Module 1: Grade Tracker ----------

function GradeTracker({ cls, results, setCell, removeStudent }) {
  const groups = GT_GROUPS;
  // Which sections are collapsed to a single "section average" column
  const [collapsed, setCollapsed] = useState(() => {
    if (typeof window === "undefined") return {};
    try {
      return JSON.parse(localStorage.getItem("megs-gt-collapsed")) || {};
    } catch {
      return {};
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("megs-gt-collapsed", JSON.stringify(collapsed));
    } catch {}
  }, [collapsed]);

  const isC = (k) => !!collapsed[k] && k !== "lp";
  const toggle = (k) =>
    setCollapsed((c) => ({ ...c, [k]: !c[k] }));
  const span = (g) => (isC(g.key) ? 1 : g.cols.length);
  const ppSpan = groups.slice(0, 3).reduce((a, g) => a + span(g), 0);
  const arrow = (k) => (isC(k) ? "▸" : "▾");

  return (
    <>
      <p className="hint" style={{ margin: "0 0 8px" }}>
        Tip: click a section header (▾ Unit 1, Quizzes, Weeks &amp; Hours …) to collapse
        it. Click a student&apos;s name for their printable grade report.
      </p>
      <div className="gb-wrap">
        <table className="coop">
          <thead>
            <tr className="hr1">
              <th className="name-col" rowSpan={3}>Student</th>
              <th className="rowtype-col" rowSpan={3}></th>
              <th className="h-blue" colSpan={ppSpan}>PRE-PLACEMENT (65%)</th>
              <th className="h-red" colSpan={span(groups[3])}>HOURS &amp; JOURNALS (30%)</th>
              <th className="h-purple" colSpan={1}>LEARNING PLAN (5%)</th>
              <th className="h-purple" colSpan={2} rowSpan={2}>Averages</th>
              <th className="h-black" rowSpan={3}>Midterm Mark</th>
              <th rowSpan={3} className="x-col"></th>
            </tr>
            <tr className="hr2">
              {groups.slice(0, 3).map((g) => (
                <th
                  key={g.key}
                  className={`h-${g.theme}-lt toggle`}
                  colSpan={span(g)}
                  onClick={() => toggle(g.key)}
                  title="Click to expand / collapse this section"
                >
                  {arrow(g.key)} {g.label}
                  {isC(g.key) ? ` (${g.cols.length})` : ""}
                </th>
              ))}
              <th
                className="h-red-lt toggle"
                colSpan={span(groups[3])}
                onClick={() => toggle("hj")}
                title="Click to expand / collapse this section"
              >
                {arrow("hj")} Weeks &amp; Hours{isC("hj") ? " (8)" : ""}
              </th>
              <th className="h-purple-lt" colSpan={1}></th>
            </tr>
            <tr className="hr3">
              {groups.map((g) =>
                isC(g.key) ? (
                  <th key={g.key} className={`sub h-${g.theme}-lt`}>Section Avg</th>
                ) : (
                  g.cols.map((label, i) => (
                    <th key={`${g.key}.${i}`} className={`sub h-${g.theme}-lt`}>{label}</th>
                  ))
                )
              )}
              <th className="sub h-purple-lt">Pre-Placement Avg</th>
              <th className="sub h-purple-lt">H&amp;J Avg</th>
            </tr>
          </thead>
          <tbody>
            {cls.students.map((st, idx) => {
              const r = results[st.id];
              const band = idx % 2 === 1 ? " band" : "";
              const cellFor = (id) => cls.cells?.[st.id]?.[id];
              // Cells for one group on one row; a collapsed group renders a
              // single merged section-average cell on the first row only.
              const groupCells = (g, rowType) => {
                const ids = g.cols.map((_, i) => `gt.${g.key}.${i}`);
                if (isC(g.key)) {
                  if (rowType !== "lv") return [];
                  const vals = ids.map((id) => effPct(cellFor(id))).filter((v) => v !== null);
                  const gAvg = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
                  return [
                    <td key={g.key} rowSpan={3} className={`c-collapsed t-${g.theme}`}>
                      {gAvg === null ? "—" : fmtPct(gAvg)}
                    </td>,
                  ];
                }
                return ids.map((id) =>
                  rowType === "lv" ? (
                    <td key={id} className="c-lv">
                      <LevelInput cell={cellFor(id)} onChange={(v) => setCell(st.id, id, "lv", v)} />
                    </td>
                  ) : rowType === "auto" ? (
                    <td key={id} className="c-auto"><AutoCell cell={cellFor(id)} /></td>
                  ) : (
                    <td key={id} className="c-pc">
                      <PctInput cell={cellFor(id)} onChange={(v) => setCell(st.id, id, "pc", v)} />
                    </td>
                  )
                );
              };
              return (
                <FragmentRows
                  key={st.id}
                  name={st.name}
                  band={band}
                  href={`/gradebook/student?id=${st.id}`}
                  onRemove={() => removeStudent(st)}
                  rows={[
                    {
                      type: "lv",
                      cells: groups.flatMap((g) => groupCells(g, "lv")),
                      trailing: (
                        <>
                          <ResultCell pct={r.pp} cls="r-purple" />
                          <ResultCell pct={r.hj} cls="r-purple" />
                          <ResultCell pct={r.gtFinal} cls="r-black" />
                        </>
                      ),
                    },
                    {
                      type: "auto",
                      cells: groups.flatMap((g) => groupCells(g, "auto")),
                    },
                    {
                      type: "pc",
                      cells: groups.flatMap((g) => groupCells(g, "pc")),
                    },
                  ]}
                />
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

// Renders one student's 2-3 rows with merged name + row-type labels
function FragmentRows({ name, band, rows, trailing, onRemove, href }) {
  const labels = { lv: "Level", auto: "% from level", pc: "% direct" };
  return (
    <>
      {rows.map((row, i) => (
        <tr key={row.type}>
          {i === 0 && (
            <td rowSpan={rows.length} className={`name-col${band}`}>
              {href ? (
                <Link href={href} className="name-link" title="Open printable grade report">{name}</Link>
              ) : (
                name
              )}
            </td>
          )}
          <td className={`rowtype c-${row.type}`}>{labels[row.type]}</td>
          {row.cells}
          {i === 0 && row.trailing}
          {i === 0 && onRemove && (
            <td rowSpan={rows.length} className="x-col">
              <button className="btn small danger" title="Remove student" onClick={onRemove}>✕</button>
            </td>
          )}
        </tr>
      ))}
    </>
  );
}

// ---------- Module 2: Final Journals ----------

function FinalJournals({ cls, results, setCell }) {
  return (
    <div className="gb-wrap">
      <table className="coop">
        <thead>
          <tr className="hrA">
            <th className="name-col" rowSpan={2}>Student</th>
            <th className="rowtype-col" rowSpan={2}></th>
            <th className="h-blue" colSpan={FJ_WEEKS.length}>FINAL JOURNALS — WEEKS 7–15</th>
            <th className="h-purple" rowSpan={2}>Average Level</th>
            <th className="h-purple" rowSpan={2}>Average %</th>
          </tr>
          <tr className="hrB">
            {FJ_WEEKS.map((w) => (
              <th key={w} className="sub h-blue-lt">Week {w}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {cls.students.map((st, idx) => {
            const r = results[st.id];
            const band = idx % 2 === 1 ? " band" : "";
            const cellFor = (w) => cls.cells?.[st.id]?.[`fj.${w}`];
            return (
              <FragmentRows
                key={st.id}
                name={st.name}
                band={band}
                href={`/gradebook/student?id=${st.id}`}
                rows={[
                  {
                    type: "lv",
                    cells: FJ_WEEKS.map((w) => (
                      <td key={w} className="c-lv">
                        <LevelInput
                          cell={cellFor(w)}
                          onChange={(v) => setCell(st.id, `fj.${w}`, "lv", v)}
                        />
                      </td>
                    )),
                    trailing: (
                      <>
                        <td rowSpan={3} className="result r-purple">
                          <div className="result-lv big">{r.fjAvg === null ? "—" : r.fjLevel}</div>
                        </td>
                        <ResultCell pct={r.fjAvg} rows={3} cls="r-purple" />
                      </>
                    ),
                  },
                  {
                    type: "auto",
                    cells: FJ_WEEKS.map((w) => (
                      <td key={w} className="c-auto"><AutoCell cell={cellFor(w)} /></td>
                    )),
                  },
                  {
                    type: "pc",
                    cells: FJ_WEEKS.map((w) => (
                      <td key={w} className="c-pc">
                        <PctInput
                          cell={cellFor(w)}
                          onChange={(v) => setCell(st.id, `fj.${w}`, "pc", v)}
                        />
                      </td>
                    )),
                  },
                ]}
              />
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ---------- Module 3: Final Co-op Marking Sheet ----------

function FinalCoop({ cls, results, setCell }) {
  return (
    <div className="gb-wrap">
      <table className="coop">
        <thead>
          <tr className="hrA">
            <th className="name-col" rowSpan={2}>Student</th>
            <th className="rowtype-col" rowSpan={2}></th>
            {FC_COLS.map((c) => (
              <th key={c.id} className={c.auto ? "h-grey" : "h-blue"}>
                {c.label}
                {c.auto ? <span className="auto-tag">auto</span> : null}
              </th>
            ))}
            <th className="h-black" rowSpan={2}>Final Level</th>
            <th className="h-black" rowSpan={2}>Final %</th>
          </tr>
          <tr className="hrB">
            {FC_COLS.map((c) => (
              <th key={c.id} className={`sub ${c.auto ? "h-grey" : "h-blue-lt"}`}>
                {Math.round(c.weight * 100)}%
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {cls.students.map((st, idx) => {
            const r = results[st.id];
            const band = idx % 2 === 1 ? " band" : "";
            const cellFor = (id) => cls.cells?.[st.id]?.[id];
            return (
              <FragmentRows
                key={st.id}
                name={st.name}
                band={band}
                href={`/gradebook/student?id=${st.id}`}
                rows={[
                  {
                    type: "lv",
                    cells: FC_COLS.map((c) =>
                      c.auto ? (
                        <td key={c.id} rowSpan={3} className="c-grey">
                          {r.fcParts[c.id] === null ? "—" : fmtPct(r.fcParts[c.id])}
                        </td>
                      ) : (
                        <td key={c.id} className="c-lv">
                          <LevelInput cell={cellFor(c.id)} onChange={(v) => setCell(st.id, c.id, "lv", v)} />
                        </td>
                      )
                    ),
                    trailing: (
                      <>
                        <td rowSpan={3} className="result r-black">
                          <div className="result-lv big">{r.fcFinal === null ? "—" : r.fcLevel}</div>
                        </td>
                        <ResultCell pct={r.fcFinal} cls="r-black" />
                      </>
                    ),
                  },
                  {
                    type: "auto",
                    cells: FC_COLS.filter((c) => !c.auto).map((c) => (
                      <td key={c.id} className="c-auto"><AutoCell cell={cellFor(c.id)} /></td>
                    )),
                  },
                  {
                    type: "pc",
                    cells: FC_COLS.filter((c) => !c.auto).map((c) => (
                      <td key={c.id} className="c-pc">
                        <PctInput cell={cellFor(c.id)} onChange={(v) => setCell(st.id, c.id, "pc", v)} />
                      </td>
                    )),
                  },
                ]}
              />
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ---------- One-student view (mobile-friendly entry) ----------

function StudentView({ cls, results, setCell, idx, setIdx }) {
  const st = cls.students[idx];
  if (!st) return null;
  const r = results[st.id];
  const cellFor = (id) => cls.cells?.[st.id]?.[id];

  const EntryRow = ({ id, label }) => {
    const e = effPct(cellFor(id));
    return (
      <div className="sv-row">
        <span className="sv-label">{label}</span>
        <span className="sv-inputs">
          <LevelInput cell={cellFor(id)} onChange={(v) => setCell(st.id, id, "lv", v)} />
          <PctInput cell={cellFor(id)} onChange={(v) => setCell(st.id, id, "pc", v)} />
          <span className="sv-eff">{e === null ? "—" : fmtPct(e)}</span>
        </span>
      </div>
    );
  };

  const AutoRow = ({ label, value }) => (
    <div className="sv-row">
      <span className="sv-label">{label}</span>
      <span className="sv-inputs"><span className="sv-eff auto">{value}</span></span>
    </div>
  );

  return (
    <div className="sv">
      <div className="sv-nav">
        <button className="btn" onClick={() => setIdx(Math.max(0, idx - 1))} disabled={idx === 0}>◀</button>
        <select value={st.id} onChange={(e) => setIdx(cls.students.findIndex((x) => x.id === e.target.value))}>
          {cls.students.map((x) => (
            <option key={x.id} value={x.id}>{x.name}</option>
          ))}
        </select>
        <button className="btn" onClick={() => setIdx(Math.min(cls.students.length - 1, idx + 1))} disabled={idx === cls.students.length - 1}>▶</button>
        <Link className="btn" href={`/gradebook/student?id=${st.id}`}>Report</Link>
      </div>

      <div className="stats sv-stats">
        <div className="stat"><div className="label">Midterm Mark</div><div className="value">{r.gtFinal === null ? "—" : `${fmtPct(r.gtFinal)} · ${pctToLevel(r.gtFinal)}`}</div></div>
        <div className="stat"><div className="label">Journals Avg</div><div className="value">{r.fjAvg === null ? "—" : `${fmtPct(r.fjAvg)} · ${r.fjLevel}`}</div></div>
        <div className="stat"><div className="label">Final Mark</div><div className="value">{r.fcFinal === null ? "—" : `${fmtPct(r.fcFinal)} · ${r.fcLevel}`}</div></div>
      </div>

      <p className="hint sv-hint">Type a <strong>level</strong> (4+, 3, R …) in the first box <em>or</em> a <strong>percent</strong> in the second — the value on the right is what counts.</p>

      {GT_GROUPS.map((g) => (
        <section key={g.key} className={`sv-section t-${g.theme}`}>
          <h3>{g.label}</h3>
          {g.cols.map((label, i) => (
            <EntryRow key={i} id={`gt.${g.key}.${i}`} label={label} />
          ))}
        </section>
      ))}
      <section className="sv-section t-blue">
        <h3>Final Journals — Weeks 7–15</h3>
        {FJ_WEEKS.map((w) => (
          <EntryRow key={w} id={`fj.${w}`} label={`Week ${w}`} />
        ))}
      </section>
      <section className="sv-section t-black">
        <h3>Final Marking Sheet</h3>
        {FC_COLS.map((c) =>
          c.auto ? (
            <AutoRow key={c.id} label={`${c.label} (${Math.round(c.weight * 100)}%) — auto`} value={r.fcParts[c.id] === null ? "—" : fmtPct(r.fcParts[c.id])} />
          ) : (
            <EntryRow key={c.id} id={c.id} label={`${c.label} (${Math.round(c.weight * 100)}%)`} />
          )
        )}
      </section>
    </div>
  );
}

// ---------- Sync settings ----------

function SyncModal({ sync, onClose, onSave, onRestore }) {
  const [code, setCode] = useState(getSyncCode());
  const [backups, setBackups] = useState(null);
  const [busyBk, setBusyBk] = useState("");
  const on = !!getSyncCode();

  useEffect(() => {
    if (!on) return;
    listBackups(getSyncCode())
      .then(setBackups)
      .catch(() => setBackups([]));
  }, [on]);

  const restore = async (date) => {
    if (!confirm(
      `Restore the gradebook from the start of ${date}?\n\nThis replaces the current grades on ALL synced devices with that day's copy. Anything entered since then will be lost.`
    )) return;
    setBusyBk(date);
    try {
      const st = await fetchBackup(getSyncCode(), date);
      if (!st) throw new Error("That backup is empty.");
      onRestore(st);
    } catch (e) {
      alert(`Sorry, that backup couldn't be restored (${e.message}).`);
    } finally {
      setBusyBk("");
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>Sync across devices</h2>
        <p className="hint">
          Pick a <strong>sync code</strong> (like a password — at least 6
          characters) and enter the same code on every device. Grades then
          save to the cloud automatically and stay identical on your phone
          and laptop. Keep the code private: it&apos;s the key to the gradebook.
        </p>
        <div className="field">
          <label>Sync code</label>
          <input
            type="text"
            autoFocus
            value={code}
            placeholder="e.g. megs-coop-2026"
            onChange={(e) => setCode(e.target.value.trim())}
          />
        </div>
        {sync.status === "error" && (
          <p style={{ color: "var(--red)", fontSize: 13 }}>{sync.message}</p>
        )}
        {on && (
          <div className="field">
            <label>Daily backups (kept 30 days)</label>
            {backups === null ? (
              <p className="hint">Loading…</p>
            ) : backups.length === 0 ? (
              <p className="hint">
                No backups yet — one is saved automatically each day the
                gradebook syncs.
              </p>
            ) : (
              <div className="preview-list">
                {backups.map((d) => (
                  <div key={d} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span style={{ flex: 1 }}>{d}</span>
                    <button className="btn small" disabled={!!busyBk} onClick={() => restore(d)}>
                      {busyBk === d ? "…" : "Restore"}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        <div className="modal-actions">
          {on && (
            <button className="btn danger" onClick={() => onSave("")}>Turn off sync</button>
          )}
          <button className="btn" onClick={onClose}>Cancel</button>
          <button
            className="btn primary"
            disabled={code.length < 6}
            onClick={() => onSave(code)}
          >
            {on ? "Update & sync" : "Turn on sync"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------- CSV export ----------

function buildCsv(cls, tab) {
  const rows = [];
  if (tab === "gt") {
    const colIds = GT_GROUPS.flatMap((g) => g.cols.map((_, i) => `gt.${g.key}.${i}`));
    const labels = GT_GROUPS.flatMap((g) => g.cols);
    rows.push(["Student", ...labels, "Pre-Placement Avg", "H&J Avg", "Final Grade %", "Final Level"]);
    for (const st of cls.students) {
      const r = calcStudent(cls.cells?.[st.id]);
      rows.push([
        st.name,
        ...colIds.map((id) => {
          const v = effPct(cls.cells?.[st.id]?.[id]);
          return v === null ? "" : v.toFixed(1);
        }),
        r.pp === null ? "" : r.pp.toFixed(1),
        r.hj === null ? "" : r.hj.toFixed(1),
        r.gtFinal === null ? "" : r.gtFinal.toFixed(1),
        r.gtFinal === null ? "" : pctToLevel(r.gtFinal),
      ]);
    }
  } else if (tab === "fj") {
    rows.push(["Student", ...FJ_WEEKS.map((w) => `Week ${w}`), "Average Level", "Average %"]);
    for (const st of cls.students) {
      const r = calcStudent(cls.cells?.[st.id]);
      rows.push([
        st.name,
        ...FJ_WEEKS.map((w) => {
          const cell = cls.cells?.[st.id]?.[`fj.${w}`];
          if (cell?.lv) return cell.lv;
          const v = effPct(cell);
          return v === null ? "" : v.toFixed(1);
        }),
        r.fjAvg === null ? "" : r.fjLevel,
        r.fjAvg === null ? "" : r.fjAvg.toFixed(1),
      ]);
    }
  } else {
    rows.push(["Student", ...FC_COLS.map((c) => `${c.label} (${Math.round(c.weight * 100)}%)`), "Final Level", "Final %"]);
    for (const st of cls.students) {
      const r = calcStudent(cls.cells?.[st.id]);
      rows.push([
        st.name,
        ...FC_COLS.map((c) => (r.fcParts[c.id] === null ? "" : r.fcParts[c.id].toFixed(1))),
        r.fcFinal === null ? "" : r.fcLevel,
        r.fcFinal === null ? "" : r.fcFinal.toFixed(1),
      ]);
    }
  }
  return rows;
}

// ---------- Roster upload (unchanged behaviour) ----------

function UploadModal({ onClose, onApply }) {
  const [students, setStudents] = useState([]);
  const [mode, setMode] = useState("replace");
  const [error, setError] = useState("");
  const [over, setOver] = useState(false);
  const fileRef = useRef(null);

  const handleFile = async (file) => {
    setError("");
    try {
      const name = file.name.toLowerCase();
      let parsed = [];
      if (/\.(xlsx|xls|csv|tsv|ods)$/.test(name)) {
        const XLSX = await import("xlsx");
        const buf = await file.arrayBuffer();
        const wb = XLSX.read(buf);
        const ws = wb.Sheets[wb.SheetNames[0]];
        parsed = parseRosterRows(XLSX.utils.sheet_to_json(ws, { header: 1, raw: false }));
      } else {
        parsed = parseRosterText(await file.text());
      }
      if (!parsed.length) {
        setError("Couldn't find any student names in that file. Try a CSV/Excel file with a Name column, or paste the names below.");
      }
      setStudents(parsed.slice(0, MAX_STUDENTS));
    } catch (e) {
      setError(`Sorry, that file couldn't be read (${e.message}).`);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>Upload student list</h2>
        <div
          className={`drop${over ? " over" : ""}`}
          onClick={() => fileRef.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            const f = e.dataTransfer.files?.[0];
            if (f) handleFile(f);
          }}
        >
          <strong>Drop a file here or click to choose</strong>
          <div className="hint">
            Excel (.xlsx), CSV, or text — like the &quot;Student List&quot; export from the school system
          </div>
          <input
            ref={fileRef}
            type="file"
            accept=".xlsx,.xls,.csv,.tsv,.txt,.ods"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleFile(f);
              e.target.value = "";
            }}
          />
        </div>

        <div className="field" style={{ marginTop: 14 }}>
          <label>…or paste names (one per line)</label>
          <textarea
            rows={4}
            style={{ border: "1px solid var(--pink-300)", borderRadius: 8, padding: 8, fontSize: 13, fontFamily: "inherit" }}
            placeholder={"Smith, Jordan\nLee, Casey"}
            onChange={(e) => {
              setError("");
              setStudents(parseRosterText(e.target.value).slice(0, MAX_STUDENTS));
            }}
          />
        </div>

        {error && <p style={{ color: "var(--red)", fontSize: 13 }}>{error}</p>}

        {students.length > 0 && (
          <>
            <p className="hint">
              Found <strong>{students.length}</strong> student{students.length === 1 ? "" : "s"}:
            </p>
            <div className="preview-list">
              {students.map((s) => (
                <div key={s.id}>
                  {s.name}
                  {s.grade ? ` · Gr ${s.grade}` : ""}
                  {s.sid ? ` · ID ${s.sid}` : ""}
                </div>
              ))}
            </div>
            <div className="field">
              <label>How should this update the class?</label>
              <select value={mode} onChange={(e) => setMode(e.target.value)}>
                <option value="replace">Replace the roster (clears existing grades)</option>
                <option value="add">Add new students, keep everything else</option>
              </select>
            </div>
          </>
        )}

        <div className="modal-actions">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={!students.length} onClick={() => onApply(students, mode)}>
            Apply to class
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------- Dance (ATC20) marking sheet ----------

function DanceTracker({ cls, course, results, setCell, removeStudent }) {
  const groups = course.groups;
  const storeKey = `megs-dn-collapsed-${course.code}`;
  const [collapsed, setCollapsed] = useState(() => {
    if (typeof window === "undefined") return {};
    try {
      return JSON.parse(localStorage.getItem(storeKey)) || {};
    } catch {
      return {};
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(storeKey, JSON.stringify(collapsed));
    } catch {}
  }, [collapsed, storeKey]);

  const isC = (k) => !!collapsed[k];
  const toggle = (k) => setCollapsed((c) => ({ ...c, [k]: !c[k] }));
  const span = (g) => (isC(g.key) ? 1 : g.cols.length);
  const byKey = Object.fromEntries(groups.map((g) => [g.key, g]));
  const sectionSpan = (sec) => sec.keys.reduce((a, k) => a + span(byKey[k]), 0);
  const arrow = (k) => (isC(k) ? "▸" : "▾");
  const pctLabel = (g) => `${Math.round(g.weight * 100)}%`;

  return (
    <>
      <p className="hint" style={{ margin: "0 0 8px" }}>
        Tip: click a section header (▾ Comprehension, Skills …) to collapse it to
        its average. Click a student&apos;s name for their printable grade report.
      </p>
      <div className="gb-wrap">
        <table className="coop">
          <thead>
            <tr className="hr1">
              <th className="name-col" rowSpan={3}>Student</th>
              <th className="rowtype-col" rowSpan={3}></th>
              {course.sections.map((sec) => (
                <th key={sec.label} className={sec.h} colSpan={sectionSpan(sec)}>{sec.label}</th>
              ))}
              <th className="h-purple" colSpan={2} rowSpan={2}>Averages</th>
              <th className="h-black" rowSpan={3}>Current Mark</th>
              <th rowSpan={3} className="x-col"></th>
            </tr>
            <tr className="hr2">
              {groups.map((g) => (
                <th
                  key={g.key}
                  className={`h-${g.theme === "black" ? "purple" : g.theme}-lt toggle`}
                  colSpan={span(g)}
                  onClick={() => toggle(g.key)}
                  title="Click to expand / collapse this section"
                >
                  {arrow(g.key)} {g.label} ({pctLabel(g)}){isC(g.key) ? ` · ${g.cols.length}` : ""}
                </th>
              ))}
            </tr>
            <tr className="hr3">
              {groups.map((g) =>
                isC(g.key) ? (
                  <th key={g.key} className={`sub h-${g.theme === "black" ? "purple" : g.theme}-lt`}>Avg</th>
                ) : (
                  g.cols.map((label, i) => (
                    <th key={`${g.key}.${i}`} className={`sub h-${g.theme === "black" ? "purple" : g.theme}-lt`}>
                      {label}
                      {g.colWeights ? ` (${g.colWeights[i]}%)` : ""}
                    </th>
                  ))
                )
              )}
              <th className="sub h-purple-lt">{course.termLabel}</th>
              <th className="sub h-purple-lt">{course.finLabel}</th>
            </tr>
          </thead>
          <tbody>
            {cls.students.map((st, idx) => {
              const r = results[st.id];
              const band = idx % 2 === 1 ? " band" : "";
              const cellFor = (id) => cls.cells?.[st.id]?.[id];
              const groupCells = (g, rowType) => {
                const ids = g.cols.map((_, i) => danceId(g.key, i));
                if (isC(g.key)) {
                  if (rowType !== "lv") return [];
                  const gAvg = r.groupAvg[g.key];
                  return [
                    <td key={g.key} rowSpan={3} className={`c-collapsed t-${g.theme === "black" ? "purple" : g.theme}`}>
                      {gAvg === null ? "—" : fmtPct(gAvg)}
                    </td>,
                  ];
                }
                return ids.map((id) =>
                  rowType === "lv" ? (
                    <td key={id} className="c-lv">
                      <LevelInput cell={cellFor(id)} onChange={(v) => setCell(st.id, id, "lv", v)} />
                    </td>
                  ) : rowType === "auto" ? (
                    <td key={id} className="c-auto"><AutoCell cell={cellFor(id)} /></td>
                  ) : (
                    <td key={id} className="c-pc">
                      <PctInput cell={cellFor(id)} onChange={(v) => setCell(st.id, id, "pc", v)} />
                    </td>
                  )
                );
              };
              return (
                <FragmentRows
                  key={st.id}
                  name={st.name}
                  band={band}
                  href={`/gradebook/student?id=${st.id}`}
                  onRemove={() => removeStudent(st)}
                  rows={[
                    {
                      type: "lv",
                      cells: groups.flatMap((g) => groupCells(g, "lv")),
                      trailing: (
                        <>
                          <ResultCell pct={r.term} cls="r-purple" />
                          <ResultCell pct={r.fin} cls="r-purple" />
                          <ResultCell pct={r.current} cls="r-black" />
                        </>
                      ),
                    },
                    { type: "auto", cells: groups.flatMap((g) => groupCells(g, "auto")) },
                    { type: "pc", cells: groups.flatMap((g) => groupCells(g, "pc")) },
                  ]}
                />
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

function DanceStudentView({ cls, course, results, setCell, idx, setIdx }) {
  const st = cls.students[idx];
  if (!st) return null;
  const r = results[st.id];
  const cellFor = (id) => cls.cells?.[st.id]?.[id];

  const EntryRow = ({ id, label }) => {
    const e = effPct(cellFor(id));
    return (
      <div className="sv-row">
        <span className="sv-label">{label}</span>
        <span className="sv-inputs">
          <LevelInput cell={cellFor(id)} onChange={(v) => setCell(st.id, id, "lv", v)} />
          <PctInput cell={cellFor(id)} onChange={(v) => setCell(st.id, id, "pc", v)} />
          <span className="sv-eff">{e === null ? "—" : fmtPct(e)}</span>
        </span>
      </div>
    );
  };

  const stat = (label, v) => (
    <div className="stat">
      <div className="label">{label}</div>
      <div className="value">{v === null ? "—" : `${fmtPct(v)} · ${pctToLevel(v)}`}</div>
    </div>
  );

  return (
    <div className="sv">
      <div className="sv-nav">
        <button className="btn" onClick={() => setIdx(Math.max(0, idx - 1))} disabled={idx === 0}>◀</button>
        <select value={st.id} onChange={(e) => setIdx(cls.students.findIndex((x) => x.id === e.target.value))}>
          {cls.students.map((x) => (
            <option key={x.id} value={x.id}>{x.name}</option>
          ))}
        </select>
        <button className="btn" onClick={() => setIdx(Math.min(cls.students.length - 1, idx + 1))} disabled={idx === cls.students.length - 1}>▶</button>
        <Link className="btn" href={`/gradebook/student?id=${st.id}`}>Report</Link>
      </div>

      <div className="stats sv-stats">
        {stat(course.termLabel, r.term)}
        {stat(course.apLabel, r.ap)}
        {stat(course.finLabel, r.fin)}
        {stat("Current Mark", r.current)}
      </div>

      <p className="hint sv-hint">Type a <strong>level</strong> (4+, 3, R …) in the first box <em>or</em> a <strong>percent</strong> in the second — the value on the right is what counts.</p>

      {course.groups.map((g) => (
        <section key={g.key} className={`sv-section t-${g.theme}`}>
          <h3>{g.label} ({Math.round(g.weight * 100)}%)</h3>
          {g.cols.map((label, i) => (
            <EntryRow
              key={i}
              id={danceId(g.key, i)}
              label={g.colWeights ? `${label} (${g.colWeights[i]}%)` : label}
            />
          ))}
        </section>
      ))}
    </div>
  );
}

function buildDanceCsv(cls, course) {
  const rows = [];
  const groups = course.groups;
  const colIds = groups.flatMap((g) => g.cols.map((_, i) => danceId(g.key, i)));
  const labels = groups.flatMap((g) => g.cols.map((c) => `${g.label}: ${c}`));
  rows.push([
    "Student", ...labels,
    ...groups.map((g) => `${g.label} Avg (${Math.round(g.weight * 100)}%)`),
    course.termLabel, "Current Mark %", "Current Level",
  ]);
  for (const st of cls.students) {
    const r = calcDance(cls.cells?.[st.id], course);
    rows.push([
      st.name,
      ...colIds.map((id) => {
        const v = effPct(cls.cells?.[st.id]?.[id]);
        return v === null ? "" : v.toFixed(1);
      }),
      ...groups.map((g) => (r.groupAvg[g.key] === null ? "" : r.groupAvg[g.key].toFixed(1))),
      r.term === null ? "" : r.term.toFixed(1),
      r.current === null ? "" : r.current.toFixed(1),
      r.current === null ? "" : pctToLevel(r.current),
    ]);
  }
  return rows;
}
