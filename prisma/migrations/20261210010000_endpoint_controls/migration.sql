ALTER TABLE api_keys ADD COLUMN rate_window timestamp(3), ADD COLUMN rate_count int NOT NULL DEFAULT 0;
ALTER TABLE endpoints ADD COLUMN previous_secret text, ADD COLUMN previous_until timestamp(3),
  ADD COLUMN next_probe_at timestamp(3), ADD COLUMN next_send_at timestamp(3);
CREATE INDEX endpoints_probe_due ON endpoints(next_probe_at) WHERE next_probe_at IS NOT NULL AND deleted_at IS NULL;
