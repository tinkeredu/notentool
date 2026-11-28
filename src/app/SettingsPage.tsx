import { useEffect, useRef, useState } from "react";
import { vault } from "../data/vault";
import { useVault } from "./useVault";
import { exportBackup, importBackup, downloadBlob, requestPersistentStorage } from "../data/exchange";
import {
  clearServerConfig,
  describeRow,
  getServerConfig,
  getSyncStatus,
  listServerSnapshots,
  listSnapshots,
  resolveServerConflict,
  restoreServerSnapshot,
  restoreSnapshot,
  publishVaultMeta,
  saveServerConfig,
  subscribeSyncStatus,
  synchronize,
  takeSnapshot,
  testServerConnection,
  uploadServerSnapshot,
  type SyncStatus,
} from "../data/sync";
import { db, saveMeta, setMetaValue, type SnapshotRow } from "../data/db";
import type { ConflictRow } from "../data/db";

export function SettingsPage() {
  useVault();
  const [msg, setMsg] = useState("");
  const [importPin, setImportPin] = useState("");
  const [pendingFile, setPendingFile] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [pinOld, setPinOld] = useState("");
  const [pinNew, setPinNew] = useState("");
  const [reminderDays, setReminderDays] = useState(String(vault.meta?.backupReminderDays ?? 7));

  return (
    <div className="space-y-6 max-w-2xl">
      <h1 className="text-xl font-semibold">Einstellungen</h1>
      {msg && <p className="text-sm bg-blue-50 border border-blue-200 rounded-lg p-3">{msg}</p>}

      <section className="bg-white border rounded-xl p-4 space-y-3">
        <h2 className="font-medium">Backup als Datei</h2>
        <p className="text-sm text-neutral-500">
          Letztes Backup: {vault.meta?.lastBackupAt
            ? new Date(vault.meta.lastBackupAt).toLocaleString("de-DE")
            : "nie"}
        </p>
        <label className="text-sm flex items-center gap-2">
          Backup-Erinnerung alle
          <input className="border rounded px-2 py-1 w-16" inputMode="numeric"
            value={reminderDays}
            onChange={(e) => setReminderDays(e.target.value)}
            onBlur={async () => {
              const d = Math.max(1, Number(reminderDays) || 7);
              vault.meta!.backupReminderDays = d;
              await saveMeta(vault.meta!);
              setReminderDays(String(d));
            }} />
          Tage
        </label>
        <div className="flex flex-wrap gap-2">
          <button className="min-h-11 px-4 rounded-lg bg-blue-600 text-white text-sm font-medium"
            onClick={async () => {
              const blob = await exportBackup();
              downloadBlob(blob, `tinkeredu-backup-${new Date().toISOString().slice(0, 10)}.json`);
              setMsg("Verschlüsseltes Backup heruntergeladen.");
            }}>
            Verschlüsseltes Backup herunterladen
          </button>
          <button className="min-h-11 px-4 rounded-lg border text-sm"
            onClick={() => fileRef.current?.click()}>
            Backup wiederherstellen
          </button>
          <input type="file" accept=".json" hidden ref={fileRef}
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) setPendingFile(await f.text());
              e.target.value = "";
            }} />
        </div>
        {pendingFile && (
          <div className="border-t pt-3 space-y-2">
            <p className="text-sm text-red-600">
              Achtung: Der Import ersetzt <strong>alle</strong> aktuellen Daten. PIN des Backups eingeben:
            </p>
            <div className="flex gap-2">
              <input type="password" className="border rounded-lg px-3 py-2 min-h-11"
                placeholder="Backup-PIN" value={importPin} onChange={(e) => setImportPin(e.target.value)} />
              <button className="min-h-11 px-4 rounded-lg bg-red-600 text-white text-sm"
                onClick={async () => {
                  const res = await importBackup(pendingFile, importPin);
                  setPendingFile(null); setImportPin("");
                  if (res.ok) {
                    setMsg("Backup wiederhergestellt. Die Daten werden beim nächsten Sync zum Server übertragen.");
                    window.location.reload();
                  } else setMsg(res.reason ?? "Import fehlgeschlagen.");
                }}>Ersetzen</button>
              <button className="min-h-11 px-3 rounded-lg border text-sm"
                onClick={() => { setPendingFile(null); setImportPin(""); }}>Abbrechen</button>
            </div>
          </div>
        )}
      </section>

      <section className="bg-white border rounded-xl p-4 space-y-3">
        <h2 className="font-medium">PIN ändern</h2>
        <div className="flex flex-wrap gap-2">
          <input type="password" className="border rounded-lg px-3 py-2 min-h-11"
            placeholder="Aktuelle PIN" value={pinOld} onChange={(e) => setPinOld(e.target.value)} />
          <input type="password" className="border rounded-lg px-3 py-2 min-h-11"
            placeholder="Neue PIN" value={pinNew} onChange={(e) => setPinNew(e.target.value)} />
          <button className="min-h-11 px-4 rounded-lg border text-sm"
            onClick={async () => {
              const { unlock } = await import("../data/crypto");
              const m = vault.meta!;
              const probe = await unlock(pinOld, m.pinSalt, m.pinIterations, m.pinVerifier);
              if (!probe) { setMsg("Aktuelle PIN falsch."); return; }
              await vault.changePin(pinNew);
              let published = true;
              try { await publishVaultMeta(); }
              catch {
                published = false;
                await setMetaValue("vaultMetaDirty", true);
              }
              setPinOld(""); setPinNew("");
              setMsg(published
                ? "PIN geändert. Der Master-Key wurde nur neu eingewickelt; vorhandene Daten bleiben unverändert lesbar."
                : "PIN lokal geändert, aber der Server ist nicht erreichbar. Die Vault-Daten werden beim nächsten Sync nachgezogen.");
            }}>Ändern</button>
        </div>
        <p className="text-xs text-neutral-400">
          Ohne PIN sind die Daten unleserlich. Nach einem PIN-Wechsel sollten andere Geräte einmal online synchronisieren;
          falls sie die neue PIN noch nicht kennen, einmal mit der bisherigen PIN entsperren und synchronisieren.
        </p>
      </section>

      <section className="bg-white border rounded-xl p-4 space-y-2">
        <h2 className="font-medium">Speicher</h2>
        <p className="text-sm text-neutral-500">
          Die App arbeitet offline mit einem verschlüsselten IndexedDB-Zwischenspeicher.
          Der SQL-Server ist die zusätzliche zentrale Kopie; Datei-Backups bleiben als unabhängige Absicherung wichtig.
        </p>
        <button className="min-h-11 px-4 rounded-lg border text-sm"
          onClick={async () => {
            const ok = await requestPersistentStorage();
            setMsg(ok ? "Persistenter Speicher wurde gewährt." : "Persistenter Speicher wurde abgelehnt — regelmäßig Backups erstellen!");
          }}>
          Persistenten Speicher anfordern
        </button>
        <p className="text-xs text-neutral-400">Geräte-ID: {vault.meta?.deviceId}</p>
      </section>

      <SnapshotsSection setMsg={setMsg} />
      <SqlSyncSection setMsg={setMsg} />
    </div>
  );
}

