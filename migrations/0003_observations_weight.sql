-- Add weight column to observations table
-- This was missing from the initial schema but required by the code

ALTER TABLE observations ADD COLUMN weight TEXT DEFAULT 'medium';

-- Add subconscious table if it doesn't exist (for daemon processing)
CREATE TABLE IF NOT EXISTS subconscious (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    state_type TEXT NOT NULL,
    data TEXT NOT NULL,
    updated_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_subconscious_type ON subconscious(state_type);
