/**
 * API Client
 * Helper functions for interacting with the Travel Planner API in k6 tests,
 * with per-request expected status callbacks and optimistic-locking retries.
 */

import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter, Rate } from 'k6/metrics';
import { ENDPOINTS, DEFAULT_HEADERS, RETRY_CONFIG } from '../config/endpoints.js';

// Custom metrics:
// - api_errors: Rate of real unexpected status codes, network errors, and 5xx responses
// - optimistic_lock_conflicts: Counter of expected 409 Conflict responses
// - optimistic_lock_retry_successes: Counter of updates that succeeded after a 409 retry
// - concurrent_not_found_races: Counter of expected 404 responses due to concurrent deletions
export const errorRate = new Rate('api_errors');
export const conflictCounter = new Counter('optimistic_lock_conflicts');
export const conflictRetrySuccessCounter = new Counter('optimistic_lock_retry_successes');
export const concurrentNotFoundCounter = new Counter('concurrent_not_found_races');

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Safely parses a JSON response body.
 * @param {string} body - Raw HTTP response body
 * @returns {object|array|null} Parsed JSON or null on failure
 */
function safeParseJson(body) {
  if (!body) return null;
  try {
    return JSON.parse(body);
  } catch (e) {
    return null;
  }
}

/**
 * Validates the 409 Conflict JSON body returned by app/errors.py:
 * {
 *   "error": "Conflict: <resource> was modified by another user",
 *   "current_version": <int>,
 *   "message": "Please refresh and try again"
 * }
 * @param {object|null} body - Parsed JSON body
 * @param {string} resourceName - Expected resource label ("Travel plan" or "Location")
 * @returns {boolean} True when body matches the API contract
 */
function isValidConflictBody(body, resourceName) {
  if (!body || typeof body !== 'object') return false;
  return (
    body.error === `Conflict: ${resourceName} was modified by another user` &&
    Number.isInteger(body.current_version) &&
    body.current_version >= 1 &&
    body.message === 'Please refresh and try again'
  );
}

/**
 * Sleeps for a brief retry backoff between RETRY_CONFIG.MIN_DELAY_MS and MAX_DELAY_MS.
 */
function sleepRetryBackoff() {
  const delayMs =
    RETRY_CONFIG.MIN_DELAY_MS +
    Math.random() * (RETRY_CONFIG.MAX_DELAY_MS - RETRY_CONFIG.MIN_DELAY_MS);
  sleep(delayMs / 1000);
}

/**
 * Executes an HTTP request with per-request http.expectedStatuses(...) callback.
 * Expected statuses (including expected 409 conflicts and concurrent 404 races on
 * resource endpoints) do not fail http_req_failed or checks.
 * Unexpected status codes, network errors (status 0), and 5xx responses increment api_errors.
 *
 * @param {string} method - HTTP method
 * @param {string} url - Request URL
 * @param {object|null} body - Optional JSON payload
 * @param {number|number[]} expectedStatuses - Expected HTTP status code(s)
 * @param {string} operationType - Metric tag ('read' or 'write')
 * @returns {object} k6 HTTP response
 */
function makeRequest(method, url, body = null, expectedStatuses = [200], operationType = 'read') {
  const statuses = Array.isArray(expectedStatuses) ? expectedStatuses : [expectedStatuses];

  const params = {
    headers: DEFAULT_HEADERS,
    tags: {
      type: operationType,
      endpoint: url.replace(/\/[0-9a-f-]{36}/g, '/:id'),
    },
    responseCallback: http.expectedStatuses(...statuses),
  };

  const payload = body !== null ? JSON.stringify(body) : null;
  const response = http.request(method, url, payload, params);

  const isNetworkOrServerError = response.status === 0 || response.status >= 500;
  const isExpectedStatus = statuses.includes(response.status);

  const statusOk = check(response, {
    [`status is one of [${statuses.join(',')}]`]: () => isExpectedStatus && !isNetworkOrServerError,
  });

  errorRate.add(statusOk ? 0 : 1);

  return response;
}

/**
 * Checks API health status (strict 200).
 * @returns {boolean} True if API reports healthy
 */
export function checkHealth() {
  const response = makeRequest('GET', ENDPOINTS.HEALTH, null, [200], 'read');
  const body = safeParseJson(response.body);

  return check(response, {
    'API is healthy': (r) => r.status === 200,
    'status is healthy': (r) => r.status === 200 && body !== null && body.status === 'healthy',
  });
}

/**
 * Lists travel plans (strict 200).
 * @returns {Array<object>|null} Array of travel plan summaries or null
 */