function SnapshotsSection({ setMsg }: { setMsg: (m: string) => void }) {
  useVault();
  const [snaps, setSnaps] = useState<SnapshotRow[]>([]);
  const [serverSnaps, setServerSnaps] = useState<{ id: number; createdAt: number }[]>([]);
  const refresh = async () => {
    setSnaps(await listSnapshots());
    try { setServerSnaps(await listServerSnapshots()); } catch { setServerSnaps([]); }
  };
  useEffect(() => { void refresh(); }, []);

  return (
    <section className="bg-white border rounded-xl p-4 space-y-3">
      <h2 className="font-medium">Wiederherstellungspunkte</h2>
      <p className="text-sm text-neutral-500">
        Lokal rotierend (max. 10) und zusätzlich auf dem SQL-Server. Inhalte bleiben verschlüsselt.
      </p>
      <div className="flex flex-wrap gap-2">
        <button className="min-h-11 px-4 rounded-lg border text-sm"
          onClick={async () => { await takeSnapshot(); await refresh(); }}>
          Lokalen Snapshot erstellen
        </button>
        <button className="min-h-11 px-4 rounded-lg border text-sm"
          onClick={async () => {
            try {
              await uploadServerSnapshot();
              setMsg("Server-Snapshot hochgeladen.");
              await refresh();
            } catch (error) {
              setMsg(error instanceof Error ? error.message : "Server-Snapshot fehlgeschlagen.");
            }
          }}>
          Server-Snapshot erstellen
        </button>
      </div>
      <div className="grid md:grid-cols-2 gap-4">
        <div>
          <h3 className="text-sm font-medium mb-1">Lokal</h3>
          <ul className="divide-y">
            {snaps.map((s) => (
              <li key={s.id} className="py-2 flex items-center gap-3 text-sm">
                <span>{new Date(s.createdAt).toLocaleString("de-DE")}</span>
                <span className="text-neutral-400">{s.rows.length} Datensätze</span>
                <button className="ml-auto text-xs text-red-600 px-2 py-1"
                  onClick={async () => {
                    if (!confirm("Auf diesen Snapshot zurücksetzen? Aktueller Stand wird überschrieben.")) return;
                    await restoreSnapshot(s.id);
                    window.location.reload();
                  }}>Wiederherstellen</button>
              </li>
            ))}
            {snaps.length === 0 && <li className="py-2 text-sm text-neutral-400">Keine lokalen Snapshots.</li>}
          </ul>
        </div>
        <div>
          <h3 className="text-sm font-medium mb-1">SQL-Server</h3>
          <ul className="divide-y">
            {serverSnaps.map((s) => (
              <li key={s.id} className="py-2 flex items-center gap-3 text-sm">
                <span>{new Date(s.createdAt).toLocaleString("de-DE")}</span>
                <button className="ml-auto text-xs text-red-600 px-2 py-1"
                  onClick={async () => {
                    if (!confirm("Server-Snapshot wiederherstellen? Aktueller Stand wird überschrieben.")) return;
                    await restoreServerSnapshot(s.id);
                    window.location.reload();
                  }}>Wiederherstellen</button>
              </li>
            ))}
            {serverSnaps.length === 0 && <li className="py-2 text-sm text-neutral-400">Keine Server-Snapshots.</li>}
          </ul>
        </div>
      </div>
    </section>
  );
}

