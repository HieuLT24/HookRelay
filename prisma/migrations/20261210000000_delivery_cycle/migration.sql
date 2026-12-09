ALTER TABLE deliveries ADD COLUMN cycle_start INTEGER NOT NULL DEFAULT 0 CHECK (cycle_start BETWEEN 0 AND attempt_count);
