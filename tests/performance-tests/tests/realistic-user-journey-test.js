/**
 * ============================================================================
 * REALISTIC USER JOURNEY LOAD TEST
 * ============================================================================
 *
 * PURPOSE:
 * Simulate realistic user behavior (~60% reads / ~40% writes) across three
 * personas:
 * - New User (30%): browses examples, creates a plan, adds locations, edits
 * - Experienced User (50%): edits existing plans and versioned locations
 * - Browser (20%): browses lists and plan details only
 * ============================================================================
 */

import { group } from 'k6';
import { Rate, Counter, Trend } from 'k6/metrics';
import { DEFAULT_THRESHOLDS } from '../config/endpoints.js';
import {
  createTravelPlan,
  getTravelPlan,
  listTravelPlans,
  addLocation,
  updateLocationWithRetry,
  updateTravelPlanWithRetry,
  deleteLocation,
  checkHealth,
  thinkTime,
} from '../utils/api-client.js';
import {
  generateTravelPlan,
  generateLocation,
  generateLocationWithDates,
  randomIntBetween,
  roundBudget,
} from '../utils/data-generator.js';

const sessionCompleted = new Rate('session_completion_rate');
const actionsPerSession = new Trend('actions_per_session');
const sessionDuration = new Trend('session_duration_seconds');
const userTypeDistribution = new Counter('user_type_distribution');

export const options = {
  scenarios: {
    realistic_users: {
      executor: 'ramping-arrival-rate',
      startRate: 5,
      timeUnit: '1s',
      preAllocatedVUs: 30,
      maxVUs: 100,
      stages: [
        { duration: '3m', target: 10 },
        { duration: '7m', target: 20 },
        { duration: '5m', target: 15 },
        { duration: '3m', target: 5 },
      ],
      exec: 'realisticUserJourney',
    },
  },

  thresholds: {
    ...DEFAULT_THRESHOLDS,
    'http_req_duration': ['p(95)<800', 'p(99)<1500'],
    'session_completion_rate': ['rate>0.90'],
    'actions_per_session': ['avg>3', 'avg<25'],
    'checks': ['rate>0.93'],
  },

  userAgent: 'K6-RealisticUser-LoadTest/1.0',
};

export function realisticUserJourney() {
  const sessionStart = Date.now();
  let actionsCount = 0;

  const rand = Math.random();
  if (rand < 0.30) {
    userTypeDistribution.add(1, { type: 'new_user' });
    actionsCount = newUserJourney();
  } else if (rand < 0.80) {
    userTypeDistribution.add(1, { type: 'experienced_user' });
    actionsCount = experiencedUserJourney();
  } else {
    userTypeDistribution.add(1, { type: 'browser' });
    actionsCount = browserJourney();
  }

  const duration = (Date.now() - sessionStart) / 1000;
  sessionDuration.add(duration);
  actionsPerSession.add(actionsCount);
  sessionCompleted.add(actionsCount > 0 ? 1 : 0);
}

export default realisticUserJourney;

function newUserJourney() {
  let actions = 0;

  group('New User Journey', () => {
    checkHealth();
    actions++;
    thinkTime(1, 2);

    group('Browse examples', () => {
      const publicPlans = listTravelPlans();
      actions++;

      if (publicPlans && publicPlans.length > 0) {
        const examplesToView = Math.min(randomIntBetween(2, 3), publicPlans.length);
        for (let i = 0; i < examplesToView; i++) {
          getTravelPlan(publicPlans[i].id);
          actions++;
          thinkTime(2, 4);
        }
      }
    });

    group('Create first plan', () => {
      thinkTime(1, 3);

      const planData = generateTravelPlan();
      planData.title = 'My First Travel Plan';
      planData.description = 'Exciting new journey!';

      const plan = createTravelPlan(planData);
      actions++;
      if (!plan) {
        return;
      }

      const planId = plan.id;
      let currentVersion = plan.version;
      thinkTime(1, 2);

      group('Add locations gradually', () => {
        const locationsToAdd = randomIntBetween(2, 4);
        for (let i = 0; i < locationsToAdd; i++) {
          thinkTime(1, 3);
          const location = addLocation(planId, generateLocationWithDates(30 + i));
          actions++;
          if (location) {
            thinkTime(1, 2);
            getTravelPlan(planId);
            actions++;
          }
        }
      });

      group('Fix mistakes', () => {
        thinkTime(2, 4);
        const updated = updateTravelPlanWithRetry(
          planId,
          (ver) => ({
            ...planData,
            budget: roundBudget((plan.budget || 1000) + 500),
            description: 'Updated description with more details',
            version: ver,
          }),
          currentVersion
        );
        actions++;
        if (updated && !updated.conflict && !updated.notFound) {
          currentVersion = updated.version;
        }
      });

      thinkTime(1, 2);
      getTravelPlan(planId);
      actions++;
    });
  });

  return actions;
}

