/**
 * ============================================================================
 * READ-HEAVY LOAD TEST
 * ============================================================================
 *
 * PURPOSE:
 * Simulate read-dominant traffic (80% reads / 20% writes) such as users
 * browsing public travel itineraries while a smaller group creates/edits plans.
 * ============================================================================
 */

import { check, sleep } from 'k6';
import { Rate, Counter } from 'k6/metrics';
import { DEFAULT_THRESHOLDS } from '../config/endpoints.js';
import {
  createTravelPlan,
  getTravelPlan,
  listTravelPlans,
  addLocation,
  updateTravelPlan,
  deleteTravelPlan,
  thinkTime,
} from '../utils/api-client.js';
import {
  generateTravelPlan,
  generateLocation,
  roundBudget,
} from '../utils/data-generator.js';

const readOperations = new Counter('read_operations');
const writeOperations = new Counter('write_operations');
const cacheHitRate = new Rate('cache_hit_simulation');

export const options = {
  scenarios: {
    readers: {
      executor: 'ramping-vus',
      exec: 'readHeavyPath',
      startVUs: 0,
      stages: [
        { duration: '2m', target: 60 },
        { duration: '8m', target: 60 },
        { duration: '2m', target: 0 },
      ],
      gracefulRampDown: '30s',
    },

    writers: {
      executor: 'ramping-vus',
      exec: 'writeHeavyPath',
      startVUs: 0,
      stages: [
        { duration: '2m', target: 15 },
        { duration: '8m', target: 15 },
        { duration: '2m', target: 0 },
      ],
      gracefulRampDown: '30s',
      startTime: '30s',
    },
  },

  thresholds: {
    ...DEFAULT_THRESHOLDS,
    'http_req_duration{type:read}': ['p(95)<300', 'p(99)<600'],
    'http_req_duration{type:write}': ['p(95)<1000'],
    'read_operations': ['count>0'],
    'write_operations': ['count>0'],
  },

  userAgent: 'K6-ReadHeavy-LoadTest/1.0',
};

export function setup() {
  console.log('='.repeat(80));
  console.log('Starting Read-Heavy Load Test Setup: creating 20 public plans...');
  console.log('='.repeat(80));

  const createdPlans = [];
  for (let i = 0; i < 20; i++) {
    const planData = generateTravelPlan();
    planData.title = `Read Test Plan ${i + 1}`;
    planData.is_public = true;

    const plan = createTravelPlan(planData);
    if (plan) {
      const locationCount = Math.floor(Math.random() * 3) + 2;
      for (let j = 0; j < locationCount; j++) {
        addLocation(plan.id, generateLocation());
      }
      createdPlans.push(plan.id);
    }
    sleep(0.1);
  }

  return { planIds: createdPlans };
}

export function readHeavyPath(data) {
  if (!data || !data.planIds || data.planIds.length === 0) {
    sleep(2);
    return;
  }

  readOperations.add(1);
  const plansList = listTravelPlans();
  if (plansList && plansList.length > 0) {
    check(plansList, {
      'plans list not empty': (list) => list.length > 0,
      'plans list contains test data': (list) => list.length >= 10,
    });
  }

  thinkTime(1, 2);

  const randomPlanId = data.planIds[Math.floor(Math.random() * data.planIds.length)];
  const planDetails = getTravelPlan(randomPlanId);
  if (planDetails) {
    check(planDetails, {
      'plan has locations': (p) => p.locations && p.locations.length > 0,
      'plan is public': (p) => p.is_public === true,
    });
    cacheHitRate.add(Math.random() < 0.3 ? 1 : 0);
  }

  thinkTime(2, 4);

  const additionalReads = Math.floor(Math.random() * 3) + 1;
  for (let i = 0; i < additionalReads; i++) {
    const anotherPlanId = data.planIds[Math.floor(Math.random() * data.planIds.length)];
    getTravelPlan(anotherPlanId);
    readOperations.add(1);
    thinkTime(1, 3);
  }

  if (Math.random() < 0.3) {
    listTravelPlans();
    readOperations.add(1);
  }

  sleep(1);
}

export function writeHeavyPath() {
  writeOperations.add(1);

  const planData = generateTravelPlan();
  planData.title = `User Created Plan ${Date.now()}`;
  const plan = createTravelPlan(planData);
  if (!plan) {
    sleep(2);
    return;
  }

  const planId = plan.id;
  thinkTime(1, 2);

  const locationCount = Math.random() < 0.5 ? 1 : 2;
  for (let i = 0; i < locationCount; i++) {
    addLocation(planId, generateLocation());
    writeOperations.add(1);
    thinkTime(0.5, 1.5);
  }

  getTravelPlan(planId);
  readOperations.add(1);
  thinkTime(1, 2);

  if (Math.random() < 0.5) {
    updateTravelPlan(planId, {
      ...planData,
      title: `Updated: ${planData.title}`,
      budget: roundBudget((plan.budget || 1000) + 100),
      version: plan.version,
    });
    writeOperations.add(1);
    thinkTime(1, 2);
  }

  deleteTravelPlan(planId);
  writeOperations.add(1);
  sleep(1);
}

export function teardown(data) {
  if (data && data.planIds) {
    for (const planId of data.planIds) {
      deleteTravelPlan(planId);
      sleep(0.05);
    }
  }
  console.log('='.repeat(80));
  console.log('Read-Heavy Load Test completed');
  console.log('='.repeat(80));
}
