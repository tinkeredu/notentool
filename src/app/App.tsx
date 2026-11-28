import { useEffect, useState } from "react";
import { HashRouter, Routes, Route, Navigate, Link, useLocation } from "react-router-dom";
import { useVault } from "./useVault";
import { PinGate } from "./PinGate";
import { CoursesPage } from "./CoursesPage";
import { CoursePage } from "./CoursePage";
import { SettingsPage } from "./SettingsPage";
import { BesprechungPage } from "./BesprechungPage";
import { vault } from "../data/vault";
import { saveMeta } from "../data/db";
import { getSyncStatus, subscribeSyncStatus, synchronize, type SyncStatus } from "../data/sync";

export default function App() {
  useVault();
  useEffect(() => {
    document.documentElement.classList.toggle("dark", vault.meta?.theme === "dark");
  }, [vault.meta?.theme]);

  // Offline-first: lokale Writes gehen sofort in IndexedDB/Outbox; dieser
  // Debounce-Sync uebertragen sie bei vorhandener Verbindung zum SQL-Server.
  useEffect(() => {
    if (!vault.isUnlocked) return;
    let timer: number | undefined;
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => { void synchronize(); }, 1200);
    };
    const unsub = vault.subscribe(schedule);
    const syncNow = () => { void synchronize(); };
    window.addEventListener("online", syncNow);
    window.addEventListener("focus", syncNow);
    // Wenn der Server nur kurz nicht erreichbar war, gibt es oft kein
    // online-Event. Das Intervall holt solche Outbox-Staus und fremde
    // Server-Aenderungen ohne manuelles Sync nach.
    const retry = window.setInterval(syncNow, 30_000);
    void synchronize();
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(retry);
      unsub();
      window.removeEventListener("online", syncNow);
      window.removeEventListener("focus", syncNow);
    };
  }, [vault.isUnlocked]);

  if (!vault.isUnlocked) return <PinGate />;

  return (
    <HashRouter>
      <Shell />
    </HashRouter>
  );
}

function Shell() {
  const { pathname } = useLocation();
  const chromeless = pathname.includes("/besprechung/");
  return (
    <div className="min-h-dvh flex flex-col">
      {!chromeless && (
        <nav className="bg-white dark:bg-neutral-800 border-b px-4 py-2 flex items-center gap-4 sticky top-0 z-10 print:hidden">
          <Link to="/" className="font-semibold">tinkeredu</Link>
          <div className="ml-auto flex items-center gap-2">
            <button
              className="text-sm px-3 py-2 rounded-lg border"
              title="Dark Mode umschalten"
              onClick={async () => {
                vault.meta!.theme = vault.meta?.theme === "dark" ? "light" : "dark";
                document.documentElement.classList.toggle("dark", vault.meta!.theme === "dark");
                await saveMeta(vault.meta!);
              }}
            >
              {vault.meta?.theme === "dark" ? "☀" : "☾"}
            </button>
            <SyncBadge />
            <Link to="/settings" className="text-sm text-neutral-600 px-3 py-2">Einstellungen</Link>
            <button
              className="text-sm px-3 py-2 rounded-lg border"
              onClick={() => vault.lock()}
            >
              Sperren
            </button>
          </div>
        </nav>
      )}
      <main className={chromeless ? "flex-1" : "flex-1 p-4 max-w-6xl w-full mx-auto"}>
        <Routes>
          <Route path="/" element={<CoursesPage />} />
          <Route path="/course/:courseId/besprechung/:studentId" element={<BesprechungPage />} />
          <Route path="/course/:courseId/*" element={<CoursePage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/" />} />
        </Routes>
      </main>
    </div>
  );
}

function SyncBadge() {
  const [status, setStatus] = useState<SyncStatus | null>(null);
  useEffect(() => {
    const refresh = () => { void getSyncStatus().then(setStatus); };
    refresh();
    const unsubSync = subscribeSyncStatus(refresh);
    const unsubVault = vault.subscribe(refresh);
    const online = () => refresh();
    window.addEventListener("online", online);
    window.addEventListener("offline", online);
    return () => {
      unsubSync();
      unsubVault();
      window.removeEventListener("online", online);
      window.removeEventListener("offline", online);
    };
  }, []);
  if (!status || status.state === "nicht konfiguriert") return null;
  const color = status.state === "fehler" || status.state === "konflikte"
    ? "bg-red-500"
    : status.state === "offline" || status.pending > 0
      ? "bg-amber-500"
      : "bg-emerald-500";
  return (
    <Link to="/settings" title={status.detail}
      className="flex items-center gap-1 text-xs text-neutral-500 px-2 py-2 rounded-lg border">
      <span className={`inline-block w-2 h-2 rounded-full ${color}`} />
      Sync{status.pending > 0 ? ` ${status.pending}` : ""}
    </Link>
  );
}
