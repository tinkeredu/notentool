<?php
declare(strict_types=1);

require_once __DIR__ . '/config.php';

header('Content-Type: application/json; charset=utf-8');
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Headers: Content-Type, X-Sync-Token, Authorization');
header('Access-Control-Allow-Methods: GET, POST, OPTIONS');

if (($_SERVER['REQUEST_METHOD'] ?? '') === 'OPTIONS') {
    http_response_code(204);
    exit;
}

function respond(array $payload, int $status = 200): void {
    http_response_code($status);
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function fail(string $message, int $status = 400): void {
    respond(['ok' => false, 'error' => $message], $status);
}

function inputJson(): array {
    $raw = file_get_contents('php://input');
    if ($raw === false || trim($raw) === '') return [];
    $data = json_decode($raw, true);
    if (!is_array($data)) fail('Ungültiges JSON.');
    return $data;
}

function bearerToken(): string {
    $token = $_SERVER['HTTP_X_SYNC_TOKEN'] ?? '';
    if ($token !== '') return $token;
    $auth = $_SERVER['HTTP_AUTHORIZATION'] ?? '';
    return preg_match('/^Bearer\s+(.+)$/i', $auth, $m) ? trim($m[1]) : '';
}

if (!hash_equals(SYNC_TOKEN, bearerToken())) {
    fail('Nicht autorisiert.', 401);
}

try {
    $pdo = new PDO(DB_DSN, DB_USER, DB_PASS, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
    ]);
} catch (Throwable $e) {
    fail('Datenbankverbindung fehlgeschlagen.', 500);
}

function nowMs(): int {
    return (int) floor(microtime(true) * 1000);
}

function nextRevision(PDO $pdo): int {
    $pdo->exec('UPDATE sync_state SET next_revision = LAST_INSERT_ID(next_revision + 1) WHERE id = 1');
    $revision = (int) $pdo->lastInsertId();
    if ($revision < 1) fail('Sync-Sequenz nicht initialisiert (schema.sql importieren).', 500);
    return $revision;
}

function rowOut(array $row): array {
    return [
        'id' => $row['id'],
        'table' => $row['entity_type'],
        'updatedAt' => (int) $row['updated_at'],
        'updatedBy' => $row['updated_by'],
        'blob' => $row['ciphertext'],
        'deleted' => (bool) $row['deleted'],
        'revision' => (int) $row['revision'],
    ];
}

function conflictWire(array $conflict, string $prefix): array {
    return [
        'id' => $conflict['entity_id'],
        'table' => $conflict['entity_type'],
        'updatedAt' => (int) $conflict[$prefix . '_updated_at'],
        'updatedBy' => $conflict[$prefix . '_updated_by'],
        'blob' => $conflict[$prefix . '_ciphertext'],
        'deleted' => (bool) $conflict[$prefix . '_deleted'],
        'revision' => $prefix === 'incoming' ? 0 : (int) $conflict['current_revision'],
    ];
}

function conflictOut(array $conflict): array {
    return [
        'conflictId' => $conflict['conflict_id'],
        'entityId' => $conflict['entity_id'],
        'table' => $conflict['entity_type'],
        'createdAt' => (int) $conflict['created_at'],
        'current' => conflictWire($conflict, 'current'),
        'incoming' => conflictWire($conflict, 'incoming'),
    ];
}

function requireString(array $data, string $key, int $max = 1000000): string {
    $value = $data[$key] ?? null;
    if (!is_string($value) || $value === '' || strlen($value) > $max) fail("Feld {$key} fehlt oder ist ungültig.");
    return $value;
}

$action = (string) ($_GET['action'] ?? '');

