<?php
// Nach config.php kopieren und an die eigene SQL-Datenbank anpassen.
// config.php nicht ins Git committen.

define('DB_DSN', 'mysql:host=localhost;dbname=tinkeredu;charset=utf8mb4');
define('DB_USER', 'tinkeredu');
define('DB_PASS', 'bitte-aendern');

// Langes, zufaelliges Zugriffstoken fuer die Sync-API.
// Beispiel lokal erzeugen: php -r "echo bin2hex(random_bytes(32)), PHP_EOL;"
define('SYNC_TOKEN', 'bitte-durch-langes-zufallstoken-ersetzen');