export function listTravelPlans() {
  const response = makeRequest('GET', ENDPOINTS.TRAVEL_PLANS, null, [200], 'read');
  const body = safeParseJson(response.body);

  const ok = check(response, {
    'plans list retrieved': (r) => r.status === 200,
    'response is array': (r) => r.status === 200 && Array.isArray(body),
  });

  return ok ? body : null;
}

/**
 * Creates a new travel plan (strict 201).
 * @param {object} planData - Travel plan creation payload
 * @returns {object|null} Created travel plan or null
 */
export function createTravelPlan(planData) {
  const response = makeRequest('POST', ENDPOINTS.TRAVEL_PLANS, planData, [201], 'write');
  const body = safeParseJson(response.body);

  const ok = check(response, {
    'plan created successfully': (r) => r.status === 201,
    'plan has valid UUID': (r) => r.status === 201 && body !== null && UUID_REGEX.test(body.id),
    'plan has version 1': (r) => r.status === 201 && body !== null && body.version === 1,
  });

  if (!ok || !body) {
    console.error(`POST /api/travel-plans failed (status ${response.status}): ${response.body}`);
    return null;
  }

  return body;
}

/**
 * Retrieves a travel plan with its locations by ID.
 * Expects [200, 404] by default to tolerate concurrent deletions by other VUs.
 * @param {string} planId - Travel plan UUID
 * @param {object} [opts] - Options ({ strict: boolean })
 * @returns {object|null} Travel plan details, or null if 404 / error
 */
export function getTravelPlan(planId, opts = {}) {
  const expectedStatuses = opts.strict ? [200] : [200, 404];
  const response = makeRequest(
    'GET',
    ENDPOINTS.TRAVEL_PLAN_BY_ID(planId),
    null,
    expectedStatuses,
    'read'
  );

  if (response.status === 404 && !opts.strict) {
    concurrentNotFoundCounter.add(1);
    return null;
  }

  const body = safeParseJson(response.body);
  const ok = check(response, {
    'plan retrieved successfully': (r) => r.status === 200,
    'plan has locations array': (r) => r.status === 200 && body !== null && Array.isArray(body.locations),
    'plan locations include version': (r) => {
      if (r.status !== 200 || !body || !Array.isArray(body.locations)) return false;
      return body.locations.every((loc) => Number.isInteger(loc.version) && loc.version >= 1);
    },
  });

  if (!ok || !body) {
    console.error(`GET /api/travel-plans/${planId} failed (status ${response.status}): ${response.body}`);
    return null;
  }

  return body;
}

/**
 * Verifies that a deleted travel plan returns 404 Not Found.
 * @param {string} planId - Travel plan UUID
 * @returns {boolean} True if API returned 404
 */
export function verifyPlanDeleted(planId) {
  const response = makeRequest('GET', ENDPOINTS.TRAVEL_PLAN_BY_ID(planId), null, [404], 'read');
  return check(response, {
    'plan is deleted (404)': (r) => r.status === 404,
  });
}

/**
 * Updates a travel plan using optimistic locking.
 * Expects [200, 404, 409] by default (or [409] when opts.expectConflict is true).
 * @param {string} planId - Travel plan UUID
 * @param {object} updateData - Update payload including `version`
 * @param {object} [opts] - Options ({ expectConflict: boolean, strict: boolean })
 * @returns {object|null} Updated plan, { conflict: true, current_version, body }, { notFound: true }, or null
 */
export function updateTravelPlan(planId, updateData, opts = {}) {
  const expectConflict = Boolean(opts.expectConflict);
  const expectedStatuses = expectConflict ? [409] : opts.strict ? [200, 409] : [200, 404, 409];

  const response = makeRequest(
    'PUT',
    ENDPOINTS.TRAVEL_PLAN_BY_ID(planId),
    updateData,
    expectedStatuses,
    'write'
  );

  if (response.status === 404 && !expectConflict && !opts.strict) {
    concurrentNotFoundCounter.add(1);
    return { notFound: true, status: 404 };
  }

  const body = safeParseJson(response.body);

  if (response.status === 409) {
    conflictCounter.add(1);
    check(response, {
      'plan optimistic lock conflict returned (409)': (r) => r.status === 409,
      'plan conflict response has valid body': () => isValidConflictBody(body, 'Travel plan'),
    });
    return {
      conflict: true,
      status: 409,
      current_version: body ? body.current_version : null,
      body,
    };
  }

  if (response.status === 200) {
    if (expectConflict) {
      check(response, {
        'plan optimistic lock conflict returned (409)': () => false,
      });
      return body;
    }

    check(response, {
      'plan updated successfully': (r) => r.status === 200,
      'plan version incremented': () => body !== null && body.version === updateData.version + 1,
    });
    return body;
  }

  console.error(`PUT /api/travel-plans/${planId} failed (status ${response.status}): ${response.body}`);
  return null;
}

