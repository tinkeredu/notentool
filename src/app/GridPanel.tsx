import { useMemo, useState, useSyncExternalStore } from "react";
import { vault } from "../data/vault";
import { useVault } from "./useVault";
import { pushUndo, undoLast, canUndo, peekLabel, subscribeUndo } from "../data/undo";
import { parseGrade, formatGrade, applyScale } from "../domain/grade";
import { displayAverage } from "../domain/calc";
import type { Course, GradeEntry, Student, TreeNode } from "../domain/types";

type AssessmentGroup = { label: string; items: TreeNode[] };

function assessmentGroupsOf(courseId: string): AssessmentGroup[] {
  const nodes = [...vault.nodes.values()].filter((n) => n.courseId === courseId);
  const groups: AssessmentGroup[] = [];
  const walk = (parentId: string | null, path: string[]) => {
    for (const n of nodes.filter((x) => x.parentId === parentId).sort((a, b) => a.name.localeCompare(b.name))) {
      if (n.kind === "assessment") {
        const label = path.join(" › ") || "Bewertungen";
        const last = groups[groups.length - 1];
        if (last?.label === label) last.items.push(n);
        else groups.push({ label, items: [n] });
      } else {
        walk(n.id, [...path, n.name]);
      }
    }
  };
  walk(null, []);
  return groups;
}

