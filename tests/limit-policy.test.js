import { test, describe, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { LimitPolicy, todayKey } from '../src/background/limit-policy.js';

// Freeze the clock at a fixed local time so "today" is deterministic.
// 2026-03-15 14:00 local time.
const NOW = new Date(2026, 2, 15, 14, 0, 0);
const TODAY = '2026-03-15';
const YESTERDAY = '2026-03-14';

beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: NOW });
});

afterEach(() => {
  mock.timers.reset();
});

/** @returns {import('../src/background/repository.js').SiteLimit} */
const site = (overrides = {}) => ({ domain: 'x.com', limitMinutes: 10, enabled: true, ...overrides });
const usage = (secondsUsed, date = TODAY) => ({ date, secondsUsed });

describe('todayKey', () => {
  test('formats the local date as YYYY-MM-DD with zero padding', () => {
    assert.equal(todayKey(new Date(2026, 0, 5, 23, 59)), '2026-01-05');
    assert.equal(todayKey(new Date(2026, 11, 31, 0, 0)), '2026-12-31');
  });

  test('defaults to the current local day', () => {
    assert.equal(todayKey(), TODAY);
  });
});

describe('LimitPolicy.isOverLimit', () => {
  test('false below the limit, true at and above it', () => {
    assert.equal(LimitPolicy.isOverLimit(site(), usage(599)), false);
    assert.equal(LimitPolicy.isOverLimit(site(), usage(600)), true);
    assert.equal(LimitPolicy.isOverLimit(site(), usage(9999)), true);
  });

  test('false with no usage record', () => {
    assert.equal(LimitPolicy.isOverLimit(site(), null), false);
  });

  test('ignores records from a previous day (implicit daily reset)', () => {
    assert.equal(LimitPolicy.isOverLimit(site(), usage(9999, YESTERDAY)), false);
  });

  test('never blocks disabled or zero-limit sites', () => {
    assert.equal(LimitPolicy.isOverLimit(site({ enabled: false }), usage(9999)), false);
    assert.equal(LimitPolicy.isOverLimit(site({ limitMinutes: 0 }), usage(9999)), false);
    assert.equal(LimitPolicy.isOverLimit(site({ limitMinutes: -5 }), usage(9999)), false);
  });
});

describe('LimitPolicy.secondsRemaining', () => {
  test('full limit with no usage or stale usage', () => {
    assert.equal(LimitPolicy.secondsRemaining(site(), null), 600);
    assert.equal(LimitPolicy.secondsRemaining(site(), usage(300, YESTERDAY)), 600);
  });

  test('subtracts today usage and clamps at zero', () => {
    assert.equal(LimitPolicy.secondsRemaining(site(), usage(150)), 450);
    assert.equal(LimitPolicy.secondsRemaining(site(), usage(600)), 0);
    assert.equal(LimitPolicy.secondsRemaining(site(), usage(5000)), 0);
  });

  test('Infinity for disabled or unlimited sites', () => {
    assert.equal(LimitPolicy.secondsRemaining(site({ enabled: false }), usage(10)), Infinity);
    assert.equal(LimitPolicy.secondsRemaining(site({ limitMinutes: 0 }), usage(10)), Infinity);
  });
});

describe('LimitPolicy.isInWarnWindow', () => {
  const WARN = 120; // warn 2 minutes before

  test('true once remaining time enters the window', () => {
    assert.equal(LimitPolicy.isInWarnWindow(site(), usage(479), WARN), false); // 121s left
    assert.equal(LimitPolicy.isInWarnWindow(site(), usage(480), WARN), true); // 120s left
    assert.equal(LimitPolicy.isInWarnWindow(site(), usage(599), WARN), true); // 1s left
  });

  test('false once over the limit (blocking takes over)', () => {
    assert.equal(LimitPolicy.isInWarnWindow(site(), usage(600), WARN), false);
  });

  test('false with no usage, zero usage, or stale usage', () => {
    assert.equal(LimitPolicy.isInWarnWindow(site(), null, WARN), false);
    assert.equal(LimitPolicy.isInWarnWindow(site(), usage(0), WARN), false);
    assert.equal(LimitPolicy.isInWarnWindow(site(), usage(550, YESTERDAY), WARN), false);
  });

  test('warn threshold larger than the limit is clamped and needs some usage', () => {
    const shortSite = site({ limitMinutes: 1 }); // 60s limit, warn at 120s
    assert.equal(LimitPolicy.isInWarnWindow(shortSite, usage(0), WARN), false);
    assert.equal(LimitPolicy.isInWarnWindow(shortSite, usage(1), WARN), true);
  });

  test('disabled warning, disabled site, or unlimited site never warns', () => {
    assert.equal(LimitPolicy.isInWarnWindow(site(), usage(550), 0), false);
    assert.equal(LimitPolicy.isInWarnWindow(site({ enabled: false }), usage(550), WARN), false);
    assert.equal(LimitPolicy.isInWarnWindow(site({ limitMinutes: 0 }), usage(550), WARN), false);
  });
});

describe('LimitPolicy.accumulate', () => {
  test('starts a fresh record for today when there is none', () => {
    assert.deepEqual(LimitPolicy.accumulate(null, 30), usage(30));
  });

  test('adds to an existing record from today', () => {
    assert.deepEqual(LimitPolicy.accumulate(usage(100), 30), usage(130));
  });

  test('resets a record from a previous day instead of adding to it', () => {
    assert.deepEqual(LimitPolicy.accumulate(usage(5000, YESTERDAY), 30), usage(30));
  });

  test('rolls over at local midnight', () => {
    const before = LimitPolicy.accumulate(null, 10);
    assert.equal(before.date, TODAY);
    mock.timers.setTime(new Date(2026, 2, 16, 0, 0, 1).getTime());
    assert.deepEqual(LimitPolicy.accumulate(before, 10), { date: '2026-03-16', secondsUsed: 10 });
  });

  test('does not mutate the previous record', () => {
    const prev = usage(100);
    LimitPolicy.accumulate(prev, 30);
    assert.deepEqual(prev, usage(100));
  });
});

describe('LimitPolicy.isPaused', () => {
  test('true only while the pause has not ended', () => {
    const now = NOW.getTime();
    assert.equal(LimitPolicy.isPaused(null), false);
    assert.equal(LimitPolicy.isPaused({ date: TODAY, until: now + 1000 }), true);
    assert.equal(LimitPolicy.isPaused({ date: TODAY, until: now }), false);
    assert.equal(LimitPolicy.isPaused({ date: TODAY, until: now - 1 }), false);
  });
});

describe('LimitPolicy.canPause', () => {
  test('only when over the limit', () => {
    assert.equal(LimitPolicy.canPause(site(), usage(599), null), false);
    assert.equal(LimitPolicy.canPause(site(), usage(600), null), true);
    assert.equal(LimitPolicy.canPause(undefined, usage(600), null), false);
    assert.equal(LimitPolicy.canPause(site({ enabled: false }), usage(600), null), false);
  });

  test('once per site per day', () => {
    assert.equal(LimitPolicy.canPause(site(), usage(600), { date: TODAY, until: 0 }), false);
    assert.equal(LimitPolicy.canPause(site(), usage(600), { date: YESTERDAY, until: 0 }), true);
  });
});
