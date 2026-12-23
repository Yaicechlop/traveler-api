/**
 * ============================================================================
 * STRESS TEST
 * ============================================================================
 *
 * PURPOSE:
 * Progressively overload TravelerAPI far beyond normal single-machine capacity
 * (100 -> 200 -> 350 -> 500 VUs, then ramp down to 0 to verify recovery).
 * Strict p(95) < 200ms threshold is intentionally preserved so overload
 * legitimately breaches latency while demonstrating degradation and recovery.
 *
 * STAGES (6m30s total, peak 500 VUs):
 * 1. Step 1 (1m): 0 -> 100 VUs
 * 2. Step 2 (1m30s): 100 -> 200 VUs
 * 3. Step 3 (1m30s): 200 -> 350 VUs
 * 4. Peak overload (1m30s): 350 -> 500 VUs
 * 5. Recovery ramp-down (1m): 500 -> 0 VUs
 *
 * SHARED POOL PROBABILITIES:
 * - Seed pool: 12 travel plans (each with 1-2 locations)
 * - Create new plan: 25% of iterations (or when pool < 8)
 * - Delete plan: 22% of iterations when pool > 8 (50% when pool > 30)
 * ============================================================================
 */

import { sleep } from 'k6';
import { STRESS_THRESHOLDS } from '../config/endpoints.js';
import {
  listTravelPlans,
  createTravelPlan,
  getTravelPlan,
  addLocation,
  updateLocationWithRetry,
  updateTravelPlanWithRetry,
  deleteLocation,
  deleteTravelPlan,
  thinkTime,
} from '../utils/api-client.js';
import {
  generateTravelPlan,
  generateTravelPlanUpdate,
  generateLocation,
  generateLocationUpdate,
  randomIntBetween,
} from '../utils/data-generator.js';

const RUN_PREFIX = '[k6-stress]';
const SEED_POOL_SIZE = 12;
const MIN_POOL_SIZE = 8;
const MAX_POOL_SIZE = 30;
const CREATE_PROBABILITY = 0.25;
const DELETE_PROBABILITY = 0.22;

export const options = {
  stages: [
    { duration: '1m', target: 100 },
    { duration: '1m30s', target: 200 },
    { duration: '1m30s', target: 350 },
    { duration: '1m30s', target: 500 },
    { duration: '1m', target: 0 },
  ],

  thresholds: {
    ...STRESS_THRESHOLDS,
  },

  userAgent: 'K6-StressTest/1.0',
};

function makePrefixedTitle(baseTitle) {
  return `${RUN_PREFIX} ${baseTitle}`.slice(0, 200);
}

export function setup() {
  console.log('='.repeat(80));
  console.log('Starting Stress Test (100 -> 200 -> 350 -> 500 -> 0 VUs, duration: 6m30s)');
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
        addLocation(plan.id, generateLocation(), { strict: true });
      }
      seedPlanIds.push(plan.id);
    }
  }

  return { seedPlanIds };
}

export default function () {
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
      sleep(0.2);
      return;
    }
    addLocation(created.id, generateLocation());
    targetPlanId = created.id;
  } else {
    targetPlanId = pool[Math.floor(Math.random() * pool.length)].id;
  }

  const plan = getTravelPlan(targetPlanId);
  if (!plan) {
    return;
  }

  thinkTime(0.1, 0.25);

  if (plan.locations.length === 0 || (plan.locations.length < 4 && Math.random() < 0.20)) {
    addLocation(plan.id, generateLocation());
  }

  if (plan.locations.length > 0) {
    const loc = plan.locations[Math.floor(Math.random() * plan.locations.length)];
    const locResult = updateLocationWithRetry(
      plan.id,
      loc.id,
      (ver) => generateLocationUpdate(ver),
      loc.version
    );
    if (!locResult || locResult.notFound) {
      return;
    }

    if (plan.locations.length > 3 && Math.random() < 0.25) {
      deleteLocation(loc.id);
    }
  }

  const planResult = updateTravelPlanWithRetry(
    plan.id,
    (ver) =>
      generateTravelPlanUpdate(ver, {
        title: makePrefixedTitle(plan.title.replace(`${RUN_PREFIX} `, '')),
      }),
    plan.version
  );
  if (!planResult || planResult.notFound) {
    return;
  }

  const deleteProb =
    pool.length > MAX_POOL_SIZE ? 0.50 : pool.length > MIN_POOL_SIZE ? DELETE_PROBABILITY : 0;
  if (Math.random() < deleteProb) {
    deleteTravelPlan(plan.id);
  }

  thinkTime(0.1, 0.3);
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
  console.log('Stress Test completed');
  console.log('='.repeat(80));
}
