-- Apply before enabling the Growth OS schedule. No customer records are modified.
CREATE TABLE IF NOT EXISTS growth_snapshot (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  payload_json TEXT,
  generated_at TEXT,
  last_attempt_at TEXT,
  last_error TEXT,
  lock_token TEXT,
  lock_until TEXT
);
INSERT OR IGNORE INTO growth_snapshot (id) VALUES (1);

CREATE TABLE IF NOT EXISTS growth_task_state (
  task_key TEXT PRIMARY KEY,
  state TEXT NOT NULL CHECK (state IN ('handled', 'snoozed')),
  until_at TEXT,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS growth_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  monthly_target REAL NOT NULL CHECK (monthly_target > 0 AND monthly_target <= 10000000)
);
INSERT OR IGNORE INTO growth_settings (id, monthly_target) VALUES (1, 10000);

CREATE TABLE IF NOT EXISTS growth_action_log (
  id TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  task_key TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_growth_action_log_time ON growth_action_log(created_at);