export function GridPanel({ course }: { course: Course }) {
  useVault();
  useSyncExternalStore(subscribeUndo, () => (canUndo() ? peekLabel() : "") ?? "");
  const [undoMsg, setUndoMsg] = useState("");
  const students = useMemo(
    () => [...vault.students.values()]
      .filter((s) => s.courseId === course.id)
      .sort((a, b) => a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName)),
    [course.id, vault.students],
  );
  const groups = useMemo(() => assessmentGroupsOf(course.id), [course.id, vault.nodes]);
  const assessments = useMemo(() => groups.flatMap((g) => g.items), [groups]);
  const courseNodes = useMemo(
    () => [...vault.nodes.values()].filter((n) => n.courseId === course.id),
    [course.id, vault.nodes],
  );
  const courseEntries = useMemo(
    () => [...vault.entries.values()].filter((e) => e.courseId === course.id),
    [course.id, vault.entries],
  );
  const entryBy = useMemo(() => {
    const m = new Map<string, GradeEntry>();
    for (const e of courseEntries) m.set(`${e.studentId}:${e.nodeId}`, e);
    return m;
  }, [courseEntries]);

  if (!students.length) {
    return <EmptyState title="Noch keine Schüler" text="Lege zuerst Schüler im Bereich „Schüler“ an." />;
  }
  if (!assessments.length) {
    return <EmptyState title="Noch keine Arbeiten" text="Lege zuerst Kategorien und Arbeiten im Bereich „Notenbaum“ an." />;
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Erfassung</h2>
          <p className="text-sm text-neutral-500">Tippe eine Zelle an, um Note, Status und Kommentar zu bearbeiten.</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            className="min-h-10 rounded-full border px-3 text-sm disabled:opacity-40"
            disabled={!canUndo()}
            onClick={async () => {
              const label = await undoLast();
              setUndoMsg(label ? `Rückgängig: ${label}` : "");
              setTimeout(() => setUndoMsg(""), 3000);
            }}
          >
            Rückgängig{peekLabel() ? `: ${peekLabel()}` : ""}
          </button>
          {undoMsg && <span className="text-sm text-neutral-500">{undoMsg}</span>}
        </div>
      </div>
      <div className="overflow-auto rounded-2xl border bg-white shadow-sm">
        <table className="min-w-full border-collapse text-sm">
          <thead>
            <tr className="bg-neutral-50">
              <th rowSpan={2} className="sticky left-0 z-20 min-w-44 border-b border-r bg-neutral-50 px-3 py-2 text-left font-medium">
                Schüler
              </th>
              {groups.map((group, i) => (
                <th key={`${group.label}-${i}`} colSpan={group.items.length} className="border-b border-r px-2 py-1.5 text-center text-xs font-medium text-neutral-500">
                  {group.label}
                </th>
              ))}
              <th rowSpan={2} className="border-b border-r px-2 py-2 text-center font-medium">Ø</th>
              <th rowSpan={2} className="border-b px-2 py-2 text-center font-medium">Vorschlag</th>
            </tr>
            <tr className="bg-white">
              {assessments.map((a) => (
                <th key={a.id} className="min-w-28 border-b border-r px-2 py-2 text-center font-medium">
                  <div className="leading-tight">{a.name}</div>
                  {a.maxPoints ? <div className="text-xs font-normal text-neutral-400">/{a.maxPoints} P.</div> : null}
                  {a.date ? <div className="text-xs font-normal text-neutral-400">{a.date}</div> : null}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {students.map((s, rowIndex) => (
              <tr key={s.id} className={rowIndex % 2 ? "bg-neutral-50/70" : "bg-white"}>
                <th className="sticky left-0 z-10 border-b border-r bg-inherit px-3 py-2 text-left font-normal whitespace-nowrap">
                  {s.lastName}, {s.firstName}
                </th>
                {assessments.map((a) => (
                  <Cell
                    key={a.id} course={course} student={s} node={a}
                    entry={entryBy.get(`${s.id}:${a.id}`)}
                  />
                ))}
                <AvgCell course={course} student={s} nodes={courseNodes} entries={courseEntries} />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function EmptyState({ title, text }: { title: string; text: string }) {
  return (
    <div className="rounded-2xl border border-dashed bg-white p-8 text-center">
      <h2 className="font-medium">{title}</h2>
      <p className="mt-1 text-sm text-neutral-500">{text}</p>
    </div>
  );
}

function AvgCell({ course, student, nodes, entries }: {
  course: Course; student: Student; nodes: TreeNode[]; entries: GradeEntry[];
}) {
  const avg = displayAverage(nodes, entries, student.id, course.gradingMode);
  const color = avg === null
    ? ""
    : course.gradingMode === "points"
      ? avg >= 11 ? "text-emerald-700" : avg <= 5 ? "text-red-700" : "text-neutral-800"
      : avg <= 2.5 ? "text-emerald-700" : avg >= 4.5 ? "text-red-700" : "text-neutral-800";
  return (
    <>
      <td className="border-b border-r px-2 py-2 text-center text-neutral-500">{avg === null ? "—" : avg.toFixed(2).replace(".", ",")}</td>
      <td className={`border-b px-2 py-2 text-center font-semibold ${color}`}>
        {avg === null ? "—" : course.gradingMode === "points" ? avg.toFixed(1) : formatGrade(avg)}
      </td>
    </>
  );
}

function Cell({ course, student, node, entry }: {
  course: Course; student: Student; node: TreeNode; entry?: GradeEntry;
}) {
  const [open, setOpen] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const status = entry?.status ?? null;
  const tasks = node.taskMaxes && node.taskMaxes.length > 1 ? node.taskMaxes : null;

  const display = entry
    ? entry.status === "excused" ? "ent."
      : entry.status === "unexcused" ? "unent."
      : course.gradingMode === "points" ? `${entry.points ?? ""} P.`
      : entry.value !== null ? formatGrade(entry.value) : ""
    : "";

  const save = async (patch: Partial<GradeEntry>) => {
    const prev = entry ?? [...vault.entries.values()].find(
      (e) => e.courseId === course.id && e.studentId === student.id && e.nodeId === node.id,
    );
    const next: GradeEntry = {
      id: prev?.id ?? `${course.id}:${student.id}:${node.id}`,
      courseId: course.id, studentId: student.id, nodeId: node.id,
      status: "graded", value: null, points: null, comment: "",
      ...prev, ...patch, updatedAt: 0, updatedBy: "",
    };
    await vault.put("entries", next);
    pushUndo({
      label: `${student.lastName} · ${node.name}`,
      undo: async () => {
        if (prev) await vault.put("entries", prev);
        else await vault.remove("entries", next.id);
      },
    });
  };

  const saveMainValue = async (raw: string, comment: string): Promise<boolean> => {
    const t = raw.trim();
    if (!t) {
      // Leer gelassen bedeutet im Editor „unverändert“ — sonst würde schon das
      // Oeffnen zum Kommentieren eine vorhandene Bewertung versehentlich ersetzen.
      if (entry) await save({ comment });
      return true;
    }
    if (node.maxPoints) {
      const p = Number(t.replace(",", "."));
      if (!Number.isFinite(p) || p < 0 || p > node.maxPoints) return false;
      const scale = vault.scales.get(node.scaleId ?? course.scaleId ?? "");
      const g = scale ? applyScale((p / node.maxPoints) * 100, scale.thresholds) : null;
      await save(course.gradingMode === "points"
        ? { status: "graded", points: g, value: null, taskPoints: null, comment }
        : { status: "graded", value: g, points: null, taskPoints: null, comment });
      return true;
    }
    if (course.gradingMode === "points") {
      const p = Number(t.replace(",", "."));
      if (!Number.isFinite(p) || p < 0 || p > 15) return false;
      await save({ status: "graded", points: p, value: null, taskPoints: null, comment });
    } else {
      const v = parseGrade(t);
      if (v === null) return false;
      await save({ status: "graded", value: v, points: null, taskPoints: null, comment });
    }
    return true;
  };

  const saveTaskValues = async (values: string[], comment: string): Promise<boolean> => {
    if (!tasks) return false;
    const vals = tasks.map((_, i) => {
      const t = (values[i] ?? "").trim().replace(",", ".");
      return t === "" ? null : Number(t);
    });
    if (vals.some((v, i) => v !== null && (!Number.isFinite(v) || v < 0 || v > tasks[i]))) return false;
    const allEmpty = vals.every((v) => v === null);
    const sum = vals.reduce<number>((a, v) => a + (v ?? 0), 0);
    const totalMax = tasks.reduce((a, b) => a + b, 0);
    const scale = vault.scales.get(node.scaleId ?? course.scaleId ?? "");
    const g = scale ? applyScale((sum / totalMax) * 100, scale.thresholds) : null;
    if (allEmpty) {
      if (entry) await save({ comment });
    } else {
      await save(course.gradingMode === "points"
        ? { status: "graded", points: g, value: null, taskPoints: vals, comment }
        : { status: "graded", value: g, points: null, taskPoints: vals, comment });
    }
    return true;
  };

  const cellTone = status === "unexcused"
    ? "bg-red-50 text-red-700 ring-red-200"
    : status === "excused"
      ? "bg-amber-50 text-amber-800 ring-amber-200"
      : entry
        ? "bg-blue-50/70 text-blue-900 ring-blue-100"
        : "bg-white text-neutral-400 ring-transparent hover:bg-neutral-50";

  return (
    <>
      <td className="border-b border-r p-1 text-center">
        <button
          type="button"
          className={`min-h-12 w-full rounded-lg px-2 ring-1 transition-colors ${cellTone}`}
          onClick={() => { setInvalid(false); setOpen(true); }}
        >
          <span className="block text-base font-medium leading-5">{display || "·"}</span>
          {entry?.comment && <span className="mt-0.5 block truncate text-xs font-normal text-neutral-500">{entry.comment}</span>}
        </button>
      </td>
      {open && (
        <CellEditor
          course={course} student={student} node={node} entry={entry} tasks={tasks}
          invalid={invalid}
          onClose={() => setOpen(false)}
          onSave={async (mode, raw, taskValues, comment) => {
            let ok = true;
            if (mode === "excused" || mode === "unexcused") {
              await save({ status: mode, value: null, points: null, taskPoints: null, comment });
            } else if (tasks) {
              ok = await saveTaskValues(taskValues, comment);
            } else {
              ok = await saveMainValue(raw, comment);
            }
            setInvalid(!ok);
            if (ok) setOpen(false);
          }}
        />
      )}
    </>
  );
}

function CellEditor({ course, student, node, entry, tasks, invalid, onClose, onSave }: {
  course: Course;
  student: Student;
  node: TreeNode;
  entry?: GradeEntry;
  tasks: number[] | null;
  invalid: boolean;
  onClose: () => void;
  onSave: (mode: "graded" | "excused" | "unexcused", raw: string, taskValues: string[], comment: string) => Promise<void>;
}) {
  const initialRaw = entry?.status === "graded" && !node.maxPoints
    ? course.gradingMode === "points" ? String(entry.points ?? "") : entry.value !== null ? formatGrade(entry.value) : ""
    : "";
  const [mode, setMode] = useState<"graded" | "excused" | "unexcused">(entry?.status ?? "graded");
  const [raw, setRaw] = useState(initialRaw);
  const [taskValues, setTaskValues] = useState<string[]>(() => tasks?.map((_, i) => String(entry?.taskPoints?.[i] ?? "")) ?? []);
  const [comment, setComment] = useState(entry?.comment ?? "");
  const [busy, setBusy] = useState(false);

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/35 p-4" onClick={onClose}>
      <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4">
          <h3 className="text-lg font-semibold">{node.name}</h3>
          <p className="text-sm text-neutral-500">{student.lastName}, {student.firstName}{node.maxPoints ? ` · maximal ${node.maxPoints} Punkte` : ""}</p>
        </div>
        <div className="mb-4 grid grid-cols-3 gap-2">
          {([
            ["graded", "Bewertet"],
            ["excused", "Entschuldigt"],
            ["unexcused", "Unentschuldigt"],
          ] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={`min-h-11 rounded-xl border px-2 text-sm ${mode === value ? "border-blue-500 bg-blue-50 font-medium text-blue-700" : "text-neutral-600"}`}
              onClick={() => setMode(value)}
            >
              {label}
            </button>
          ))}
        </div>
        {mode === "graded" && (
          tasks ? (
            <div className="mb-4 space-y-2">
              {tasks.map((max, i) => (
                <label key={i} className="flex items-center gap-3 text-sm">
                  <span className="w-20 text-neutral-500">Aufgabe {i + 1}</span>
                  <input
                    autoFocus={i === 0}
                    className="min-h-11 w-24 rounded-lg border px-3 text-center"
                    inputMode="decimal"
                    value={taskValues[i] ?? ""}
                    onChange={(e) => {
                      const next = [...taskValues];
                      next[i] = e.target.value;
                      setTaskValues(next);
                    }}
                  />
                  <span className="text-neutral-400">/ {max}</span>
                </label>
              ))}
            </div>
          ) : (
            <label className="mb-4 block text-sm">
              <span className="mb-1 block text-neutral-500">{node.maxPoints ? "Erreichte Punkte" : course.gradingMode === "points" ? "Punkte 0–15" : "Note"}</span>
              <input
                autoFocus
                className="min-h-12 w-full rounded-xl border px-4 text-center text-lg"
                inputMode="decimal"
                value={raw}
                placeholder={node.maxPoints ? `0–${node.maxPoints} · leer = unverändert` : course.gradingMode === "points" ? "0–15" : "z. B. 2, 2- oder 3+"}
                onChange={(e) => setRaw(e.target.value)}
              />
            </label>
          )
        )}
        <label className="mb-4 block text-sm">
          <span className="mb-1 block text-neutral-500">Kommentar</span>
          <textarea
            className="min-h-20 w-full rounded-xl border px-3 py-2"
            value={comment}
            placeholder="optional"
            onChange={(e) => setComment(e.target.value)}
          />
        </label>
        {invalid && <p className="mb-3 text-sm text-red-600">Eingabe passt nicht zum erlaubten Wertebereich.</p>}
        <div className="flex gap-2">
          <button
            type="button"
            disabled={busy}
            className="min-h-11 flex-1 rounded-xl bg-blue-600 px-4 font-medium text-white disabled:opacity-50"
            onClick={async () => {
              setBusy(true);
              try { await onSave(mode, raw, taskValues, comment); }
              finally { setBusy(false); }
            }}
          >
            Speichern
          </button>
          <button type="button" className="min-h-11 rounded-xl border px-4" onClick={onClose}>Abbrechen</button>
        </div>
      </div>
    </div>
  );
}