/**
 * Updates a travel plan with automatic retry on 409 Conflict (up to 3 retries).
 * Reads `current_version` from the 409 JSON body (falling back to GET if missing),
 * sleeps briefly (50-150ms), and retries. Exits gracefully if the plan is deleted (404).
 *
 * @param {string} planId - Travel plan UUID
 * @param {function(number): object} buildPayload - Function receiving version and returning PUT body
 * @param {number} initialVersion - Starting version number
 * @param {number} [maxRetries=RETRY_CONFIG.MAX_RETRIES] - Maximum retry attempts after 409
 * @returns {object|null} Updated plan, { notFound: true }, { conflict: true, ... }, or null
 */
export function updateTravelPlanWithRetry(
  planId,
  buildPayload,
  initialVersion,
  maxRetries = RETRY_CONFIG.MAX_RETRIES
) {
  let version = initialVersion;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const result = updateTravelPlan(planId, buildPayload(version));
    if (!result || result.notFound) {
      return result;
    }

    if (!result.conflict) {
      if (attempt > 0) {
        conflictRetrySuccessCounter.add(1);
      }
      return result;
    }

    if (attempt === maxRetries) {
      return result;
    }

    if (Number.isInteger(result.current_version) && result.current_version >= 1) {
      version = result.current_version;
    } else {
      const refreshed = getTravelPlan(planId);
      if (!refreshed) {
        return { notFound: true, status: 404 };
      }
      version = refreshed.version;
    }

    sleepRetryBackoff();
  }

  return null;
}

/**
 * Deletes a travel plan by ID.
 * Expects [204, 404] by default to tolerate concurrent deletions by other VUs.
 * @param {string} planId - Travel plan UUID
 * @param {object} [opts] - Options ({ strict: boolean })
 * @returns {boolean} True if deleted (204), false if 404 or error
 */
export function deleteTravelPlan(planId, opts = {}) {
  const expectedStatuses = opts.strict ? [204] : [204, 404];
  const response = makeRequest(
    'DELETE',
    ENDPOINTS.TRAVEL_PLAN_BY_ID(planId),
    null,
    expectedStatuses,
    'write'
  );

  if (response.status === 404 && !opts.strict) {
    concurrentNotFoundCounter.add(1);
    return false;
  }

  return check(response, {
    'plan deleted successfully': (r) => r.status === 204,
  });
}

/**
 * Adds a location to a travel plan.
 * Expects [201, 404] by default to tolerate concurrent deletion of the parent plan.
 * @param {string} planId - Travel plan UUID
 * @param {object} locationData - Location creation payload
 * @param {object} [opts] - Options ({ strict: boolean })
 * @returns {object|null} Created location (with `version: 1`) or null
 */
export function addLocation(planId, locationData, opts = {}) {
  const expectedStatuses = opts.strict ? [201] : [201, 404];
  const response = makeRequest(
    'POST',
    ENDPOINTS.LOCATIONS_FOR_PLAN(planId),
    locationData,
    expectedStatuses,
    'write'
  );

  if (response.status === 404 && !opts.strict) {
    concurrentNotFoundCounter.add(1);
    return null;
  }

  const body = safeParseJson(response.body);
  const ok = check(response, {
    'location created successfully': (r) => r.status === 201,
    'location has visit_order': (r) => r.status === 201 && body !== null && body.visit_order >= 1,
    'location has version 1': (r) => r.status === 201 && body !== null && body.version === 1,
    'location linked to plan': (r) => r.status === 201 && body !== null && body.travel_plan_id === planId,
  });

  if (!ok || !body) {
    console.error(
      `POST /api/travel-plans/${planId}/locations failed (status ${response.status}): ${response.body}`
    );
    return null;
  }

  return body;
}

/**
 * Updates a location using optimistic locking.
 * Strips `visit_order` because UpdateLocationRequest does not accept it.
 * Expects [200, 404, 409] by default (or [409] when opts.expectConflict is true).
 *
 * @param {string} locationId - Location UUID
 * @param {object} updateData - Update payload including integer `version` >= 1
 * @param {object} [opts] - Options ({ expectConflict: boolean, strict: boolean })
 * @returns {object|null} Updated location, { conflict: true, current_version, body }, { notFound: true }, or null
 */
