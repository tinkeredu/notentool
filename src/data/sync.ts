// SQL-Synchronisation mit Offline-Outbox.
// Der Server ist ein Zero-Knowledge-Speicher: Er sieht nur IDs, Zeitstempel,
// Revisionen und AES-GCM-Ciphertext. Die fachlichen Daten bleiben clientseitig
// mit der PIN verschlüsselt. Offline geschriebene Änderungen landen zuerst in
// der IndexedDB-Outbox und werden beim nächsten Sync revisioniert hochgeladen.

import { db, getMetaValue, setMetaValue, type ConflictRow, type EncryptedRow, type SnapshotRow } from "./db";
import { vault } from "./vault";
import type { TableName, VaultMeta } from "../domain/types";

const MAX_SNAPSHOTS = 10;

export type ServerConfig = { serverUrl: string; token: string };
type StoredServerConfig = { serverUrl: string; tokenCipher: string };
export type SyncStatus = {
  state: "offline" | "nicht konfiguriert" | "bereit" | "läuft" | "fehler" | "konflikte";
  detail: string;
  pending: number;
  conflicts: number;
  lastSyncAt: number | null;
};

export type SyncReport = {
  pushed: number;
  pulled: number;
  conflicts: number;
  message: string;
};

type WireRow = {
  id: string;
  table: TableName;
  updatedAt: number;
  updatedBy: string;
  blob: string;
  deleted: boolean;
  revision: number;
};

type VaultPayload = Pick<VaultMeta, "pinSalt" | "pinIterations" | "pinVerifier" | "keyWrapped" | "keyId">;

let running = false;
let lastError = "";
const statusListeners = new Set<() => void>();

function emitStatus() {
  for (const fn of statusListeners) fn();
}

export function subscribeSyncStatus(fn: () => void): () => void {
  statusListeners.add(fn);
  return () => statusListeners.delete(fn);
}

export async function getServerConfig(): Promise<ServerConfig | null> {
  const secure = await getMetaValue<StoredServerConfig>("serverConfigSecure");
  if (secure?.serverUrl && secure.tokenCipher && vault.isUnlocked) {
    const token = await vault.decryptText(secure.tokenCipher);
    if (token) return { serverUrl: secure.serverUrl, token };
  }
  // Migration früherer plaintext-Konfigurationen.
  const legacy = await getMetaValue<ServerConfig>("serverConfig");
  if (legacy?.serverUrl && legacy.token) {
    if (vault.isUnlocked) {
      await saveServerConfig(legacy);
      await setMetaValue("serverConfig", null);
    }
    return legacy;
  }
  return null;
}

export async function saveServerConfig(cfg: ServerConfig): Promise<void> {
  if (!vault.isUnlocked) throw new Error("Vault ist gesperrt");
  const previousSecure = await getMetaValue<StoredServerConfig>("serverConfigSecure");
  const previousLegacy = await getMetaValue<ServerConfig>("serverConfig");
  const previousUrl = previousSecure?.serverUrl ?? previousLegacy?.serverUrl ?? null;
  const serverUrl = cfg.serverUrl.trim().replace(/\/+$/, "");
  const serverChanged = previousUrl !== null && previousUrl !== serverUrl;
  await setMetaValue("serverConfigSecure", {
    serverUrl,
    tokenCipher: await vault.encryptText(cfg.token.trim()),
  });
  await setMetaValue("serverConfig", null);
  // Erstkonfiguration oder Serverwechsel: Auch Altbestand hochladen, der vor
  // Einfuehrung der Outbox lokal erzeugt wurde. Bereits gesyncrte Rows behalten
  // ihre Revision und erzeugen deshalb keine Konflikte.
  if (serverChanged) {
    await setMetaValue("serverRevision", null);
    await db.conflicts.clear();
  }
  if (serverChanged || (await getMetaValue<number>("serverRevision")) === null) {
    const now = Date.now();
    const rows = await db.rows.toArray();
    await db.outbox.bulkPut(rows.map((row) => ({ id: row.id, queuedAt: now })));
  }
  emitStatus();
}

