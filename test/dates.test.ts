import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { addDays, daysBetween, isPlausiblePosted, keepOriginalDate, localDate, parseEmployerDate, parseRelativePosted } from '../src/dates.ts';

const NY = 'America/New_York';

describe('employer dates', () => {
  const cases: [unknown, string | null, string][] = [
    ['2026-12-16', '2026-12-16', 'date'],
    ['2026-12-4', '2026-12-04', 'date'],
    ['12/16/2026', '2026-12-16', 'date'],
    ['December 16, 2026', '2026-12-16', 'date'],
    ['2026-12-16T00:00:00Z', '2026-12-16', 'date'],
    ['2026-12-16T03:30:00Z', '2026-12-15', 'datetime'],
    ['2026-12-16T03:30:00+0000', '2026-12-15', 'datetime'],
    [Date.UTC(2026, 11, 16, 18), '2026-12-16', 'datetime'],
    ['2026-02-30', null, 'none'],
    ['soon', null, 'none'],
    [undefined, null, 'none'],
  ];
  for (const [value, on, basis] of cases) {
    test(String(value), () => assert.deepEqual(parseEmployerDate(value, NY), { on, basis }));
  }
});

test('"posted N days ago" counts from the scan day', () => {
  assert.deepEqual(parseRelativePosted('Posted Today', '2026-12-27'), { on: '2026-12-27', basis: 'relative' });
  assert.deepEqual(parseRelativePosted('Posted Yesterday', '2027-01-01'), { on: '2026-12-31', basis: 'relative' });
  assert.deepEqual(parseRelativePosted('Posted 5 Days Ago', '2026-12-27'), { on: '2026-12-22', basis: 'relative' });
  assert.deepEqual(parseRelativePosted('Posted 30+ Days Ago', '2026-12-27'), { on: null, basis: 'none', atLeastDaysOld: 30 });
});

test('the scan day follows the app’s time zone, not the server’s', () => {
  assert.equal(localDate(new Date('2026-12-27T03:00:00Z'), NY), '2026-12-26');
  assert.equal(localDate(new Date('2026-12-27T03:00:00Z'), 'UTC'), '2026-12-27');
});

test('day math survives daylight saving changes and year ends', () => {
  assert.equal(addDays('2026-10-31', 2), '2026-11-02');
  assert.equal(daysBetween('2026-03-07', '2026-03-09'), 2);
  assert.equal(daysBetween('2026-12-30', '2027-01-02'), 3);
});

test('an update never makes an old job look new', () => {
  const known = { on: '2026-12-01', basis: 'date' } as const;
  assert.deepEqual(keepOriginalDate(known, { on: '2026-12-26', basis: 'date' }), { posted: known, refreshedOn: '2026-12-26' });
  assert.equal(keepOriginalDate(known, { on: null, basis: 'none' }).posted.on, '2026-12-01');
  assert.equal(keepOriginalDate(known, { on: '2026-11-20', basis: 'date' }).posted.on, '2026-11-20');
});

test('an exact date replaces an estimate that is one day off', () => {
  assert.deepEqual(keepOriginalDate({ on: '2026-12-21', basis: 'relative' }, { on: '2026-12-22', basis: 'date' }), { posted: { on: '2026-12-22', basis: 'date' }, refreshedOn: null });
});

test('dates in the future are not trusted', () => {
  assert.equal(isPlausiblePosted('2026-12-28', '2026-12-27'), true);
  assert.equal(isPlausiblePosted('2027-02-01', '2026-12-27'), false);
});
