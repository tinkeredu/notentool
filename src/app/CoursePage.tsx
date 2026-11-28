import { NavLink, Navigate, Route, Routes, useParams } from "react-router-dom";
import { useVault } from "./useVault";
import { vault } from "../data/vault";
import { BackupBanner } from "./BackupBanner";
import { StudentsPanel } from "./StudentsPanel";
import { TreePanel } from "./TreePanel";
import { GridPanel } from "./GridPanel";
import { EvalPanel } from "./EvalPanel";
import { ScalePanel } from "./ScalePanel";
import { ExportPanel } from "./ExportPanel";
import { PrintPanel } from "./PrintPanel";
import { AnalysisPanel } from "./AnalysisPanel";
import { EverydayPanel } from "./EverydayPanel";

const NAV_GROUPS = [
  {
    title: "Arbeiten",
    items: [
      { to: "raster", label: "Erfassung" },
      { to: "schueler", label: "Schüler" },
      { to: "baum", label: "Notenbaum" },
      { to: "auswertung", label: "Auswertung" },
    ],
  },
  {
    title: "Einrichten & mehr",
    items: [
      { to: "skala", label: "Skala" },
      { to: "analyse", label: "Analyse" },
      { to: "alltag", label: "Alltag" },
      { to: "export", label: "Export" },
      { to: "druck", label: "Druck" },
    ],
  },
];

const ACCENTS = ["bg-blue-500", "bg-emerald-500", "bg-violet-500", "bg-amber-500", "bg-rose-500", "bg-cyan-500"];

function accentFor(id: string): string {
  let hash = 0;
  for (const ch of id) hash = (hash + ch.charCodeAt(0)) % 997;
  return ACCENTS[hash % ACCENTS.length];
}

export function CoursePage() {
  useVault();
  const { courseId } = useParams();
  const course = courseId ? vault.courses.get(courseId) : undefined;
  if (!course) return <Navigate to="/" />;

  const studentCount = [...vault.students.values()].filter((s) => s.courseId === course.id).length;
  const assessmentCount = [...vault.nodes.values()].filter((n) => n.courseId === course.id && n.kind === "assessment").length;
  const accent = accentFor(course.id);

  return (
    <div className="lg:grid lg:grid-cols-[235px_minmax(0,1fr)] lg:gap-5 space-y-4 lg:space-y-0">
      <aside className="lg:sticky lg:top-16 lg:self-start">
        <div className="overflow-hidden rounded-2xl border bg-white shadow-sm">
          <div className={`h-2 ${accent}`} />
          <div className="p-4">
            <h1 className="text-xl font-semibold leading-tight">{course.name}</h1>
            <p className="mt-1 text-sm text-neutral-500">
              {studentCount} Schüler · {assessmentCount} Arbeiten · {course.gradingMode === "points" ? "Punkte 0–15" : "Noten 1–6"}
            </p>
          </div>
          <nav className="flex gap-1 overflow-x-auto border-t p-2 lg:block lg:space-y-4 lg:overflow-visible lg:p-3">
            {NAV_GROUPS.map((group) => (
              <div key={group.title} className="flex gap-1 lg:block lg:space-y-1">
                <div className="hidden px-2 pb-1 text-xs font-medium uppercase tracking-wide text-neutral-400 lg:block">
                  {group.title}
                </div>
                {group.items.map((item) => (
                  <NavLink
                    key={item.to}
                    to={`/course/${course.id}/${item.to}`}
                    className={({ isActive }) =>
                      `whitespace-nowrap rounded-xl px-3 py-2.5 text-sm min-h-11 flex items-center lg:w-full ${
                        isActive
                          ? "bg-blue-50 font-medium text-blue-700 ring-1 ring-blue-100"
                          : "text-neutral-600 hover:bg-neutral-50"
                      }`
                    }
                  >
                    {item.label}
                  </NavLink>
                ))}
              </div>
            ))}
          </nav>
        </div>
      </aside>
      <section className="min-w-0 space-y-4">
        <BackupBanner />
        <Routes>
          <Route index element={<Navigate to="raster" replace />} />
          <Route path="raster" element={<GridPanel course={course} />} />
          <Route path="schueler" element={<StudentsPanel course={course} />} />
          <Route path="baum" element={<TreePanel course={course} />} />
          <Route path="skala" element={<ScalePanel course={course} />} />
          <Route path="auswertung" element={<EvalPanel course={course} />} />
          <Route path="analyse" element={<AnalysisPanel course={course} />} />
          <Route path="alltag" element={<EverydayPanel course={course} />} />
          <Route path="export" element={<ExportPanel course={course} />} />
          <Route path="druck" element={<PrintPanel course={course} />} />
        </Routes>
      </section>
    </div>
  );
}
