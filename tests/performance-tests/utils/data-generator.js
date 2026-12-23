/**
 * Test Data Generator
 * Generates valid and invalid test payloads for Travel Planner API k6 tests.
 */

const CITIES = [
  'Paris', 'London', 'Tokyo', 'New York', 'Rome',
  'Barcelona', 'Amsterdam', 'Berlin', 'Prague', 'Vienna',
];

const LOCATIONS = [
  'Eiffel Tower', 'Big Ben', 'Colosseum', 'Sagrada Familia',
  'Brandenburg Gate', 'Anne Frank House', 'Tokyo Tower',
  'Statue of Liberty', 'Golden Gate Bridge', 'Sydney Opera House',
];

const CURRENCIES = ['USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'CHF'];

const ADJECTIVES = [
  'Amazing', 'Beautiful', 'Exciting', 'Wonderful', 'Fantastic',
  'Memorable', 'Epic', 'Incredible', 'Unforgettable', 'Perfect',
];

/**
 * Returns a random integer between min and max (inclusive).
 * @param {number} min - Minimum integer
 * @param {number} max - Maximum integer
 * @returns {number} Random integer
 */
export function randomIntBetween(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

/**
 * Returns a random element from an array.
 * @param {Array} items - Non-empty array
 * @returns {*} Random element
 */
export function randomItem(items) {
  return items[Math.floor(Math.random() * items.length)];
}

/**
 * Rounds a number to 2 decimal places for API budget fields.
 * @param {number} value - Numeric amount
 * @returns {number} Value rounded to 2 decimal places
 */
export function roundBudget(value) {
  return parseFloat(Number(value).toFixed(2));
}

/**
 * Generates a future date string in YYYY-MM-DD format.
 * @param {number} daysFromNow - Offset in days from today
 * @returns {string} Date formatted as YYYY-MM-DD
 */
export function generateFutureDate(daysFromNow = 30) {
  const date = new Date();
  date.setDate(date.getDate() + daysFromNow);
  return date.toISOString().split('T')[0];
}

/**
 * Generates a valid travel plan creation payload.
 * @returns {object} Travel plan payload
 */
export function generateTravelPlan() {
  const adjective = randomItem(ADJECTIVES);
  const city = randomItem(CITIES);
  const startDays = randomIntBetween(10, 60);
  const duration = randomIntBetween(3, 21);

  return {
    title: `${adjective} ${city} Trip`,
    description: `A ${duration}-day adventure in ${city}`,
    start_date: generateFutureDate(startDays),
    end_date: generateFutureDate(startDays + duration),
    budget: roundBudget(Math.random() * 5000 + 500),
    currency: randomItem(CURRENCIES),
    is_public: Math.random() > 0.5,
  };
}

/**
 * Generates a valid location creation payload.
 * @returns {object} Location payload
 */
export function generateLocation() {
  const location = randomItem(LOCATIONS);
  const city = randomItem(CITIES);

  const latitude = parseFloat((Math.random() * 180 - 90).toFixed(6));
  const longitude = parseFloat((Math.random() * 360 - 180).toFixed(6));

  return {
    name: `${location}, ${city}`,
    address: `${randomIntBetween(1, 999)} Main Street, ${city}`,
    latitude,
    longitude,
    budget: roundBudget(Math.random() * 500 + 10),
    notes: `Must-see attraction in ${city}`,
  };
}

/**
 * Generates a valid location payload with arrival and departure ISO timestamps.
 * @param {number} daysFromNow - Trip day offset
 * @returns {object} Location payload with dates
 */
export function generateLocationWithDates(daysFromNow = 30) {
  const location = generateLocation();
  const baseDate = new Date();
  baseDate.setDate(baseDate.getDate() + daysFromNow);

  const arrivalHour = randomIntBetween(8, 14);
  const stayDuration = randomIntBetween(2, 8);

  const arrival = new Date(baseDate);
  arrival.setHours(arrivalHour, 0, 0, 0);

  const departure = new Date(arrival);
  departure.setHours(arrivalHour + stayDuration, 0, 0, 0);

  return {
    ...location,
    arrival_date: arrival.toISOString(),
    departure_date: departure.toISOString(),
  };
}

/**
 * Generates a travel plan update payload including optimistic-locking version.
 * @param {number} currentVersion - Current travel plan version
 * @returns {object} Travel plan update payload
 */
export function generateTravelPlanUpdate(currentVersion, overrides = {}) {
  const plan = generateTravelPlan();
  return {
    ...plan,
    title: `Updated: ${plan.title}`,
    ...overrides,
    version: currentVersion,
  };
}

/**
 * Generates a location update payload including optimistic-locking version.
 * Does not include visit_order, matching UpdateLocationRequest.
 * @param {number} currentVersion - Current location version
 * @param {object} [overrides] - Optional field overrides
 * @returns {object} Location update payload
 */
export function generateLocationUpdate(currentVersion, overrides = {}) {
  const loc = generateLocation();
  const payload = {
    name: `Updated: ${loc.name}`,
    address: loc.address,
    budget: loc.budget,
    notes: `Updated note for ${loc.name}`,
    ...overrides,
    version: currentVersion,
  };
  delete payload.visit_order;
  return payload;
}

/**
 * Generates invalid payloads for validation testing.
 * @param {string} invalidationType - Type of validation error to trigger
 * @returns {object} Invalid payload
 */
export function generateInvalidData(invalidationType) {
  const base = generateTravelPlan();

  switch (invalidationType) {
    case 'missing_title':
      delete base.title;
      return base;

    case 'empty_title':
      return { ...base, title: '   ' };

    case 'long_title':
      return { ...base, title: 'A'.repeat(250) };

    case 'invalid_dates':
      return {
        ...base,
        start_date: generateFutureDate(50),
        end_date: generateFutureDate(30),
      };

    case 'negative_budget':
      return { ...base, budget: -100.50 };

    case 'invalid_currency':
      return { ...base, currency: 'INVALID' };

    case 'invalid_coordinates': {
      const loc = generateLocation();
      return { ...loc, latitude: 95.0 };
    }

    default:
      return base;
  }
}

/**
 * Generates a unique request identifier.
 * @returns {string} Unique ID
 */
export function generateRequestId() {
  return `req_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
}

/**
 * Generates multiple location payloads for a plan.
 * @param {number} count - Number of locations to generate
 * @returns {Array<object>} Array of location payloads
 */
export function generateMultipleLocations(count = 3) {
  const locations = [];
  for (let i = 0; i < count; i++) {
    locations.push(generateLocationWithDates(30 + i));
  }
  return locations;
}