try {
    switch ($action) {
        case 'status':
            respond(['ok' => true, 'serverTime' => nowMs()]);

        case 'get_vault':
            $stmt = $pdo->query('SELECT pin_salt, pin_iterations, pin_verifier, key_wrapped, key_id FROM vault_meta WHERE id = 1');
            $row = $stmt->fetch();
            respond(['ok' => true, 'vault' => $row ? [
                'pinSalt' => $row['pin_salt'],
                'pinIterations' => (int) $row['pin_iterations'],
                'pinVerifier' => $row['pin_verifier'],
                'keyWrapped' => $row['key_wrapped'],
                'keyId' => $row['key_id'],
            ] : null]);

        case 'init_vault':
            $data = inputJson();
            $salt = requireString($data, 'pinSalt', 256);
            $iterations = (int) ($data['pinIterations'] ?? 0);
            $verifier = requireString($data, 'pinVerifier', 4096);
            $keyWrapped = requireString($data, 'keyWrapped', 4096);
            $keyId = requireString($data, 'keyId', 100);
            if ($iterations < 10000) fail('pinIterations ungültig.');
            $stmt = $pdo->prepare('INSERT INTO vault_meta (id, pin_salt, pin_iterations, pin_verifier, key_wrapped, key_id, updated_at) VALUES (1, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE id = id');
            $stmt->execute([$salt, $iterations, $verifier, $keyWrapped, $keyId, nowMs()]);
            respond(['ok' => true]);


        case 'update_vault':
            $data = inputJson();
            $salt = requireString($data, 'pinSalt', 256);
            $iterations = (int) ($data['pinIterations'] ?? 0);
            $verifier = requireString($data, 'pinVerifier', 4096);
            $keyWrapped = requireString($data, 'keyWrapped', 4096);
            $keyId = requireString($data, 'keyId', 100);
            if ($iterations < 10000) fail('pinIterations ungültig.');
            $stmt = $pdo->prepare('UPDATE vault_meta SET pin_salt = ?, pin_iterations = ?, pin_verifier = ?, key_wrapped = ?, key_id = ?, updated_at = ? WHERE id = 1');
            $stmt->execute([$salt, $iterations, $verifier, $keyWrapped, $keyId, nowMs()]);
            if ($stmt->rowCount() === 0) {
                $ins = $pdo->prepare('INSERT INTO vault_meta (id, pin_salt, pin_iterations, pin_verifier, key_wrapped, key_id, updated_at) VALUES (1, ?, ?, ?, ?, ?, ?)');
                $ins->execute([$salt, $iterations, $verifier, $keyWrapped, $keyId, nowMs()]);
            }
            respond(['ok' => true]);

        case 'pull':
            $since = max(0, (int) ($_GET['since'] ?? 0));
            $stmt = $pdo->prepare('SELECT * FROM entities WHERE revision > ? ORDER BY revision ASC');
            $stmt->execute([$since]);
            $rows = array_map('rowOut', $stmt->fetchAll());
            $max = (int) $pdo->query('SELECT COALESCE(MAX(revision), 0) FROM entities')->fetchColumn();

            // Nur dem betroffenen Geraet offene Konflikte anzeigen, wenn deviceId uebergeben wird.
            $deviceId = (string) ($_GET['deviceId'] ?? '');
            if ($deviceId !== '') {
                $cstmt = $pdo->prepare("SELECT * FROM conflicts WHERE status = 'open' AND incoming_updated_by = ? ORDER BY created_at ASC");
                $cstmt->execute([$deviceId]);
            } else {
                $cstmt = $pdo->query("SELECT * FROM conflicts WHERE status = 'open' ORDER BY created_at ASC");
            }
            $conflicts = array_map('conflictOut', $cstmt->fetchAll());
            respond(['ok' => true, 'rows' => $rows, 'maxRevision' => $max, 'conflicts' => $conflicts]);

        case 'push':
            $data = inputJson();
            $mutations = $data['mutations'] ?? null;
            if (!is_array($mutations) || count($mutations) > 1000) fail('mutations fehlen oder sind zu gross.');
            $results = [];
            $replaceAll = !empty($data['replaceAll']);
            $pdo->beginTransaction();
            if ($replaceAll) {
                // Expliziter Restore/Backup-Import: Der Client ersetzt den kompletten
                // synchronisierten Bestand, inklusive Loeschung nicht mehr vorhandener Rows.
                $pdo->exec('DELETE FROM entities');
                $pdo->exec('DELETE FROM conflicts');
            }
            foreach ($mutations as $mutation) {
                if (!is_array($mutation)) fail('Ungültige Mutation.');
                $id = requireString($mutation, 'id', 160);
                $type = requireString($mutation, 'table', 50);
                $updatedAt = (int) ($mutation['updatedAt'] ?? 0);
                $updatedBy = requireString($mutation, 'updatedBy', 100);
                $blob = requireString($mutation, 'blob', 10000000);
                $deleted = !empty($mutation['deleted']) ? 1 : 0;
                $baseRevision = (int) ($mutation['baseRevision'] ?? 0);
                if ($updatedAt <= 0) fail('updatedAt ungültig.');

                $stmt = $pdo->prepare('SELECT * FROM entities WHERE id = ? FOR UPDATE');
                $stmt->execute([$id]);
                $existing = $stmt->fetch();
                $accept = false;

                if (!$existing) {
                    // Auf einem leeren/neu aufgesetzten Server ist ein erneuter Upload
                    // eines bereits früher synchronisierten Datensatzes kein Konflikt.
                    $accept = true;
                } elseif ($baseRevision === (int) $existing['revision']) {
                    $accept = true;
                } elseif ($updatedBy === $existing['updated_by'] && $updatedAt >= (int) $existing['updated_at']) {
                    // Reordering desselben Geraets ist kein Konflikt.
                    $accept = true;
                }

                if ($accept) {
                    $revision = nextRevision($pdo);
                    if (!$existing) {
                        $ins = $pdo->prepare('INSERT INTO entities (id, entity_type, updated_at, updated_by, ciphertext, deleted, revision) VALUES (?, ?, ?, ?, ?, ?, ?)');
                        $ins->execute([$id, $type, $updatedAt, $updatedBy, $blob, $deleted, $revision]);
                    } else {
                        $upd = $pdo->prepare('UPDATE entities SET entity_type = ?, updated_at = ?, updated_by = ?, ciphertext = ?, deleted = ?, revision = ? WHERE id = ?');
                        $upd->execute([$type, $updatedAt, $updatedBy, $blob, $deleted, $revision, $id]);
                    }
                    $results[] = ['id' => $id, 'status' => 'accepted', 'revision' => $revision];
                    continue;
                }

                if (!$existing) {
                    $results[] = ['id' => $id, 'status' => 'stale'];
                    continue;
                }

                if ($updatedBy === $existing['updated_by'] && $updatedAt < (int) $existing['updated_at']) {
                    $results[] = ['id' => $id, 'status' => 'stale', 'revision' => (int) $existing['revision']];
                    continue;
                }

                $open = $pdo->prepare("SELECT conflict_id FROM conflicts WHERE entity_id = ? AND status = 'open' FOR UPDATE");
                $open->execute([$id]);
                $conflictId = $open->fetchColumn() ?: bin2hex(random_bytes(16));
                $created = nowMs();
                $sql = 'INSERT INTO conflicts (
                    conflict_id, entity_id, entity_type, base_revision, current_revision,
                    current_updated_at, current_updated_by, current_ciphertext, current_deleted,
                    incoming_updated_at, incoming_updated_by, incoming_ciphertext, incoming_deleted,
                    status, created_at
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, \'open\', ?)
                  ON DUPLICATE KEY UPDATE
                    base_revision = VALUES(base_revision), current_revision = VALUES(current_revision),
                    current_updated_at = VALUES(current_updated_at), current_updated_by = VALUES(current_updated_by),
                    current_ciphertext = VALUES(current_ciphertext), current_deleted = VALUES(current_deleted),
                    incoming_updated_at = VALUES(incoming_updated_at), incoming_updated_by = VALUES(incoming_updated_by),
                    incoming_ciphertext = VALUES(incoming_ciphertext), incoming_deleted = VALUES(incoming_deleted), created_at = VALUES(created_at)';
                $cins = $pdo->prepare($sql);
                $cins->execute([
                    $conflictId, $id, $type, $baseRevision, (int) $existing['revision'],
                    (int) $existing['updated_at'], $existing['updated_by'], $existing['ciphertext'], (int) $existing['deleted'],
                    $updatedAt, $updatedBy, $blob, $deleted,
                    $created,
                ]);
                $results[] = [
                    'id' => $id,
                    'status' => 'conflict',
                    'conflictId' => $conflictId,
                    'current' => rowOut($existing),
                    'incoming' => [
                        'id' => $id,
                        'table' => $type,
                        'updatedAt' => $updatedAt,
                        'updatedBy' => $updatedBy,
                        'blob' => $blob,
                        'deleted' => (bool) $deleted,
                        'revision' => 0,
                    ],
                ];
            }
            $pdo->commit();
            respond(['ok' => true, 'results' => $results]);

        case 'resolve_conflict':
            $data = inputJson();
            $conflictId = requireString($data, 'conflictId', 80);
            $keep = (string) ($data['keep'] ?? '');
            if (!in_array($keep, ['current', 'incoming'], true)) fail('keep muss current oder incoming sein.');
            $pdo->beginTransaction();
            $stmt = $pdo->prepare("SELECT * FROM conflicts WHERE conflict_id = ? AND status = 'open' FOR UPDATE");
            $stmt->execute([$conflictId]);
            $conflict = $stmt->fetch();
            if (!$conflict) {
                $pdo->rollBack();
                fail('Konflikt nicht gefunden oder bereits entschieden.', 404);
            }

            $revision = (int) $conflict['current_revision'];
            if ($keep === 'incoming') {
                $revision = nextRevision($pdo);
                $upd = $pdo->prepare('UPDATE entities SET entity_type = ?, updated_at = ?, updated_by = ?, ciphertext = ?, deleted = ?, revision = ? WHERE id = ?');
                $upd->execute([
                    $conflict['entity_type'],
                    (int) $conflict['incoming_updated_at'],
                    $conflict['incoming_updated_by'],
                    $conflict['incoming_ciphertext'],
                    (int) $conflict['incoming_deleted'],
                    $revision,
                    $conflict['entity_id'],
                ]);
            }
            $done = $pdo->prepare("UPDATE conflicts SET status = ?, resolved_at = ? WHERE conflict_id = ?");
            $done->execute(['resolved_' . $keep, nowMs(), $conflictId]);
            $estmt = $pdo->prepare('SELECT * FROM entities WHERE id = ?');
            $estmt->execute([$conflict['entity_id']]);
            $entity = $estmt->fetch();
            $pdo->commit();
            respond(['ok' => true, 'row' => rowOut($entity)]);

        case 'save_snapshot':
            $data = inputJson();
            $payload = requireString($data, 'payload', 50000000);
            $stmt = $pdo->prepare('INSERT INTO snapshots (created_at, payload) VALUES (?, ?)');
            $stmt->execute([nowMs(), $payload]);
            $pdo->exec('DELETE FROM snapshots WHERE id NOT IN (SELECT id FROM (SELECT id FROM snapshots ORDER BY created_at DESC LIMIT 10) AS keep_ids)');
            respond(['ok' => true]);

        case 'list_snapshots':
            $rows = $pdo->query('SELECT id, created_at FROM snapshots ORDER BY created_at DESC LIMIT 10')->fetchAll();
            respond(['ok' => true, 'snapshots' => array_map(fn($row) => [
                'id' => (int) $row['id'],
                'createdAt' => (int) $row['created_at'],
            ], $rows)]);

        case 'get_snapshot':
            $id = (int) ($_GET['id'] ?? 0);
            $stmt = $pdo->prepare('SELECT payload FROM snapshots WHERE id = ?');
            $stmt->execute([$id]);
            $payload = $stmt->fetchColumn();
            if (!is_string($payload)) fail('Snapshot nicht gefunden.', 404);
            respond(['ok' => true, 'payload' => $payload]);

        default:
            fail('Unbekannte Aktion.', 404);
    }
} catch (Throwable $e) {
    if ($pdo->inTransaction()) $pdo->rollBack();
    fail('Serverfehler: ' . $e->getMessage(), 500);
}
