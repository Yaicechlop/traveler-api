/**
 * ============================================================================
 * ENDURANCE (SOAK) TEST
 * ============================================================================
 *
 * PURPOSE:
 * Validate long-term stability of TravelerAPI over a sustained 30-minute run
 * to uncover memory leaks, connection pool leaks, latency drift, or database
 * bloat. Uses balanced probabilistic create/delete around a bounded shared
 * pool so VUs continuously exercise multi-user optimistic-locking collisions
 * while keeping database size steady and passing GREEN under p(95) < 200ms.
 *
 * STAGES (30m total, sustained 40 VUs):
 * 1. Ramp-up (2m): 0 -> 40 VUs
 * 2. Sustained soak (26m): 40 VUs
 * 3. Ramp-down (2m): 40 -> 0 VUs
 *
 * SHARED POOL PROBABILITIES:
 * - Seed pool: 12 travel plans (each with 1-2 locations)
 * - Create new plan: 25% of iterations (or when pool < 8)
 * - Delete plan: 22% of iterations when pool > 8 (50% when pool > 30)
 * ============================================================================
 */

import { sleep } from 'k6';
import { ENDURANCE_THRESHOLDS } from '../config/endpoints.js';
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
  generateLocationWithDates,
  generateLocationUpdate,
  randomIntBetween,
} from '../utils/data-generator.js';

const RUN_PREFIX = '[k6-endurance]';
const SEED_POOL_SIZE = 12;
const MIN_POOL_SIZE = 8;
const MAX_POOL_SIZE = 30;
const CREATE_PROBABILITY = 0.25;
const DELETE_PROBABILITY = 0.22;

export const options = {
  stages: [
    { duration: '2m', target: 40 },
    { duration: '26m', target: 40 },
    { duration: '2m', target: 0 },
  ],

  thresholds: {
    ...ENDURANCE_THRESHOLDS,
  },

  noConnectionReuse: false,
  userAgent: 'K6-EnduranceTest/1.0',
};

function makePrefixedTitle(baseTitle) {
  return `${RUN_PREFIX} ${baseTitle}`.slice(0, 200);
}

export function setup() {
  console.log('='.repeat(80));
  console.log('Starting Endurance (Soak) Test (target: 40 VUs, duration: 30m)');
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
  // 1. Fetch shared travel plans list (strict 200)
  const allPlans = listTravelPlans();
  if (!allPlans) {
    sleep(0.5);
    return;
  }

  const pool = allPlans.filter((p) => typeof p.title === 'string' && p.title.startsWith(RUN_PREFIX));
  let targetPlanId;

  // 2. Pick a random existing plan most of the time; create only probabilistically
  if (pool.length < MIN_POOL_SIZE || Math.random() < CREATE_PROBABILITY) {
    const planData = generateTravelPlan();
    planData.title = makePrefixedTitle(planData.title);
    const created = createTravelPlan(planData);
    if (!created) {
      sleep(0.5);
      return;
    }

    const locCount = randomIntBetween(1, 2);
    for (let i = 0; i < locCount; i++) {
      addLocation(created.id, generateLocationWithDates(30 + i));
    }
    targetPlanId = created.id;
  } else {
    targetPlanId = pool[Math.floor(Math.random() * pool.length)].id;
  }

  thinkTime(0.4, 0.9);

  // 3. Read full plan details (200 or concurrent 404)
  const plan = getTravelPlan(targetPlanId);
  if (!plan) {
    return;
  }

  thinkTime(0.4, 0.9);

  // 4. Add a location when empty or occasionally when below cap
  if (plan.locations.length === 0 || (plan.locations.length < 5 && Math.random() < 0.25)) {
    addLocation(plan.id, generateLocationWithDates(35));
  }

  // 5. Update a random location with optimistic-locking retry on 409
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

  thinkTime(0.4, 0.9);

  // 6. Update travel plan with optimistic-locking retry on 409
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

  // 7. Probabilistically delete plan so DB stays bounded over 30 minutes
  const deleteProb =
    pool.length > MAX_POOL_SIZE ? 0.50 : pool.length > MIN_POOL_SIZE ? DELETE_PROBABILITY : 0;
  if (Math.random() < deleteProb) {
    deleteTravelPlan(plan.id);
  }

  thinkTime(0.6, 1.2);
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
  console.log('Endurance (Soak) Test completed');
  console.log('='.repeat(80));
}
