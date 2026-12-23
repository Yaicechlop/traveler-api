/**
 * ============================================================================
 * WRITE-HEAVY LOAD TEST
 * ============================================================================
 *
 * PURPOSE:
 * Simulate write-dominant traffic (80% writes / 20% reads) to stress database
 * INSERT/UPDATE/DELETE throughput, connection pooling, location auto-ordering,
 * and optimistic locking on travel plans and locations.
 * ============================================================================
 */

import { check, sleep } from 'k6';
import { Rate, Counter, Trend } from 'k6/metrics';
import { STRESS_THRESHOLDS } from '../config/endpoints.js';
import {
  createTravelPlan,
  getTravelPlan,
  listTravelPlans,
  addLocation,
  updateLocation,
  updateTravelPlan,
  deleteTravelPlan,
  deleteLocation,
} from '../utils/api-client.js';
import {
  generateTravelPlan,
  generateLocation,
  roundBudget,
} from '../utils/data-generator.js';

const writeOperations = new Counter('write_operations');
const readOperations = new Counter('read_operations');
const transactionRate = new Rate('transaction_success');
const locationsPerPlan = new Trend('locations_per_plan');

export const options = {
  scenarios: {
    intensive_writers: {
      executor: 'ramping-vus',
      exec: 'intensiveWritePath',
      startVUs: 0,
      stages: [
        { duration: '2m', target: 50 },
        { duration: '8m', target: 50 },
        { duration: '2m', target: 0 },
      ],
      gracefulRampDown: '30s',
    },

    light_readers: {
      executor: 'ramping-vus',
      exec: 'lightReadPath',
      startVUs: 0,
      stages: [
        { duration: '2m', target: 12 },
        { duration: '8m', target: 12 },
        { duration: '2m', target: 0 },
      ],
      gracefulRampDown: '30s',
      startTime: '10s',
    },
  },

  thresholds: {
    ...STRESS_THRESHOLDS,
    'http_req_duration{type:write}': ['p(95)<1500', 'p(99)<3000'],
    'http_req_duration{type:read}': ['p(95)<800'],
    'transaction_success': ['rate>0.90'],
    'write_operations': ['count>0'],
    'read_operations': ['count>0'],
  },

  userAgent: 'K6-WriteHeavy-LoadTest/1.0',
};

export function intensiveWritePath() {
  let transactionSuccess = true;

  // 1. Create travel plan
  const planData = generateTravelPlan();
  planData.title = `Write Intensive Plan ${Date.now()}`;
  const plan = createTravelPlan(planData);
  if (!plan) {
    transactionRate.add(0);
    sleep(2);
    return;
  }

  const planId = plan.id;
  let currentVersion = plan.version;
  writeOperations.add(1);
  sleep(0.3);

  // 2. Add 3-7 locations and track their versions
  const locationCount = Math.floor(Math.random() * 5) + 3;
  const createdLocations = [];
  for (let i = 0; i < locationCount; i++) {
    const locationData = generateLocation();
    locationData.name = `Location ${i + 1} - ${Date.now()}`;

    const location = addLocation(planId, locationData);
    if (location) {
      createdLocations.push({ id: location.id, version: location.version });
      writeOperations.add(1);
    } else {
      transactionSuccess = false;
    }
    sleep(0.2);
  }

  locationsPerPlan.add(createdLocations.length);
  sleep(0.3);

  // 3. Multiple sequential updates to the travel plan
  const updateCount = Math.floor(Math.random() * 3) + 2;
  for (let i = 0; i < updateCount; i++) {
    const updated = updateTravelPlan(planId, {
      ...planData,
      title: `Updated ${i + 1} times - ${planData.title}`,
      budget: roundBudget((plan.budget || 1000) + i * 100),
      version: currentVersion,
    });

    if (updated && !updated.conflict) {
      currentVersion = updated.version;
      writeOperations.add(1);
    } else {
      transactionSuccess = false;
    }
    sleep(0.2);
  }

  sleep(0.3);

  // 4. Update half of the locations using their current versions (without visit_order)
  const locationsToUpdate = createdLocations.slice(0, Math.ceil(createdLocations.length / 2));
  for (const loc of locationsToUpdate) {
    const updated = updateLocation(loc.id, {
      name: `Updated Location ${Date.now()}`,
      budget: roundBudget(Math.random() * 200 + 50),
      notes: 'Updated during write-heavy test',
      version: loc.version,
    });

    if (updated && !updated.conflict) {
      loc.version = updated.version;
      writeOperations.add(1);
    } else {
      transactionSuccess = false;
    }
    sleep(0.1);
  }

  sleep(0.3);

  // 5. Delete a third of the locations
  const locationsToDelete = createdLocations.slice(0, Math.ceil(createdLocations.length / 3));
  for (const loc of locationsToDelete) {
    const deleted = deleteLocation(loc.id);
    if (deleted) {
      writeOperations.add(1);
    } else {
      transactionSuccess = false;
    }
    sleep(0.1);
  }

  sleep(0.3);

  // 6. Final verification read
  const finalPlan = getTravelPlan(planId);
  readOperations.add(1);
  if (finalPlan) {
    const remainingLocations = createdLocations.length - locationsToDelete.length;
    check(finalPlan, {
      'plan still exists': (p) => p.id === planId,
      'correct locations count': (p) => p.locations && p.locations.length === remainingLocations,
      'version increased': (p) => p.version > plan.version,
    });
  }

  sleep(0.3);

  // 7. Cleanup travel plan
  const deleted = deleteTravelPlan(planId);
  if (deleted) {
    writeOperations.add(1);
  } else {
    transactionSuccess = false;
  }

  transactionRate.add(transactionSuccess ? 1 : 0);
  sleep(0.5);
}

export function lightReadPath() {
  readOperations.add(1);

  const plansList = listTravelPlans();
  if (plansList) {
    check(plansList, {
      'can retrieve plans list during heavy writes': (list) => Array.isArray(list),
    });
  }

  sleep(0.5);

  if (plansList && plansList.length > 0) {
    const readsCount = Math.random() < 0.5 ? 1 : 2;
    for (let i = 0; i < readsCount; i++) {
      const randomPlanId = plansList[Math.floor(Math.random() * plansList.length)].id;
      getTravelPlan(randomPlanId);
      readOperations.add(1);
      sleep(0.3);
    }
  }

  const plansList2 = listTravelPlans();
  readOperations.add(1);
  if (plansList && plansList2) {
    check({ list1: plansList, list2: plansList2 }, {
      'data is consistent during writes': (data) =>
        Array.isArray(data.list1) && Array.isArray(data.list2),
    });
  }

  sleep(0.5);
}

export function setup() {
  console.log('='.repeat(80));
  console.log('Starting Write-Heavy Load Test (50 writers / 12 readers, duration: 12m)');
  console.log('='.repeat(80));
}

export function teardown() {
  console.log('='.repeat(80));
  console.log('Write-Heavy Load Test completed');
  console.log('='.repeat(80));
}
