CREATE UNIQUE INDEX "api_keys_key_hash_key" ON "api_keys"("key_hash");
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_attempt_count_nonnegative" CHECK ("attempt_count" >= 0);
ALTER TABLE "delivery_attempts" ADD CONSTRAINT "delivery_attempts_attempt_number_positive" CHECK ("attempt_number" > 0);
ALTER TABLE "endpoints" ADD CONSTRAINT "endpoints_event_types_nonempty" CHECK (cardinality("event_types") > 0);
