import { vault } from "../data/vault";
import { useVault } from "./useVault";
import { exportBackup, downloadBlob } from "../data/exchange";

export function BackupBanner() {
  useVault();
  if (!vault.backupOverdue()) return null;
  const never = !vault.meta?.lastBackupAt;
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2">
      <p className="min-w-56 flex-1 text-sm text-amber-900">
        {never
          ? "Noch kein zusätzliches Backup exportiert. SQL-Sync ersetzt keine unabhängige Sicherung."
          : "Das letzte unabhängige Backup ist überfällig."}
      </p>
      <button
        className="min-h-10 rounded-lg border border-amber-300 bg-white px-3 text-sm font-medium text-amber-800"
        onClick={async () => {
          const blob = await exportBackup();
          downloadBlob(blob, `tinkeredu-backup-${new Date().toISOString().slice(0, 10)}.json`);
        }}
      >
        Backup erstellen
      </button>
    </div>
  );
}
