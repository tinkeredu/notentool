import Dexie, { type Table } from "dexie";
import type { TableName, VaultMeta } from "../domain/types";

// One encrypted row per entity. Indexable/sync metadata stays plaintext
// (id, table, timestamps, revision) — no personal data is readable without the PIN.
export type EncryptedRow = {
  id: string;
  table: TableName;
  updatedAt: number;
  updatedBy: string;
  blob: string; // AES-GCM packed base64
  deleted?: boolean;
  revision?: number; // last revision confirmed by the SQL server
};

export type SnapshotRow = {
  id: string;
  createdAt: number;
  meta: VaultMeta;
  rows: EncryptedRow[]; // already encrypted — restoring copies them back verbatim
};

export type OutboxRow = {
  seq?: number;
  id: string;
  queuedAt: number;
};

export type ConflictRow = {
  conflictId: string;
  entityId: string;
  table: TableName;
  current: EncryptedRow;
  incoming: EncryptedRow;
  createdAt: number;
};

class TinkerDB extends Dexie {
  rows!: Table<EncryptedRow, string>;
  meta!: Table<{ key: string; value: unknown }, string>;
  snapshots!: Table<SnapshotRow, string>;
  outbox!: Table<OutboxRow, number>;
  conflicts!: Table<ConflictRow, string>;

  constructor() {
    super("tinkeredu");
    this.version(1).stores({
      rows: "id, table, updatedAt",
      meta: "key",
    });
    this.version(2).stores({
      rows: "id, table, updatedAt",
      meta: "key",
      snapshots: "id, createdAt",
    });
    this.version(3).stores({
      rows: "id, table, updatedAt",
      meta: "key",
      snapshots: "id, createdAt",
      outbox: "++seq, id, queuedAt",
      conflicts: "conflictId, entityId, createdAt",
    }).upgrade(async (tx) => {
      // Altbestände aus der offline-only Version besitzen noch keine Outbox.
      // Beim Upgrade einmalig komplett fuer den ersten SQL-Sync vormerken.
      const rows = await tx.table("rows").toArray();
      await tx.table("outbox").bulkPut(rows.map((row: { id: string }) => ({
        id: row.id,
        queuedAt: Date.now(),
      })));
    });
  }
}

export const db = new TinkerDB();

export async function loadMeta(): Promise<VaultMeta | null> {
  const row = await db.meta.get("meta");
  return (row?.value as VaultMeta) ?? null;
}

export async function saveMeta(meta: VaultMeta): Promise<void> {
  await db.meta.put({ key: "meta", value: meta });
}

export async function getMetaValue<T>(key: string): Promise<T | null> {
  const row = await db.meta.get(key);
  return (row?.value as T) ?? null;
}

export async function setMetaValue(key: string, value: unknown): Promise<void> {
  await db.meta.put({ key, value });
}
