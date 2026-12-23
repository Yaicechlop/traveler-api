/**
 * ============================================================================
 * CRUD OPERATIONS LOAD TEST
 * ============================================================================
 *
 * PURPOSE:
 * Evaluate basic CRUD operations (Create, Read, Update, Delete) for travel
 * plans under load, including optimistic locking conflict handling.
 *
 * STAGES (9m total, steady 50 VUs):
 * 1. Ramp-up (2m): 0 -> 50 VUs
 * 2. Steady state (5m): 50 VUs
 * 3. Ramp-down (2m): 50 -> 0 VUs
 * ============================================================================
 */

import { check, sleep } from 'k6';
import { DEFAULT_THRESHOLDS } from '../config/endpoints.js';
import {
  createTravelPlan,
  getTravelPlan,
  updateTravelPlan,
  deleteTravelPlan,
  verifyPlanDeleted,
  thinkTime,
} from '../utils/api-client.js';
import {
  generateTravelPlan,
  generateTravelPlanUpdate,
} from '../utils/data-generator.js';

export const options = {
  stages: [
    { duration: '2m', target: 50 },
    { duration: '5m', target: 50 },
    { duration: '2m', target: 0 },
  ],

  thresholds: {
    ...DEFAULT_THRESHOLDS,
    'optimistic_lock_conflicts': ['count>0'],
  },

  noConnectionReuse: false,
  userAgent: 'K6-CRUD-LoadTest/1.0',
};

export default function () {
  // 1. Create travel plan
  const newPlan = generateTravelPlan();
  const createdPlan = createTravelPlan(newPlan);
  if (!createdPlan) {
    console.error('Failed to create travel plan');
    return;
  }

  const planId = createdPlan.id;
  const initialVersion = createdPlan.version;
  thinkTime(1, 2);

  // 2. Read travel plan
  const retrievedPlan = getTravelPlan(planId);
  if (!retrievedPlan) {
    console.error(`Failed to retrieve plan ${planId}`);
    deleteTravelPlan(planId);
    return;
  }

  thinkTime(1, 2);

  // 3. Successful update with current version
  const updateData = generateTravelPlanUpdate(initialVersion);
  const updatedPlan = updateTravelPlan(planId, updateData);
  if (!updatedPlan || updatedPlan.conflict) {
    console.error(`Failed to update plan ${planId}`);
    deleteTravelPlan(planId);
    return;
  }

  thinkTime(0.5, 1);

  // 4. Optimistic locking conflict check (stale version expects 409)
  const conflictUpdate = generateTravelPlanUpdate(initialVersion);
  const conflictResult = updateTravelPlan(planId, conflictUpdate, { expectConflict: true });
  check(conflictResult, {
    'stale plan update returned 409 with current_version 2': (res) =>
      res !== null && res.conflict === true && res.current_version === 2,
  });

  thinkTime(0.5, 1);

  // 5. Delete travel plan
  const deleted = deleteTravelPlan(planId);
  if (!deleted) {
    console.error(`Failed to delete plan ${planId}`);
    return;
  }

  thinkTime(0.5, 1);

  // 6. Verify deletion returns 404
  verifyPlanDeleted(planId);

  sleep(1);
}

export function setup() {
  console.log('='.repeat(80));
  console.log('Starting CRUD Load Test (target: 50 VUs, duration: 9m)');
  console.log('='.repeat(80));
}

export function teardown() {
  console.log('='.repeat(80));
  console.log('CRUD Load Test completed');
  console.log('='.repeat(80));
}
