# tinkeredu Noten-App

Offline-fähige Noten- und Unterrichtsverwaltung für iPad, Desktop und Browser — mit zentraler SQL-Synchronisation und clientseitiger Ende-zu-Ende-Verschlüsselung.

## Funktionsumfang

- Kurse und Schülerlisten inklusive CSV-Import
- frei konfigurierbarer, gewichteter Notenbaum
- Noten 1–6 mit Tendenzen sowie Oberstufen-Punkte 0–15
- Prozent- und Punkteskalen für Klassenarbeiten
- schnelles Notenraster mit Kommentaren, Undo und Status (entschuldigt/unentschuldigt)
- Auswertungen, Leistungsverlauf, Statistik und Notenbesprechungsmodus
- Checklisten, Material-/Hausaufgaben-Erfassung, Sitzplan, Zufallsauswahl und Schülervermerke
- verschlüsselte Datei-Backups, lokale und serverseitige Wiederherstellungspunkte
- Dark Mode und installierbare Progressive Web App
- Offline-Betrieb mit späterer SQL-Synchronisation und manueller Konfliktentscheidung

## Architektur

Die App besteht aus zwei Teilen:

1. **Frontend/PWA:** React, TypeScript, Vite, Dexie/IndexedDB. Alle fachlichen Daten werden lokal verschlüsselt gespeichert, sodass die App auch ohne Netzwerk vollständig arbeitet.
2. **Sync-API:** PHP 8 + MySQL/MariaDB. Der Server speichert ausschließlich IDs, Sync-Metadaten und AES-GCM-Ciphertext. Noten, Namen und Kommentare liegen dort **nicht im Klartext** vor.

Jeder Datensatz besitzt UUID, `updatedAt`, `updatedBy` und eine serverseitige Revision. Offline-Änderungen werden in einer lokalen Outbox gesammelt. Beim Sync lädt der Client zuerst seine Outbox hoch und übernimmt danach alle serverseitig neueren Revisionen.

Wird derselbe Datensatz auf zwei Geräten seit dem letzten Abgleich geändert, entsteht ein Konflikt. Die App zeigt beide verschlüsselten Versionen entschlüsselt an und lässt einzeln wählen:

- Server-Stand behalten
- Stand dieses Geräts durchsetzen

## Sicherheitsmodell

- Die App erzeugt einen zufälligen AES-GCM-256-Master-Key für alle fachlichen Daten.
- Die PIN erzeugt per PBKDF2-SHA-256 nur den Schlüssel, mit dem dieser Master-Key eingewickelt wird.
- Die PIN wird nicht gespeichert und nicht zum Server übertragen.
- Der Server kennt nur Salt, Iterationszahl, den eingewickelten Master-Key und einen Verifier zur PIN-Prüfung auf weiteren Geräten.
- PIN-Wechsel wickeln nur den Master-Key neu ein; vorhandene Daten müssen nicht erneut verschlüsselt oder komplett synchronisiert werden.
- Das Sync-Token wird im Browser ebenfalls verschlüsselt abgelegt.
- Eine vergessene PIN bedeutet Datenverlust. Das ist bewusst so gewählt.
- HTTPS ist für den produktiven Betrieb zwingend empfohlen.

Die SQL-Datenbank ist damit ein zentraler Sync- und Backup-Speicher, aber keine Klartextdatenbank mit Schüler- oder Notendaten.

## Installation auf einem PHP/MySQL-Webserver

### 1. Datenbank anlegen

Legen Sie eine MySQL- oder MariaDB-Datenbank und einen Datenbankbenutzer an. Importieren Sie anschließend:

```bash
mysql -u USER -p DATENBANK < server/schema.sql
```

Alternativ kann `server/schema.sql` in phpMyAdmin importiert werden.

### 2. API konfigurieren

Kopieren Sie auf dem Server:

```bash
cp server/config.sample.php server/config.php
```

Tragen Sie in `server/config.php` ein:

- Datenbank-DSN (Host und Datenbankname)
- Datenbankbenutzer und Passwort
- ein langes zufälliges `SYNC_TOKEN`