function experiencedUserJourney() {
  let actions = 0;

  group('Experienced User Journey', () => {
    group('View and edit plans', () => {
      const myPlans = listTravelPlans();
      actions++;
      thinkTime(1, 2);

      if (!myPlans || myPlans.length === 0) {
        createTravelPlan(generateTravelPlan());
        actions++;
        thinkTime(1, 2);
        return;
      }

      const planToEdit = myPlans[Math.floor(Math.random() * myPlans.length)];
      const fullPlan = getTravelPlan(planToEdit.id);
      actions++;
      if (!fullPlan) {
        return;
      }

      thinkTime(1, 3);

      group('Add new locations', () => {
        const newLocations = randomIntBetween(1, 2);
        for (let i = 0; i < newLocations; i++) {
          thinkTime(1, 2);
          addLocation(fullPlan.id, generateLocation());
          actions++;
        }
      });

      thinkTime(1, 2);

      if (fullPlan.locations && fullPlan.locations.length > 0) {
        group('Update existing locations', () => {
          const locationsToUpdate = Math.min(2, fullPlan.locations.length);
          for (let i = 0; i < locationsToUpdate; i++) {
            const location = fullPlan.locations[i];
            thinkTime(1, 2);

            const res = updateLocationWithRetry(
              fullPlan.id,
              location.id,
              (ver) => ({
                name: `${location.name.slice(0, 180)} (Updated)`,
                budget: roundBudget((location.budget || 50) + 50),
                notes: 'Updated by experienced user',
                version: ver,
              }),
              location.version
            );
            actions++;
            if (!res || res.notFound) {
              break;
            }
          }
        });
      }

      thinkTime(1, 2);

      if (fullPlan.locations && fullPlan.locations.length > 3 && Math.random() < 0.3) {
        group('Remove unnecessary location', () => {
          const locationToDelete = fullPlan.locations[fullPlan.locations.length - 1];
          thinkTime(1, 2);
          deleteLocation(locationToDelete.id);
          actions++;
        });
      }

      group('Update plan details', () => {
        thinkTime(1, 2);
        updateTravelPlanWithRetry(
          fullPlan.id,
          (ver) => ({
            title: fullPlan.title,
            description: fullPlan.description || 'Updated',
            budget: roundBudget((fullPlan.budget || 1800) + 200),
            version: ver,
          }),
          fullPlan.version
        );
        actions++;
      });

      thinkTime(1, 2);
      getTravelPlan(fullPlan.id);
      actions++;
    });
  });

  return actions;
}

function browserJourney() {
  let actions = 0;

  group('Browser Journey', () => {
    const plans = listTravelPlans();
    actions++;
    if (!plans || plans.length === 0) {
      return;
    }

    thinkTime(2, 4);

    const plansToView = Math.min(randomIntBetween(3, 5), plans.length);
    for (let i = 0; i < plansToView; i++) {
      const randomIndex = Math.floor(Math.random() * plans.length);
      const planDetails = getTravelPlan(plans[randomIndex].id);
      actions++;

      if (planDetails && planDetails.locations) {
        thinkTime(2, 5);
        if (Math.random() < 0.3) {
          listTravelPlans();
          actions++;
          thinkTime(1, 2);
        }
      } else {
        thinkTime(1, 2);
      }
    }

    if (Math.random() < 0.4) {
      thinkTime(1, 2);
      const favoriteIndex = Math.floor(Math.random() * plans.length);
      getTravelPlan(plans[favoriteIndex].id);
      actions++;
      thinkTime(2, 4);
    }
  });

  return actions;
}

export function setup() {
  console.log('='.repeat(80));
  console.log('Starting Realistic User Journey Load Test (duration: 18m)');
  console.log('='.repeat(80));
}

export function teardown() {
  console.log('='.repeat(80));
  console.log('Realistic User Journey Test completed');
  console.log('='.repeat(80));
}
