/**
 * ============================================================================
 * SMOKE TEST
 * ============================================================================
 *
 * PURPOSE:
 * Fast baseline verification that the Travel Planner API is healthy and all
 * core endpoints work under light multi-user load, including deterministic
 * and shared-pool optimistic locking checks on locations and travel plans.
 *
 * STAGES (25s total, peak 5 VUs):
 * 1. Warm-up (5s): 0 -> 2 VUs
 * 2. Steady state (15s): 5 VUs
 * 3. Cool-down (5s): 5 -> 0 VUs
 *
 * SHARED POOL PROBABILITIES:
 * - Seed pool: 6 travel plans (each with 1-2 locations)
 * - Create new plan: 25% of iterations (or when pool < 4)
 * - Delete plan: 22% of iterations when pool > 4 (50% when pool > 15)
 * ============================================================================
 */

import { check, sleep } from 'k6';
import { SMOKE_THRESHOLDS } from '../config/endpoints.js';
import {
  checkHealth,
  listTravelPlans,
  createTravelPlan,
  getTravelPlan,
  addLocation,
  updateLocation,
  updateLocationWithRetry,
  updateTravelPlanWithRetry,
  deleteLocation,
  deleteTravelPlan,
  verifyPlanDeleted,
  thinkTime,
} from '../utils/api-client.js';
import {
  generateTravelPlan,
  generateTravelPlanUpdate,
  generateLocation,
  generateLocationWithDates,
  generateLocationUpdate,
  randomIntBetween,
} from '../utils/data-generator.js';

const RUN_PREFIX = '[k6-smoke]';
const SEED_POOL_SIZE = 6;
const MIN_POOL_SIZE = 4;
const MAX_POOL_SIZE = 15;
const CREATE_PROBABILITY = 0.25;
const DELETE_PROBABILITY = 0.22;

export const options = {
  stages: [
    { duration: '5s', target: 2 },
    { duration: '15s', target: 5 },
    { duration: '5s', target: 0 },
  ],

  thresholds: {
    ...SMOKE_THRESHOLDS,
    'optimistic_lock_conflicts': ['count>0'],
  },

  userAgent: 'K6-SmokeTest/1.0',
};

function makePrefixedTitle(baseTitle) {
  return `${RUN_PREFIX} ${baseTitle}`.slice(0, 200);
}

/**
 * Deterministic end-to-end verification of optimistic locking on locations:
 * create location (v1) -> valid update (v2) -> stale update (409 + current_version)
 * -> retry with current_version (v3) -> cleanup & 404 verification.
 */
function verifyLocationOptimisticLocking() {
  const planData = generateTravelPlan();
  planData.title = makePrefixedTitle('Deterministic Lock Check');

  const tempPlan = createTravelPlan(planData);
  if (!tempPlan) {
    return;
  }

  const loc = addLocation(tempPlan.id, generateLocation(), { strict: true });
  if (!loc) {
    deleteTravelPlan(tempPlan.id, { strict: true });
    return;
  }

  check(loc, {
    'deterministic location starts at version 1': (l) => l.version === 1,
  });

  // Valid update (v1 -> v2) without visit_order
  const updated = updateLocation(
    loc.id,
    {
      name: 'Smoke Lock Location (v2)',
      budget: 42.50,
      notes: 'Updated with version 1',
      version: loc.version,
    },
    { strict: true }
  );

  check(updated, {
    'deterministic location updated to version 2': (l) => l !== null && l.version === 2,
  });

  // Stale-version update expecting 409 with current_version = 2
  const conflict = updateLocation(
    loc.id,
    {
      name: 'Smoke Lock Location (Stale)',
      version: loc.version,
    },
    { expectConflict: true }
  );

  check(conflict, {
    'stale location PUT returned 409 with current_version 2': (res) =>
      res !== null && res.conflict === true && res.current_version === 2,
  });

  // Retry using current_version returned by 409 (v2 -> v3)
  if (conflict && conflict.current_version) {
    const retried = updateLocation(
      loc.id,
      {
        name: 'Smoke Lock Location (v3)',
        notes: 'Retried with current_version from 409',
        version: conflict.current_version,
      },
      { strict: true }
    );

    check(retried, {
      'retried location PUT succeeded with version 3': (l) => l !== null && l.version === 3,
    });
  }

  if (deleteTravelPlan(tempPlan.id, { strict: true })) {
    verifyPlanDeleted(tempPlan.id);
  }
}

