-- Add UNIQUE constraint to identity.section for upsert support
-- Preserves the most recent entry per section when deduplicating

CREATE TABLE identity_new (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    section TEXT NOT NULL UNIQUE,
    content TEXT NOT NULL,
    weight REAL DEFAULT 0.7,
    connections TEXT DEFAULT '[]',
    timestamp TEXT DEFAULT (datetime('now'))
);

INSERT INTO identity_new (section, content, weight, connections, timestamp)
  SELECT section, content, weight, connections, timestamp FROM identity
  GROUP BY section HAVING MAX(id);

DROP TABLE identity;

ALTER TABLE identity_new RENAME TO identity;

CREATE INDEX idx_identity_section ON identity(section);
