# How to Run

1. Install [k6](https://k6.io/).
2. Start PostgreSQL and the Travel Planner API on `http://127.0.0.1:4567`.
3. Optionally override the API URL with `-e API_URL=http://127.0.0.1:4567` (default is configured in `config/endpoints.js`).
4. Run the test suite scripts from `tests/performance-tests/`:
   - Smoke: `k6 run tests/smoke-test.js`
   - Load: `k6 run tests/load-test.js`
   - Stress: `k6 run tests/stress-test.js`
   - Spike: `k6 run tests/spike-test.js`
   - Endurance (30m): `k6 run tests/endurance-test.js`