export async function clearServerConfig(): Promise<void> {
  await setMetaValue("serverConfig", null);
  await setMetaValue("serverConfigSecure", null);
  emitStatus();
}

function endpoint(cfg: ServerConfig, action: string): string {
  const base = cfg.serverUrl.endsWith("api.php")
    ? cfg.serverUrl
    : `${cfg.serverUrl.replace(/\/+$/, "")}/api.php`;
  return `${base}?action=${action}`;
}

async function api<T>(cfg: ServerConfig, action: string, body?: unknown): Promise<T> {
  const res = await fetch(endpoint(cfg, action), {
    method: body === undefined ? "GET" : "POST",
    headers: {
      "X-Sync-Token": cfg.token,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* handled below */ }
  if (!res.ok || !data?.ok) {
    throw new Error(data?.error ?? `Serverfehler ${res.status}`);
  }
  return data as T;
}

function toWire(row: EncryptedRow): WireRow {
  return {
    id: row.id,
    table: row.table,
    updatedAt: row.updatedAt,
    updatedBy: row.updatedBy,
    blob: row.blob,
    deleted: row.deleted === true,
    revision: row.revision ?? 0,
  };
}

function fromWire(row: WireRow): EncryptedRow {
  return {
    id: row.id,
    table: row.table,
    updatedAt: Number(row.updatedAt),
    updatedBy: row.updatedBy,
    blob: row.blob,
    deleted: row.deleted === true,
    revision: Number(row.revision),
  };
}

export async function fetchServerVault(cfg?: ServerConfig | null): Promise<VaultPayload | null> {
  const config = cfg ?? await getServerConfig();
  if (!config) return null;
  const res = await api<{ ok: true; vault: VaultPayload | null }>(config, "get_vault");
  return res.vault;
}


export async function publishVaultMeta(cfg?: ServerConfig | null): Promise<void> {
  const config = cfg ?? await getServerConfig();
  if (!config || !vault.meta) return;
  if (!vault.meta.keyWrapped || !vault.meta.keyId) throw new Error("Vault-Migration unvollständig. Bitte einmal entsperren.");
  await api(config, "update_vault", {
    pinSalt: vault.meta.pinSalt,
    pinIterations: vault.meta.pinIterations,
    pinVerifier: vault.meta.pinVerifier,
    keyWrapped: vault.meta.keyWrapped ?? "",
    keyId: vault.meta.keyId ?? "",
  });
}

async function ensureServerVault(cfg: ServerConfig): Promise<void> {
  if (!vault.meta) throw new Error("Vault ist gesperrt");
  if (!vault.meta.keyWrapped || !vault.meta.keyId) throw new Error("Vault-Migration unvollständig. Bitte einmal entsperren.");
  const remote = await fetchServerVault(cfg);
  if (!remote) {
    await api(cfg, "init_vault", {
      pinSalt: vault.meta.pinSalt,
      pinIterations: vault.meta.pinIterations,
      pinVerifier: vault.meta.pinVerifier,
      keyWrapped: vault.meta.keyWrapped ?? "",
      keyId: vault.meta.keyId ?? "",
    });
    return;
  }
  if (
    remote.pinSalt !== vault.meta.pinSalt ||
    remote.pinVerifier !== vault.meta.pinVerifier ||
    (remote.keyWrapped ?? "") !== (vault.meta.keyWrapped ?? "") ||
    (remote.keyId ?? "") !== (vault.meta.keyId ?? "")
  ) {
    if ((remote.keyId ?? "") !== "" && (vault.meta.keyId ?? "") !== "" && remote.keyId !== vault.meta.keyId) {
      throw new Error("Der Server enthält einen anderen Vault (abweichender Master-Key). Bitte Server-Konfiguration prüfen.");
    }
    // Der Master-Key bleibt bei PIN-Wechseln gleich. Deshalb können wir die
    // neue PIN-Hülle gefahrlos übernehmen; erst beim nächsten Entsperren wird
    // die neue PIN benötigt.
    await vault.updateCryptoMeta(remote);
  }
}

async function pushOutbox(cfg: ServerConfig): Promise<{ pushed: number; conflicts: number }> {
  const queued = await db.outbox.orderBy("seq").toArray();
  if (queued.length === 0) return { pushed: 0, conflicts: 0 };

  const byId = new Map<string, typeof queued>();
  for (const item of queued) {
    const list = byId.get(item.id) ?? [];
    list.push(item);
    byId.set(item.id, list);
  }

  const mutations = [];
  const rowById = new Map<string, EncryptedRow>();
  for (const [id] of byId) {
    const row = await db.rows.get(id);
    if (!row) continue;
    rowById.set(id, row);
    mutations.push({ ...toWire(row), baseRevision: row.revision ?? 0 });
  }
  if (mutations.length === 0) {
    await db.outbox.clear();
    return { pushed: 0, conflicts: 0 };
  }

  const replaceAll = (await getMetaValue<boolean>("pendingReplaceAll")) === true;
  const res = await api<{
    ok: true;
    results: {
      id: string;
      status: "accepted" | "conflict" | "stale";
      revision?: number;
      conflictId?: string;
      current?: WireRow;
      incoming?: WireRow;
    }[];
  }>(cfg, "push", { mutations, replaceAll });
  if (replaceAll) await setMetaValue("pendingReplaceAll", false);

  let pushed = 0;
  let conflicts = 0;
  const confirmed: EncryptedRow[] = [];
  const processedIds = new Set<string>();

  for (const result of res.results) {
    processedIds.add(result.id);
    const local = rowById.get(result.id);
    if (result.status === "accepted" && local) {
      // Waehrend des Push kann der Nutzer denselben Datensatz bereits erneut
      // geaendert haben. Dann nur die Revision auf dem unveraenderten Row setzen;
      // niemals die inzwischen neuere lokale Version mit dem alten Ciphertext
      // ueberschreiben.
      const currentLocal = await db.rows.get(result.id);
      if (currentLocal?.blob === local.blob && currentLocal.updatedAt === local.updatedAt) {
        confirmed.push({ ...currentLocal, revision: Number(result.revision ?? 0) });
      }
      pushed++;
    } else if (result.status === "conflict" && result.current && result.incoming && result.conflictId) {
      conflicts++;
      const current = fromWire(result.current);
      const incoming = fromWire(result.incoming);
      await db.conflicts.put({
        conflictId: result.conflictId,
        entityId: result.id,
        table: current.table,
        current,
        incoming,
        createdAt: Date.now(),
      });
    }
    // "stale" bedeutet: Der Server hat bereits einen neueren Stand dieses Geräts.
    // Der anschließende Pull übernimmt ihn; die Outbox kann trotzdem geleert werden.
  }

  if (confirmed.length) await db.rows.bulkPut(confirmed);
  const seqs = queued.filter((q) => processedIds.has(q.id)).map((q) => q.seq!).filter(Boolean);
  if (seqs.length) await db.outbox.bulkDelete(seqs);
  return { pushed, conflicts };
}

async function pullRowsSince(cfg: ServerConfig): Promise<{ pulled: number; conflicts: number }> {
  const storedSince = await getMetaValue<number>("serverRevision");
  const since = storedSince ?? 0;
  const res = await api<{
    ok: true;
    rows: WireRow[];
    maxRevision: number;
    conflicts: {
      conflictId: string;
      entityId: string;
      table: TableName;
      createdAt: number;
      current: WireRow;
      incoming: WireRow;
    }[];
  }>(cfg, `pull&since=${since}&deviceId=${encodeURIComponent(vault.meta?.deviceId ?? "")}`);

  // Der Server ist die einzige verlaessliche Konfliktliste. Lokale Reste
  // entschiedener Konflikte werden dadurch nicht erneut angezeigt.
  const open = new Map<string, ConflictRow>();
  for (const c of res.conflicts) {
    open.set(c.entityId, {
      conflictId: c.conflictId,
      entityId: c.entityId,
      table: c.table,
      current: fromWire(c.current),
      incoming: fromWire(c.incoming),
      createdAt: Number(c.createdAt),
    });
  }
  await db.conflicts.clear();
  await db.conflicts.bulkPut([...open.values()]);

  const rows = res.rows.map(fromWire).filter((row) => !open.has(row.id));
  if (rows.length) await vault.applyRemoteRows(rows);
  if (storedSince === null || Number(res.maxRevision) > since) await setMetaValue("serverRevision", Number(res.maxRevision));
  return { pulled: rows.length, conflicts: open.size };
}

export async function synchronize(): Promise<SyncReport> {
  if (running) return { pushed: 0, pulled: 0, conflicts: await db.conflicts.count(), message: "Sync läuft bereits." };
  const cfg = await getServerConfig();
  if (!cfg) return { pushed: 0, pulled: 0, conflicts: await db.conflicts.count(), message: "Server nicht konfiguriert." };
  if (!vault.isUnlocked) return { pushed: 0, pulled: 0, conflicts: await db.conflicts.count(), message: "Vault gesperrt." };

  running = true;
  lastError = "";
  emitStatus();
  try {
    if ((await getMetaValue<boolean>("vaultMetaDirty")) || (await getMetaValue<boolean>("pendingReplaceAll"))) {
      await publishVaultMeta(cfg);
      await setMetaValue("vaultMetaDirty", false);
    }
    await ensureServerVault(cfg);
    const pushed = await pushOutbox(cfg);
    const pulled = await pullRowsSince(cfg);
    const now = Date.now();
    await setMetaValue("lastServerSyncAt", now);
    if (vault.meta) {
      vault.meta.lastSyncAt = now;
      const { saveMeta } = await import("./db");
      await saveMeta(vault.meta);
    }
    const conflicts = await db.conflicts.count();
    return {
      pushed: pushed.pushed,
      pulled: pulled.pulled,
      conflicts,
      message: conflicts
        ? `${conflicts} Konflikt(e) müssen manuell entschieden werden.`
        : `Synchronisiert: ${pushed.pushed} hochgeladen, ${pulled.pulled} übernommen.`,
    };
  } catch (error) {
    lastError = error instanceof Error ? error.message : String(error);
    return { pushed: 0, pulled: 0, conflicts: await db.conflicts.count(), message: lastError };
  } finally {
    running = false;
    emitStatus();
  }
}

export async function testServerConnection(cfg: ServerConfig): Promise<string> {
  const res = await api<{ ok: true; serverTime: number }>(cfg, "status");
  return `Verbindung ok (Serverzeit ${new Date(res.serverTime).toLocaleString("de-DE")}).`;
}

export async function getSyncStatus(): Promise<SyncStatus> {
  const cfg = await getServerConfig();
  const pending = await db.outbox.count();
  const conflicts = await db.conflicts.count();
  const lastSyncAt = await getMetaValue<number>("lastServerSyncAt");
  if (!cfg) return { state: "nicht konfiguriert", detail: "Keine SQL-Serverdaten hinterlegt.", pending, conflicts, lastSyncAt };
  if (running) return { state: "läuft", detail: "Synchronisation läuft…", pending, conflicts, lastSyncAt };
  if (!navigator.onLine) return { state: "offline", detail: "Offline — Änderungen werden in der Outbox gesammelt.", pending, conflicts, lastSyncAt };
  if (lastError) return { state: "fehler", detail: lastError, pending, conflicts, lastSyncAt };
  if (conflicts) return { state: "konflikte", detail: `${conflicts} Konflikt(e) offen.`, pending, conflicts, lastSyncAt };
  return { state: "bereit", detail: pending ? `${pending} Änderung(en) warten auf Sync.` : "Alle Änderungen synchronisiert.", pending, conflicts, lastSyncAt };
}

export async function resolveServerConflict(conflictId: string, keep: "current" | "incoming"): Promise<void> {
  const cfg = await getServerConfig();
  if (!cfg) throw new Error("Server nicht konfiguriert");
  const res = await api<{ ok: true; row: WireRow }>(cfg, "resolve_conflict", { conflictId, keep });
  const row = fromWire(res.row);
  await vault.applyRemoteRows([row]);
  await db.conflicts.delete(conflictId);
  await setMetaValue("serverRevision", Math.max(await getMetaValue<number>("serverRevision") ?? 0, row.revision ?? 0));
  emitStatus();
}

// Konflikt-Anzeige: Row entschlüsseln (gelingt nur mit dem passenden Master-Key).
export async function describeRow(row: EncryptedRow): Promise<string> {
  const plain = await vault.decryptRow(row);
  if (plain === null) return "(nicht lesbar — abweichende PIN?)";
  if (typeof plain === "object" && plain && "deleted" in plain) return "(gelöscht)";
  return JSON.stringify(plain).slice(0, 220);
}

// ---------- lokale und serverseitige Wiederherstellungspunkte ----------

export async function takeSnapshot(): Promise<void> {
  const snap: SnapshotRow = {
    id: crypto.randomUUID(),
    createdAt: Date.now(),
    meta: vault.meta!,
    rows: await db.rows.toArray(),
  };
  await db.snapshots.put(snap);
  const all = await db.snapshots.orderBy("createdAt").toArray();
  for (const old of all.slice(0, Math.max(0, all.length - MAX_SNAPSHOTS))) {
    await db.snapshots.delete(old.id);
  }
}

export async function listSnapshots(): Promise<SnapshotRow[]> {
  return (await db.snapshots.orderBy("createdAt").toArray()).reverse();
}

export async function restoreSnapshot(id: string): Promise<void> {
  const snap = await db.snapshots.get(id);
  if (!snap) throw new Error("Snapshot nicht gefunden");
  await db.rows.clear();
  await db.rows.bulkPut(snap.rows);
  await db.outbox.clear();
  await vault.importMeta(snap.meta);
  await vault.importRows(snap.rows);
  await setMetaValue("pendingReplaceAll", true);
}

export async function uploadServerSnapshot(): Promise<void> {
  const cfg = await getServerConfig();
  if (!cfg) throw new Error("Server nicht konfiguriert");
  const payload = {
    createdAt: Date.now(),
    meta: vault.meta,
    rows: await db.rows.toArray(),
  };
  await api(cfg, "save_snapshot", { payload: JSON.stringify(payload) });
}

export async function listServerSnapshots(): Promise<{ id: number; createdAt: number }[]> {
  const cfg = await getServerConfig();
  if (!cfg) return [];
  const res = await api<{ ok: true; snapshots: { id: number; createdAt: number }[] }>(cfg, "list_snapshots");
  return res.snapshots;
}

export async function restoreServerSnapshot(id: number): Promise<void> {
  const cfg = await getServerConfig();
  if (!cfg) throw new Error("Server nicht konfiguriert");
  const res = await api<{ ok: true; payload: string }>(cfg, `get_snapshot&id=${id}`);
  const snap = JSON.parse(res.payload) as SnapshotRow;
  await db.rows.clear();
  await db.rows.bulkPut(snap.rows);
  await db.outbox.clear();
  await vault.importMeta(snap.meta);
  await vault.importRows(snap.rows);
  await setMetaValue("pendingReplaceAll", true);
}
