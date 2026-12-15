# Stress & Spike Test Results — Phase 17

- **HTTP Spike (30 concurrent workers, 300 requests):** Sustained **757.3 RPS** with **0 errors**, p95 **86.45 ms**, max **102.38 ms** on a single local NestJS process.
- **Booking Slot Contention Stress (10 -> 25 -> 50 concurrent competing clients):**
  - 10 concurrent: 1 winner, 9 conflicts (**253.47 ms**).
  - 25 concurrent: 1 winner, 24 conflicts (**34.24 ms**).
  - 50 concurrent: 1 winner, 49 conflicts (**57.36 ms**).
  - Zero overlapping active bookings; zero unhandled deadlocks.
- **Financial Capture & Ledger Contention Stress:** 20 simultaneous duplicate payment webhook inserts + 15 simultaneous duplicate `finance_entries` inserts -> strictly 1 winner each; zero duplicates.
- **Hardware Saturation Note:** Local Docker Desktop host tests did not saturate the 8-core / 31.9 GB host; staging saturation testing against production-like DB pool sizes remains Phase 18 work.
