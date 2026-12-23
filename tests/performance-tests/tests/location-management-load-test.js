/**
 * ============================================================================
 * LOCATION MANAGEMENT LOAD TEST
 * ============================================================================
 *
 * PURPOSE:
 * Evaluate location CRUD operations, automatic visit_order assignment,
 * optimistic locking on location updates, and cascade deletion under load.
 *
 * STAGES (12m total, steady 30 VUs):
 * 1. Ramp-up (2m): 0 -> 30 VUs
 * 2. Steady state (8m): 30 VUs
 * 3. Ramp-down (2m): 30 -> 0 VUs
 * ============================================================================
 */

import { check, sleep } from 'k6';
import { DEFAULT_THRESHOLDS } from '../config/endpoints.js';
import {
  createTravelPlan,
  getTravelPlan,
  addLocation,
  updateLocation,
  deleteLocation,
  deleteTravelPlan,
  thinkTime,
} from '../utils/api-client.js';
import {
  generateTravelPlan,
  generateLocationWithDates,
} from '../utils/data-generator.js';

export const options = {
  stages: [
    { duration: '2m', target: 30 },
    { duration: '8m', target: 30 },
    { duration: '2m', target: 0 },
  ],

  thresholds: {
    ...DEFAULT_THRESHOLDS,
    'http_req_duration{type:write}': ['p(95)<1200'],
    'http_req_duration{type:read}': ['p(95)<600'],
    'optimistic_lock_conflicts': ['count>0'],
  },

  userAgent: 'K6-LocationManagement-LoadTest/1.0',
};

export default function () {
  // 1. Setup travel plan
  const plan = createTravelPlan(generateTravelPlan());
  if (!plan) {
    console.error('Failed to create travel plan for location test');
    return;
  }

  const planId = plan.id;
  thinkTime(0.5, 1);

  // 2. Add first location
  const location1Data = {
    name: 'Eiffel Tower',
    address: 'Champ de Mars, 5 Avenue Anatole France, 75007 Paris',
    latitude: 48.8584,
    longitude: 2.2945,
    budget: 25.00,
    notes: 'Visit in the morning for fewer crowds',
  };

  const location1 = addLocation(planId, location1Data);
  if (!location1) {
    deleteTravelPlan(planId);
    return;
  }

  check(location1, {
    'location1 has visit_order 1': (loc) => loc.visit_order === 1,
    'location1 has version 1': (loc) => loc.version === 1,
    'location1 linked to plan': (loc) => loc.travel_plan_id === planId,
  });

  thinkTime(0.5, 1.5);

  // 3. Add second location
  const location2Data = generateLocationWithDates(31);
  location2Data.name = 'Louvre Museum';
  const location2 = addLocation(planId, location2Data);
  if (!location2) {
    deleteTravelPlan(planId);
    return;
  }

  check(location2, {
    'location2 has visit_order 2': (loc) => loc.visit_order === 2,
  });

  thinkTime(0.5, 1.5);

  // 4. Add third location
  const location3 = addLocation(planId, {
    name: 'Arc de Triomphe',
    budget: 12.00,
  });
  if (!location3) {
    deleteTravelPlan(planId);
    return;
  }

  check(location3, {
    'location3 has visit_order 3': (loc) => loc.visit_order === 3,
  });

  thinkTime(1, 2);

  // 5. Verify travel plan contains all 3 ordered locations with version
  const planWithLocations = getTravelPlan(planId);
  if (!planWithLocations) {
    deleteTravelPlan(planId);
    return;
  }

  check(planWithLocations, {
    'plan has 3 locations': (p) => p.locations && p.locations.length === 3,
    'locations ordered correctly': (p) =>
      p.locations &&
      p.locations.length === 3 &&
      p.locations[0].visit_order === 1 &&
      p.locations[1].visit_order === 2 &&
      p.locations[2].visit_order === 3,
  });

  thinkTime(1, 2);

  // 6. Update first location using current version (without visit_order)
  const updateData = {
    name: 'Eiffel Tower (Night Visit)',
    budget: 30.00,
    notes: 'Amazing night illumination',
    version: location1.version,
  };

  const updatedLocation = updateLocation(location1.id, updateData);
  if (updatedLocation && !updatedLocation.conflict) {
    check(updatedLocation, {
      'location name updated': (loc) => loc.name === 'Eiffel Tower (Night Visit)',
      'location budget updated': (loc) => loc.budget === 30.00,
      'location notes updated': (loc) => loc.notes === 'Amazing night illumination',
      'location version incremented to 2': (loc) => loc.version === 2,
    });

    // 6b. Verify stale version returns 409 Conflict with current_version = 2
    const staleResult = updateLocation(
      location1.id,
      {
        name: 'Stale Eiffel Tower Update',
        version: location1.version,
      },
      { expectConflict: true }
    );
    check(staleResult, {
      'stale location update rejected with current_version 2': (res) =>
        res !== null && res.conflict === true && res.current_version === 2,
    });
  }

  thinkTime(1, 1.5);

  // 7. Delete second location
  deleteLocation(location2.id);
  thinkTime(0.5, 1);

  // 8. Verify 2 locations remain
  const planAfterDelete = getTravelPlan(planId);
  if (planAfterDelete) {
    check(planAfterDelete, {
      'plan has 2 locations after delete': (p) => p.locations && p.locations.length === 2,
    });
  }

  thinkTime(0.5, 1);

  // 9. Cleanup plan (cascades remaining locations)
  deleteTravelPlan(planId);
  sleep(1);
}

export function setup() {
  console.log('='.repeat(80));
  console.log('Starting Location Management Load Test (target: 30 VUs, duration: 12m)');
  console.log('='.repeat(80));
}

export function teardown() {
  console.log('='.repeat(80));
  console.log('Location Management Load Test completed');
  console.log('='.repeat(80));
}
