# Real-process delivery recovery test

Start the isolated test stack as in the root README, run `npm run build`, then
`node tools/load-test/run.cjs` from the repository root. Uses only local test
PostgreSQL on 55432 and Redis on 56379. Each run creates and removes a uniquely
named benchmark database and BullMQ namespace. Only the test worker substitutes
an exact loopback fixture for URL validation; the signed HTTP path is real.

The first receiver response is withheld while the sending worker is killed. Three
new workers drain the queue. Ten concurrent producers submit the remaining 999 events.
The runner fails unless all 1000 succeed, only the interrupted delivery needs a second
attempt and no simultaneous duplicate receipt is observed. A measured run (2026-12-10) completed 1,000 signed deliveries with one recovered
send, no concurrent duplicate receipts, 215 ingestions/s, 93 first receipts/s
and 3,292/6,138 ms p50/p95 first-receipt latency. Timings cover local HTTP,
Prisma and Docker Desktop; they are not capacity promises for Internet receivers.
