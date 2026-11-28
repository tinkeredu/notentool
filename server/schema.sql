-- tinkeredu SQL-Sync-Server (MySQL/MariaDB)
-- Alle fachlichen Inhalte in entities.blob und snapshots.payload sind clientseitig
-- verschluesselt (AES-GCM). Die Datenbank speichert keine Klartext-Noten.

CREATE TABLE IF NOT EXISTS vault_meta (
  id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
  pin_salt VARCHAR(128) NOT NULL,
  pin_iterations INT UNSIGNED NOT NULL,
  pin_verifier TEXT NOT NULL,
  key_wrapped TEXT NOT NULL,
  key_id VARCHAR(80) NOT NULL,
  updated_at BIGINT UNSIGNED NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sync_state (
  id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
  next_revision BIGINT UNSIGNED NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO sync_state (id, next_revision) VALUES (1, 0)
ON DUPLICATE KEY UPDATE next_revision = next_revision;

CREATE TABLE IF NOT EXISTS entities (
  id VARCHAR(160) NOT NULL PRIMARY KEY,
  entity_type VARCHAR(40) NOT NULL,
  updated_at BIGINT UNSIGNED NOT NULL,
  updated_by VARCHAR(80) NOT NULL,
  ciphertext MEDIUMTEXT NOT NULL,
  deleted TINYINT(1) NOT NULL DEFAULT 0,
  revision BIGINT UNSIGNED NOT NULL UNIQUE,
  INDEX idx_entities_type (entity_type),
  INDEX idx_entities_revision (revision)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS conflicts (
  conflict_id VARCHAR(64) NOT NULL PRIMARY KEY,
  entity_id VARCHAR(160) NOT NULL,
  entity_type VARCHAR(40) NOT NULL,
  base_revision BIGINT UNSIGNED NOT NULL,
  current_revision BIGINT UNSIGNED NOT NULL,
  current_updated_at BIGINT UNSIGNED NOT NULL,
  current_updated_by VARCHAR(80) NOT NULL,
  current_ciphertext MEDIUMTEXT NOT NULL,
  current_deleted TINYINT(1) NOT NULL,
  incoming_updated_at BIGINT UNSIGNED NOT NULL,
  incoming_updated_by VARCHAR(80) NOT NULL,
  incoming_ciphertext MEDIUMTEXT NOT NULL,
  incoming_deleted TINYINT(1) NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'open',
  created_at BIGINT UNSIGNED NOT NULL,
  resolved_at BIGINT UNSIGNED NULL,
  INDEX idx_conflicts_entity (entity_id),
  INDEX idx_conflicts_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS snapshots (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  created_at BIGINT UNSIGNED NOT NULL,
  payload MEDIUMTEXT NOT NULL,
  INDEX idx_snapshots_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
