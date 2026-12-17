import { test, describe, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { badgeFor } from '../src/background/badge-presenter.js';
import { BADGE_COLOR, BADGE_WARN_COLOR } from '../src/background/config.js';

const NOW = new Date(2026, 2, 15, 14, 0, 0);
const TODAY = '2026-03-15';

beforeEach(() => mock.timers.enable({ apis: ['Date'], now: NOW }));
afterEach(() => mock.timers.reset());

const site = (overrides = {}) => ({ domain: 'x.com', limitMinutes: 30, enabled: true, ...overrides });
const usage = (secondsUsed, date = TODAY) => ({ date, secondsUsed });
const WARN = 5 * 60;

describe('badgeFor', () => {
  test('no badge for unmanaged, disabled or unlimited sites', () => {
    assert.equal(badgeFor(undefined, usage(10), WARN), null);
    assert.equal(badgeFor(site({ enabled: false }), usage(10), WARN), null);
    assert.equal(badgeFor(site({ limitMinutes: 0 }), usage(10), WARN), null);
  });

  test('full limit when nothing used today', () => {
    assert.deepEqual(badgeFor(site(), undefined, WARN), { text: '30m', color: BADGE_COLOR });
    assert.deepEqual(badgeFor(site(), usage(900, '2026-03-14'), WARN), { text: '30m', color: BADGE_COLOR });
  });

  test('rounds minutes up so "1m" lasts until the limit', () => {
    assert.equal(badgeFor(site(), usage(61), WARN).text, '29m'); // 28m59s left
    assert.equal(badgeFor(site(), usage(30 * 60 - 1), WARN).text, '1m');
    assert.equal(badgeFor(site(), usage(30 * 60), WARN).text, '0m');
  });

  test('shows whole hours for long limits', () => {
    assert.equal(badgeFor(site({ limitMinutes: 60 }), null, WARN).text, '1h');
    assert.equal(badgeFor(site({ limitMinutes: 150 }), null, WARN).text, '2h');
    assert.equal(badgeFor(site({ limitMinutes: 150 }), usage(91 * 60), WARN).text, '59m');
  });

  test('turns red inside the warn window and at the limit', () => {
    assert.equal(badgeFor(site(), usage(25 * 60 - 1), WARN).color, BADGE_COLOR); // 5m01s left
    assert.equal(badgeFor(site(), usage(25 * 60), WARN).color, BADGE_WARN_COLOR); // 5m left
    assert.equal(badgeFor(site(), usage(30 * 60), WARN).color, BADGE_WARN_COLOR);
    assert.equal(badgeFor(site(), usage(30 * 60), 0).color, BADGE_WARN_COLOR); // limit hit, warnings off
    assert.equal(badgeFor(site(), usage(29 * 60), 0).color, BADGE_COLOR); // warnings off
  });
});