export function updateLocation(locationId, updateData, opts = {}) {
  const expectConflict = Boolean(opts.expectConflict);
  const expectedStatuses = expectConflict ? [409] : opts.strict ? [200, 409] : [200, 404, 409];

  // Never send visit_order in PUT /api/locations/{id}
  const sanitizedPayload = { ...updateData };
  delete sanitizedPayload.visit_order;

  const response = makeRequest(
    'PUT',
    ENDPOINTS.LOCATION_BY_ID(locationId),
    sanitizedPayload,
    expectedStatuses,
    'write'
  );

  if (response.status === 404 && !expectConflict && !opts.strict) {
    concurrentNotFoundCounter.add(1);
    return { notFound: true, status: 404 };
  }

  const body = safeParseJson(response.body);

  if (response.status === 409) {
    conflictCounter.add(1);
    check(response, {
      'location optimistic lock conflict returned (409)': (r) => r.status === 409,
      'location conflict response has valid body': () => isValidConflictBody(body, 'Location'),
    });
    return {
      conflict: true,
      status: 409,
      current_version: body ? body.current_version : null,
      body,
    };
  }

  if (response.status === 200) {
    if (expectConflict) {
      check(response, {
        'location optimistic lock conflict returned (409)': () => false,
      });
      return body;
    }

    check(response, {
      'location updated successfully': (r) => r.status === 200,
      'location version incremented': () =>
        body !== null && body.version === sanitizedPayload.version + 1,
    });
    return body;
  }

  console.error(`PUT /api/locations/${locationId} failed (status ${response.status}): ${response.body}`);
  return null;
}

/**
 * Updates a location with automatic retry on 409 Conflict (up to 3 retries).
 * Reads `current_version` from the 409 JSON body (falling back to GET /api/travel-plans/{planId}
 * if missing), sleeps briefly (50-150ms), and retries. Exits gracefully if deleted (404).
 *
 * @param {string} planId - Parent travel plan UUID (used if GET fallback is needed)
 * @param {string} locationId - Location UUID
 * @param {function(number): object} buildPayload - Function receiving version and returning PUT body
 * @param {number} initialVersion - Starting version number
 * @param {number} [maxRetries=RETRY_CONFIG.MAX_RETRIES] - Maximum retry attempts after 409
 * @returns {object|null} Updated location, { notFound: true }, { conflict: true, ... }, or null
 */
export function updateLocationWithRetry(
  planId,
  locationId,
  buildPayload,
  initialVersion,
  maxRetries = RETRY_CONFIG.MAX_RETRIES
) {
  let version = initialVersion;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const result = updateLocation(locationId, buildPayload(version));
    if (!result || result.notFound) {
      return result;
    }

    if (!result.conflict) {
      if (attempt > 0) {
        conflictRetrySuccessCounter.add(1);
      }
      return result;
    }

    if (attempt === maxRetries) {
      return result;
    }

    if (Number.isInteger(result.current_version) && result.current_version >= 1) {
      version = result.current_version;
    } else {
      const refreshedPlan = getTravelPlan(planId);
      if (!refreshedPlan || !Array.isArray(refreshedPlan.locations)) {
        return { notFound: true, status: 404 };
      }
      const refreshedLoc = refreshedPlan.locations.find((loc) => loc.id === locationId);
      if (!refreshedLoc) {
        return { notFound: true, status: 404 };
      }
      version = refreshedLoc.version;
    }

    sleepRetryBackoff();
  }

  return null;
}

/**
 * Deletes a location by ID.
 * Expects [204, 404] by default to tolerate concurrent deletions by other VUs.
 * @param {string} locationId - Location UUID
 * @param {object} [opts] - Options ({ strict: boolean })
 * @returns {boolean} True if deleted (204), false if 404 or error
 */
export function deleteLocation(locationId, opts = {}) {
  const expectedStatuses = opts.strict ? [204] : [204, 404];
  const response = makeRequest(
    'DELETE',
    ENDPOINTS.LOCATION_BY_ID(locationId),
    null,
    expectedStatuses,
    'write'
  );

  if (response.status === 404 && !opts.strict) {
    concurrentNotFoundCounter.add(1);
    return false;
  }

  return check(response, {
    'location deleted successfully': (r) => r.status === 204,
  });
}

/**
 * Sends an invalid payload expecting 400 Validation Error.
 * @param {string} method - HTTP method
 * @param {string} url - Request URL
 * @param {object} invalidData - Invalid payload
 * @returns {boolean} True if API returned 400 with Validation error
 */
export function testValidation(method, url, invalidData) {
  const response = makeRequest(method, url, invalidData, [400], 'write');
  const body = safeParseJson(response.body);

  return check(response, {
    'validation error returned': (r) => r.status === 400,
    'error message present': (r) =>
      r.status === 400 &&
      body !== null &&
      typeof body.error === 'string' &&
      body.error.includes('Validation'),
  });
}

/**
 * Sleeps for a random think time between min and max seconds.
 * @param {number} min - Minimum pause in seconds
 * @param {number} max - Maximum pause in seconds
 */
export function thinkTime(min = 1, max = 3) {
  const duration = Math.random() * (max - min) + min;
  sleep(duration);
}
