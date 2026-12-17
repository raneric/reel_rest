import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays,
  lastDays,
  recordDay,
  pruneHistory,
  fitToBytes,
  mergeHistories,
  summarize,
} from '../src/background/usage-history.js';

describe('addDays / lastDays', () => {
  test('crosses month, year and leap-day boundaries', () => {
    assert.equal(addDays('2026-03-01', -1), '2026-02-28');
    assert.equal(addDays('2028-03-01', -1), '2028-02-29');
    assert.equal(addDays('2026-12-31', 1), '2027-01-01');
    assert.equal(addDays('2026-03-29', 0), '2026-03-29'); // DST weekend (EU)
  });

  test('lastDays lists the window oldest first, ending today', () => {
    assert.deepEqual(lastDays('2026-01-02', 3), ['2025-12-31', '2026-01-01', '2026-01-02']);
  });
});

describe('recordDay', () => {
  test('overwrites the day total and does not mutate the input', () => {
    const before = { '2026-03-15': { 'x.com': 60 } };
    const after = recordDay(before, '2026-03-15', 'x.com', 90);
    assert.deepEqual(after, { '2026-03-15': { 'x.com': 90 } });
    assert.deepEqual(before, { '2026-03-15': { 'x.com': 60 } });
  });

  test('zero removes the entry and empty days', () => {
    const h = { '2026-03-15': { 'x.com': 60 } };
    assert.deepEqual(recordDay(h, '2026-03-15', 'x.com', 0), {});
  });
});

describe('pruneHistory', () => {
  test('keeps only the window ending today and drops bad keys', () => {
    const h = {
      '2026-03-12': { a: 1 }, // outside a 3-day window
      '2026-03-13': { a: 2 },
      '2026-03-15': { a: 3 },
      '2026-03-16': { a: 4 }, // future
      junk: { a: 5 },
    };
    assert.deepEqual(pruneHistory(h, '2026-03-15', 3), {
      '2026-03-13': { a: 2 },
      '2026-03-15': { a: 3 },
    });
  });
});

describe('fitToBytes', () => {
  test('drops the oldest days until the JSON fits', () => {
    const h = {};
    for (let i = 1; i <= 30; i++) {
      h[`2026-03-${String(i).padStart(2, '0')}`] = { 'instagram.com': 1234, 'youtube.com': 5678 };
    }
    const fitted = fitToBytes(h, 1000);
    assert.ok(JSON.stringify(fitted).length <= 1000);
    const dates = Object.keys(fitted).sort();
    assert.equal(dates.at(-1), '2026-03-30'); // newest kept
    assert.ok(dates.length > 0 && dates.length < 30);
  });

  test('leaves a small history untouched', () => {
    const h = { '2026-03-15': { a: 1 } };
    assert.deepEqual(fitToBytes(h, 1000), h);
  });
});

describe('mergeHistories', () => {
  test('sums the same site and day across devices, ignoring bad values', () => {
    const merged = mergeHistories([
      { '2026-03-14': { 'x.com': 60, 'y.com': 10 } },
      { '2026-03-14': { 'x.com': 30, 'z.com': 'bad' }, '2026-03-13': { 'x.com': 5 } },
      undefined,
    ]);
    assert.deepEqual(merged, {
      '2026-03-14': { 'x.com': 90, 'y.com': 10 },
      '2026-03-13': { 'x.com': 5 },
    });
  });
});

describe('summarize', () => {
  const history = {
    '2026-03-09': { 'x.com': 9999 }, // outside the 7-day window
    '2026-03-10': { 'x.com': 600, 'y.com': 1200 },
    '2026-03-15': { 'x.com': 300 },
  };

  test('one daily entry per day, zeros included, oldest first', () => {
    const s = summarize(history, '2026-03-15', 7);
    assert.equal(s.daily.length, 7);
    assert.deepEqual(s.daily[0], { date: '2026-03-09', seconds: 9999 });
    assert.deepEqual(s.daily[1], { date: '2026-03-10', seconds: 1800 });
    assert.deepEqual(s.daily[3], { date: '2026-03-12', seconds: 0 });
    assert.deepEqual(s.daily[6], { date: '2026-03-15', seconds: 300 });
  });

  test('per-site totals, most used first, averaged over the window', () => {
    const s = summarize(history, '2026-03-15', 6); // 10th..15th
    assert.deepEqual(s.sites, [
      { domain: 'y.com', seconds: 1200, averageSeconds: 200 },
      { domain: 'x.com', seconds: 900, averageSeconds: 150 },
    ]);
    assert.equal(s.totalSeconds, 2100);
    assert.equal(s.averageSeconds, 350);
  });

  test('empty history gives zeros', () => {
    const s = summarize({}, '2026-03-15', 30);
    assert.equal(s.daily.length, 30);
    assert.equal(s.totalSeconds, 0);
    assert.deepEqual(s.sites, []);
  });
});
