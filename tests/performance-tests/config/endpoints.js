/**
 * API Configuration and Endpoints
 * Centralized configuration for all k6 performance tests.
 */

// Base API URL (can be overridden via API_URL environment variable)
export const BASE_URL = __ENV.API_URL || 'http://127.0.0.1:4567';

// API Endpoints
export const ENDPOINTS = {
  TRAVEL_PLANS: `${BASE_URL}/api/travel-plans`,
  TRAVEL_PLAN_BY_ID: (id) => `${BASE_URL}/api/travel-plans/${id}`,
  LOCATIONS_FOR_PLAN: (planId) => `${BASE_URL}/api/travel-plans/${planId}/locations`,
  LOCATION_BY_ID: (id) => `${BASE_URL}/api/locations/${id}`,
  HEALTH: `${BASE_URL}/health`,
};

// Strict per-HTTP-request thresholds for Load tests (never applied to iteration_duration)
export const DEFAULT_THRESHOLDS = {
  'http_req_duration': ['p(95)<200'],
  'http_req_failed': ['rate<0.01'],
  'api_errors': ['rate<0.01'],
  'checks': ['rate>0.95'],
};

// Strict thresholds for Smoke test
export const SMOKE_THRESHOLDS = {
  'http_req_duration': ['p(95)<200'],
  'http_req_failed': ['rate<0.01'],
  'api_errors': ['rate==0'],
  'checks': ['rate>0.95'],
};

// Strict thresholds for Stress test (kept at p(95)<200 so overload breaches latency cleanly)
export const STRESS_THRESHOLDS = {
  'http_req_duration': ['p(95)<200'],
  'http_req_failed': ['rate<0.01'],
  'api_errors': ['rate<0.01'],
  'checks': ['rate>0.95'],
};

// Strict thresholds for Spike test
export const SPIKE_THRESHOLDS = {
  'http_req_duration': ['p(95)<200'],
  'http_req_failed': ['rate<0.01'],
  'api_errors': ['rate<0.01'],
  'checks': ['rate>0.95'],
};

// Strict thresholds for 30-minute Endurance (Soak) test
export const ENDURANCE_THRESHOLDS = {
  'http_req_duration': ['p(95)<200'],
  'http_req_failed': ['rate<0.01'],
  'api_errors': ['rate<0.01'],
  'checks': ['rate>0.95'],
};

// Default HTTP headers
export const DEFAULT_HEADERS = {
  'Content-Type': 'application/json',
};

// Think time bounds between user actions (seconds)
export const THINK_TIME = {
  MIN: 1,
  MAX: 3,
};

// Retry configuration for 409 Conflict optimistic-locking retries
export const RETRY_CONFIG = {
  MAX_RETRIES: 3,
  MIN_DELAY_MS: 50,
  MAX_DELAY_MS: 150,
};
