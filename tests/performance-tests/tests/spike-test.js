/**
 * ============================================================================
 * SPIKE TEST
 * ============================================================================
 *
 * PURPOSE:
 * Evaluate how TravelerAPI handles a sudden traffic surge from baseline
 * (10 VUs -> 280 VUs in 15s) and recovers after dropping rapidly back to
 * baseline, using the shared multi-user pool with optimistic-locking retries.
 * Strict p(95) < 200ms threshold is preserved.
 *
 * STAGES (3m30s total, spike to 280 VUs):
 * 1. Baseline (30s): 0 -> 10 VUs
 * 2. Sharp spike (15s): 10 -> 280 VUs
 * 3. Brief hold (1m): 280 VUs
 * 4. Fast drop (15s): 280 -> 10 VUs
 * 5. Recovery observation (1m15s): 10 VUs
 * 6. Ramp-down (15s): 10 -> 0 VUs
 *
 * SHARED POOL PROBABILITIES:
 * - Seed pool: 12 travel plans (each with 1-2 locations)
 * - Create new plan: 25% of iterations (or when pool < 8)
 * - Delete plan: 22% of iterations when pool > 8 (50% when pool > 30)
 * ============================================================================
 */

import { sleep } from 'k6';
import { SPIKE_THRESHOLDS } from '../config/endpoints.js';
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

const RUN_PREFIX = '[k6-spike]';
const SEED_POOL_SIZE = 12;
const MIN_POOL_SIZE = 8;
const MAX_POOL_SIZE = 30;
const CREATE_PROBABILITY = 0.25;
const DELETE_PROBABILITY = 0.22;

export const options = {
  stages: [
    { duration: '30s', target: 10 },
    { duration: '15s', target: 280 },
    { duration: '1m', target: 280 },
    { duration: '15s', target: 10 },
    { duration: '1m15s', target: 10 },
    { duration: '15s', target: 0 },
  ],

  thresholds: {
    ...SPIKE_THRESHOLDS,
  },

  userAgent: 'K6-SpikeTest/1.0',
};

function makePrefixedTitle(baseTitle) {
  return `${RUN_PREFIX} ${baseTitle}`.slice(0, 200);
}

export function setup() {
  console.log('='.repeat(80));
  console.log('Starting Spike Test (10 -> 280 -> 10 -> 0 VUs, duration: 3m30s)');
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

  thinkTime(0.15, 0.35);

  // Mix of reads and concurrent writes during the spike
  if (Math.random() < 0.50) {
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
  }

  const deleteProb =
    pool.length > MAX_POOL_SIZE ? 0.50 : pool.length > MIN_POOL_SIZE ? DELETE_PROBABILITY : 0;
  if (Math.random() < deleteProb) {
    deleteTravelPlan(plan.id);
  }

  thinkTime(0.15, 0.4);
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
  console.log('Spike Test completed');
  console.log('='.repeat(80));
}