Ein Token kann lokal so erzeugt werden:

```bash
php -r "echo bin2hex(random_bytes(32)), PHP_EOL;"
```

`server/config.php` enthält Zugangsdaten und darf nicht ins Git-Repository gelangen.

### 3. Frontend bauen

```bash
npm install
npm run build
```

Der Ordner `dist/` enthält die statische PWA.

### 4. Dateien hochladen

Auf dem Webserver sollte ein Verzeichnis etwa so aussehen:

```text
/notentool/
  index.html          # aus dist/
  assets/             # aus dist/
  manifest.webmanifest
  pwa-192.png
  pwa-512.png
  api.php             # aus server/
  config.php          # selbst angelegt
```

`schema.sql` und `config.sample.php` müssen nicht öffentlich erreichbar sein. Idealerweise liegen sie außerhalb des Document Root.

### 5. Erstes Gerät einrichten

1. App über HTTPS öffnen.
2. PIN festlegen.
3. In den Einstellungen unter **SQL-Synchronisation** Server-URL und Sync-Token eintragen.
4. **Speichern & Verbindung testen**, danach **Jetzt synchronisieren**.

Beim ersten Sync werden Vault-Metadaten und alle verschlüsselten Datensätze auf den Server übertragen.

### 6. Weiteres Gerät einrichten

1. App auf dem zweiten Gerät öffnen.
2. Bereich **SQL-Server** öffnen.
3. Server-URL und Token eintragen.
4. Dieselbe PIN wie auf dem ersten Gerät eingeben.
5. **Mit bestehendem Server-Vault verbinden** wählen.

Danach synchronisieren beide Geräte über denselben verschlüsselten Vault.

Bei einem PIN-Wechsel bleibt der Master-Key gleich; andere bereits eingerichtete Geräte übernehmen die neue PIN-Hülle beim nächsten Sync. Falls ein Gerät zu diesem Zeitpunkt gesperrt war, dort einmal mit der bisherigen PIN entsperren und synchronisieren — danach gilt die neue PIN.

## Offline-Arbeit und Sync-Verhalten

- Ohne Netzwerk bleiben alle Funktionen lokal verfügbar.
- Änderungen werden sofort verschlüsselt in IndexedDB gespeichert.
- Die Outbox zeigt ausstehende Änderungen im Sync-Badge und in den Einstellungen.
- Bei Verbindung startet die App automatisch einen debounced Sync; zusätzlich gibt es **Jetzt synchronisieren**.
- Konflikte werden nicht automatisch überschrieben, sondern einzeln in den Einstellungen entschieden.

## Backups und Wiederherstellung

Es gibt drei unabhängige Ebenen:

1. laufende SQL-Synchronisation aller verschlüsselten Datensätze,
2. lokale/serverseitige Snapshot-Wiederherstellungspunkte,
3. manuell herunterladbare verschlüsselte Backup-Dateien.

Ein Restore ist als vollständiger Ersatz gedacht. Beim nächsten Sync ersetzt der Client den Serverbestand vollständig durch den wiederhergestellten Stand.

## Entwicklung

Voraussetzungen: Node.js, npm, PHP 8 mit `pdo_mysql`, MariaDB/MySQL.

```bash
npm install
npm run dev
```

Prüfungen:

```bash
npx vitest run
npx tsc --noEmit
npm run lint
npm run build
php -l server/api.php
```

Für einen lokalen API-Test:

```bash
sudo mysql -e "CREATE DATABASE IF NOT EXISTS notentool_test"
sudo mysql notentool_test < server/schema.sql
cp server/config.sample.php server/config.php
# config.php anpassen
php -S 127.0.0.1:8097 -t server
```

## Datenschutz

Die Architektur ist für Schulen mit eigener Infrastruktur gedacht. Es gibt keine Nutzerkonten, keine Cloud-Anbindung, keine Telemetrie und keine externen APIs. Der Betreiber des Webservers bleibt alleiniger Verantwortlicher der Infrastruktur; fachliche Inhalte sind zusätzlich clientseitig verschlüsselt.
