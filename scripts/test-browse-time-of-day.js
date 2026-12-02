/**
 * Unit checks for browse morning / lunch / evening buckets.
 * Run: node scripts/test-browse-time-of-day.js
 */
const assert = require('assert');
const {
  parseBrowseQuery,
  londonHourFromStartsAt,
  hourInTimeOfDayBucket,
  rowPassesTimeOfDay,
  filterRowsByTimeOfDay,
} = require('../api/_lib/browse-events-query');

function isoAtLondonHour(hour) {
  // Pick a winter date so London is UTC+0.
  const h = String(hour).padStart(2, '0');
  return `2026-01-15T${h}:30:00.000Z`;
}

assert.strictEqual(londonHourFromStartsAt(isoAtLondonHour(8)), 8);
assert.strictEqual(londonHourFromStartsAt(isoAtLondonHour(12)), 12);
assert.strictEqual(londonHourFromStartsAt(isoAtLondonHour(19)), 19);

assert.strictEqual(hourInTimeOfDayBucket(8, 'morning'), true);
assert.strictEqual(hourInTimeOfDayBucket(8, 'lunch'), false);
assert.strictEqual(hourInTimeOfDayBucket(13, 'lunch'), true);
assert.strictEqual(hourInTimeOfDayBucket(18, 'evening'), true);
assert.strictEqual(hourInTimeOfDayBucket(16, 'evening'), false);

const rows = [
  { id: '1', starts_at: isoAtLondonHour(9) },
  { id: '2', starts_at: isoAtLondonHour(13) },
  { id: '3', starts_at: isoAtLondonHour(19) },
];

assert.deepStrictEqual(
  filterRowsByTimeOfDay(rows, ['morning']).map((r) => r.id),
  ['1']
);
assert.deepStrictEqual(
  filterRowsByTimeOfDay(rows, ['lunch', 'evening']).map((r) => r.id),
  ['2', '3']
);
assert.strictEqual(rowPassesTimeOfDay(rows[0], []), true);

const parsed = parseBrowseQuery({ timeOfDay: 'morning,evening,nope' });
assert.deepStrictEqual(parsed.timeOfDay, ['morning', 'evening']);

console.log('test-browse-time-of-day: ok');