export function setup() {
  console.log('='.repeat(80));
  console.log('Starting Smoke Test (up to 5 VUs, duration: 25s)');
  console.log(`Seeding ${SEED_POOL_SIZE} shared travel plans with 1-2 locations each...`);
  console.log('='.repeat(80));

  const seedPlanIds = [];
  for (let i = 0; i < SEED_POOL_SIZE; i++) {
    const planData = generateTravelPlan();
    planData.title = makePrefixedTitle(`Seed Plan ${i + 1}`);
    const plan = createTravelPlan(planData);
    if (plan) {
      const locCount = randomIntBetween(1, 2);
      for (let j = 0; j < locCount; j++) {
        addLocation(plan.id, generateLocationWithDates(20 + i + j), { strict: true });
      }
      seedPlanIds.push(plan.id);
    }
  }

  return { seedPlanIds };
}

export default function () {
  // 1. Health check (strict 200)
  if (!checkHealth()) {
    return;
  }

  // 2. Run deterministic location optimistic locking check once per VU
  if (__ITER === 0) {
    verifyLocationOptimisticLocking();
  }

  // 3. Shared multi-user pool workload
  const allPlans = listTravelPlans();
  if (!allPlans) {
    sleep(0.2);
    return;
  }

  const pool = allPlans.filter((p) => typeof p.title === 'string' && p.title.startsWith(RUN_PREFIX));
  let targetPlanId;

  if (pool.length < MIN_POOL_SIZE || Math.random() < CREATE_PROBABILITY) {
    const planData = generateTravelPlan();
    planData.title = makePrefixedTitle(planData.title);
    const created = createTravelPlan(planData);
    if (!created) {
      return;
    }
    addLocation(created.id, generateLocationWithDates(30));
    targetPlanId = created.id;
  } else {
    targetPlanId = pool[Math.floor(Math.random() * pool.length)].id;
  }

  const plan = getTravelPlan(targetPlanId);
  if (!plan) {
    // Concurrently deleted by another VU; exit iteration gracefully
    return;
  }

  thinkTime(0.15, 0.35);

  // Add location if none exist, or update an existing location with 409 retry
  if (plan.locations.length === 0) {
    addLocation(plan.id, generateLocation());
  } else {
    const loc = plan.locations[Math.floor(Math.random() * plan.locations.length)];
    const locUpdateRes = updateLocationWithRetry(
      plan.id,
      loc.id,
      (ver) => generateLocationUpdate(ver),
      loc.version
    );
    if (!locUpdateRes || locUpdateRes.notFound) {
      return;
    }

    if (plan.locations.length > 2 && Math.random() < 0.20) {
      deleteLocation(loc.id);
    }
  }

  // Update travel plan with 409 retry
  const planUpdateRes = updateTravelPlanWithRetry(
    plan.id,
    (ver) =>
      generateTravelPlanUpdate(ver, {
        title: makePrefixedTitle(plan.title.replace(`${RUN_PREFIX} `, '')),
      }),
    plan.version
  );
  if (!planUpdateRes || planUpdateRes.notFound) {
    return;
  }

  // Probabilistic deletion balanced with creation
  const deleteProb =
    pool.length > MAX_POOL_SIZE ? 0.50 : pool.length > MIN_POOL_SIZE ? DELETE_PROBABILITY : 0;
  if (Math.random() < deleteProb) {
    deleteTravelPlan(plan.id);
  }

  thinkTime(0.2, 0.4);
}

export function teardown(data) {
  const remaining = listTravelPlans() || [];
  for (const p of remaining) {
    if (typeof p.title === 'string' && p.title.startsWith(RUN_PREFIX)) {
      deleteTravelPlan(p.id);
    }
  }
  if (data && data.seedPlanIds) {
    for (const id of data.seedPlanIds) {
      deleteTravelPlan(id);
    }
  }
  console.log('='.repeat(80));
  console.log('Smoke Test completed');
  console.log('='.repeat(80));
}