function SqlSyncSection({ setMsg }: { setMsg: (m: string) => void }) {
  const [serverUrl, setServerUrl] = useState("");
  const [token, setToken] = useState("");
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [conflicts, setConflicts] = useState<ConflictRow[]>([]);
  const [desc, setDesc] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const refresh = async () => {
    setStatus(await getSyncStatus());
    const rows = await db.conflicts.orderBy("createdAt").reverse().toArray();
    setConflicts(rows);
    for (const c of rows) {
      void describeRow(c.current).then((text) => setDesc((d) => ({ ...d, [`${c.conflictId}-server`]: text })));
      void describeRow(c.incoming).then((text) => setDesc((d) => ({ ...d, [`${c.conflictId}-local`]: text })));
    }
  };

  useEffect(() => {
    void getServerConfig().then((cfg) => {
      setServerUrl(cfg?.serverUrl ?? "");
      setToken(cfg?.token ?? "");
    });
    void refresh();
    return subscribeSyncStatus(() => { void refresh(); });
  }, []);

  const runSync = async () => {
    setBusy(true);
    try {
      const report = await synchronize();
      setMsg(report.message);
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="bg-white border rounded-xl p-4 space-y-3">
      <h2 className="font-medium">SQL-Synchronisation</h2>
      <p className="text-sm text-neutral-500">
        Zentrale SQL-Datenbank plus Offline-Outbox. Der Server speichert nur verschlüsselte Datensätze;
        Konflikte bei gleichzeitiger Änderung desselben Datensatzes werden hier einzeln entschieden.
      </p>
      {status && (
        <div className="text-sm bg-neutral-50 border rounded-lg p-3 space-y-1">
          <p><strong>Status:</strong> {status.detail}</p>
          <p className="text-neutral-500">
            Letzter Sync: {status.lastSyncAt ? new Date(status.lastSyncAt).toLocaleString("de-DE") : "nie"}
            {" · "}Wartend: {status.pending}{" · "}Konflikte: {status.conflicts}
          </p>
        </div>
      )}

      <div className="grid gap-2">
        <label className="text-sm">Server-URL
          <input className="mt-1 w-full border rounded-lg px-3 py-2 min-h-11" placeholder="https://example.de/notentool"
            value={serverUrl} onChange={(e) => setServerUrl(e.target.value)} />
        </label>
        <label className="text-sm">Sync-Token
          <input type="password" className="mt-1 w-full border rounded-lg px-3 py-2 min-h-11" placeholder="Token aus config.php"
            value={token} onChange={(e) => setToken(e.target.value)} />
        </label>
      </div>
      <div className="flex flex-wrap gap-2">
        <button disabled={busy} className="min-h-11 px-4 rounded-lg border text-sm disabled:opacity-50"
          onClick={async () => {
            try {
              await saveServerConfig({ serverUrl, token });
              setMsg(await testServerConnection({ serverUrl, token }));
              await refresh();
            } catch (error) {
              setMsg(error instanceof Error ? error.message : "Verbindung fehlgeschlagen.");
            }
          }}>
          Speichern & Verbindung testen
        </button>
        <button disabled={busy} className="min-h-11 px-4 rounded-lg bg-blue-600 text-white text-sm disabled:opacity-50"
          onClick={runSync}>
          Jetzt synchronisieren
        </button>
        <button className="min-h-11 px-4 rounded-lg border text-sm text-red-600"
          onClick={async () => {
            if (!confirm("Serververbindung auf diesem Gerät entfernen? Lokale Daten bleiben erhalten.")) return;
            await clearServerConfig();
            setServerUrl(""); setToken("");
            await refresh();
          }}>
          Verbindung entfernen
        </button>
      </div>

      {conflicts.length > 0 && (
        <div className="border-t pt-3 space-y-2">
          <h3 className="text-sm font-medium text-red-600">{conflicts.length} Konflikte — einzeln entscheiden</h3>
          {conflicts.map((c) => (
            <div key={c.conflictId} className="border rounded-lg p-3 text-xs space-y-2">
              <p className="text-neutral-500">
                Tabelle {c.table} · Datensatz {c.entityId.slice(0, 8)}… · {new Date(c.createdAt).toLocaleString("de-DE")}
              </p>
              <div className="grid md:grid-cols-2 gap-2">
                <button className="text-left border rounded-lg p-3 bg-white min-h-11"
                  onClick={async () => {
                    await resolveServerConflict(c.conflictId, "current");
                    setMsg("Server-Stand übernommen.");
                    await refresh();
                  }}>
                  <strong>Server-Stand behalten</strong><br />
                  <span className="text-neutral-500">{new Date(c.current.updatedAt).toLocaleString("de-DE")}</span><br />
                  <code className="break-all">{desc[`${c.conflictId}-server`] ?? "…"}</code>
                </button>
                <button className="text-left border rounded-lg p-3 bg-white min-h-11"
                  onClick={async () => {
                    await resolveServerConflict(c.conflictId, "incoming");
                    setMsg("Dieser Geräte-Stand wurde auf den Server übernommen.");
                    await refresh();
                  }}>
                  <strong>Dieses Gerät durchsetzen</strong><br />
                  <span className="text-neutral-500">{new Date(c.incoming.updatedAt).toLocaleString("de-DE")}</span><br />
                  <code className="break-all">{desc[`${c.conflictId}-local`] ?? "…"}</code>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
