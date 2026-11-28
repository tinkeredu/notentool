import { useState } from "react";
import { vault } from "../data/vault";
import { requestPersistentStorage } from "../data/exchange";
import { fetchServerVault, saveServerConfig, synchronize } from "../data/sync";

export function PinGate() {
  const [pin, setPin] = useState("");
  const [pin2, setPin2] = useState("");
  const [serverUrl, setServerUrl] = useState("");
  const [token, setToken] = useState("");
  const [serverOpen, setServerOpen] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const setup = !vault.isSetUp;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (setup) {
        if (pin.length < 4) { setError("PIN mindestens 4 Zeichen."); return; }
        if (pin !== pin2) { setError("PINs stimmen nicht überein."); return; }
        await vault.setup(pin);
        if (serverUrl.trim() && token.trim()) {
          await saveServerConfig({ serverUrl, token });
          const report = await synchronize();
          if (report.conflicts === 0 && report.message.includes("anderen Vault")) throw new Error(report.message);
        }
        await requestPersistentStorage();
      } else {
        const ok = await vault.unlock(pin);
        if (!ok) { setError("Falsche PIN. Nach einem PIN-Wechsel auf einem anderen Gerät zuerst die bisherige PIN verwenden und einmal online synchronisieren."); return; }
        void synchronize();
      }
      setPin(""); setPin2("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Einrichtung fehlgeschlagen.");
    } finally {
      setBusy(false);
    }
  };

  const connectExisting = async () => {
    setBusy(true);
    setError("");
    try {
      if (!serverUrl.trim() || !token.trim()) { setError("Server-URL und Token angeben."); return; }
      if (!pin) { setError("PIN des bestehenden Vaults eingeben."); return; }
      const cfg = { serverUrl, token };
      const remote = await fetchServerVault(cfg);
      if (!remote) {
        setError("Auf dem Server liegt noch kein Vault. Richten Sie dieses Gerät als erstes Gerät normal ein oder prüfen Sie die URL.");
        return;
      }
      const ok = await vault.setupFromServer(pin, remote);
      if (!ok) { setError("PIN passt nicht zum Server-Vault."); return; }
      await saveServerConfig(cfg);
      await requestPersistentStorage();
      const report = await synchronize();
      if (report.conflicts) setError(report.message);
      setPin(""); setPin2("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Serververbindung fehlgeschlagen.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-dvh flex items-center justify-center p-6">
      <form onSubmit={submit} className="w-full max-w-sm space-y-4 bg-white p-6 rounded-2xl shadow-sm border">
        <h1 className="text-xl font-semibold">tinkeredu</h1>
        <p className="text-sm text-neutral-500">
          {setup
            ? "PIN festlegen. Sie verschlüsselt alle Daten — ohne PIN sind die Daten unleserlich. Eine vergessene PIN bedeutet Datenverlust."
            : "PIN eingeben zum Entsperren. Offline nutzbar; bei Verbindung wird mit dem SQL-Server synchronisiert."}
        </p>
        <input
          type="password" inputMode="numeric" autoFocus
          className="w-full border rounded-lg px-4 py-3 text-lg tracking-widest"
          placeholder="PIN" value={pin} onChange={(e) => setPin(e.target.value)}
        />
        {setup && (
          <input
            type="password" inputMode="numeric"
            className="w-full border rounded-lg px-4 py-3 text-lg tracking-widest"
            placeholder="PIN wiederholen" value={pin2} onChange={(e) => setPin2(e.target.value)}
          />
        )}

        {setup && (
          <section className="border rounded-xl p-3 space-y-2 bg-neutral-50">
            <button type="button" className="text-sm font-medium w-full text-left"
              onClick={() => setServerOpen(!serverOpen)}>
              SQL-Server {serverOpen ? "▾" : "▸"}
            </button>
            {serverOpen && (
              <>
                <input className="w-full border rounded-lg px-3 py-2 text-sm"
                  placeholder="https://example.de/notentool" value={serverUrl}
                  onChange={(e) => setServerUrl(e.target.value)} />
                <input type="password" className="w-full border rounded-lg px-3 py-2 text-sm"
                  placeholder="Sync-Token" value={token}
                  onChange={(e) => setToken(e.target.value)} />
                <p className="text-xs text-neutral-500">
                  Erstgerät: normal einrichten; der Vault wird beim ersten Sync hochgeladen.
                  Zweitgerät: PIN eingeben und mit bestehendem Server-Vault verbinden.
                </p>
                <button type="button" disabled={busy}
                  className="w-full min-h-11 rounded-lg border text-sm disabled:opacity-50"
                  onClick={connectExisting}>
                  Mit bestehendem Server-Vault verbinden
                </button>
              </>
            )}
          </section>
        )}

        {error && <p className="text-sm text-red-600">{error}</p>}
        <button
          type="submit" disabled={busy}
          className="w-full min-h-11 rounded-lg bg-blue-600 text-white font-medium disabled:opacity-50"
        >
          {setup ? "Einrichten" : "Entsperren"}
        </button>
      </form>
    </div>
  );
}
