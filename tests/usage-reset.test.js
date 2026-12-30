import { test, describe, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { LimitPolicy } from '../src/background/limit-policy.js';
import { repository } from '../src/background/repository.js';

const TODAY = '2026-03-15';
const FB = 'facebook.com';
const site = { domain: FB, limitMinutes: 30, enabled: true };

/** In-memory stand-in for one chrome.storage area. */
function fakeArea() {
  let data = {};
  return {
    async get(keys) {
      if (keys === null) return structuredClone(data);
      const wanted = [keys].flat().filter((k) => k in data);
      return structuredClone(Object.fromEntries(wanted.map((k) => [k, data[k]])));
    },
    async set(items) {
      data = { ...data, ...structuredClone(items) };
    },
    async remove(keys) {
      for (const k of [keys].flat()) delete data[k];
    },
  };
}

const spend = (domain, minutes) =>
  repository.updateUsage(domain, (prev) => LimitPolicy.accumulate(prev, minutes * 60));

const statsFor = async (date) => (await repository.getUsageHistory(7)).history[date];

beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: new Date(2026, 2, 15, 12) });
  globalThis.chrome = { storage: { local: fakeArea(), sync: fakeArea() } };
  repository.lastUsageSyncAt = 0;
});
afterEach(() => {
  mock.timers.reset();
  delete globalThis.chrome;
});

describe('resetting usage', () => {
  test('stats show 30 + 10 minutes, the limit only sees the last 10', async () => {
    await spend(FB, 30);
    assert.equal(LimitPolicy.isOverLimit(site, (await repository.getAggregatedUsage())[FB]), true);

    await repository.resetUsage(FB);
    assert.deepEqual(await statsFor(TODAY), { [FB]: 30 * 60 });
    await spend(FB, 10);

    const record = (await repository.getAggregatedUsage())[FB];
    assert.equal(LimitPolicy.isOverLimit(site, record), false);
    assert.equal(LimitPolicy.secondsRemaining(site, record), 20 * 60);
    assert.deepEqual(await statsFor(TODAY), { [FB]: 40 * 60 });
  });

  test('every reset of the day adds up', async () => {
    for (const minutes of [30, 10, 5]) {
      await spend(FB, minutes);
      await repository.resetUsage(FB);
    }
    assert.deepEqual(await statsFor(TODAY), { [FB]: 45 * 60 });
  });

  test('resetting all sites keeps their stats too', async () => {
    await spend(FB, 30);
    await spend('x.com', 5);
    await repository.resetUsage();
    await spend(FB, 10);
    assert.equal((await repository.getAllUsage())['x.com'].secondsUsed, 0);
    assert.deepEqual(await statsFor(TODAY), { [FB]: 40 * 60, 'x.com': 5 * 60 });
  });

  test('the full total survives into the next day, and the bank does not', async () => {
    await spend(FB, 30);
    await repository.resetUsage(FB);
    await spend(FB, 10);
    mock.timers.setTime(new Date(2026, 2, 16, 12).getTime());
    await spend(FB, 3);
    assert.deepEqual(await statsFor(TODAY), { [FB]: 40 * 60 });
    assert.deepEqual(await statsFor('2026-03-16'), { [FB]: 3 * 60 });
  });

  test('resetting a site not used today leaves its past days alone', async () => {
    await spend(FB, 30);
    mock.timers.setTime(new Date(2026, 2, 16, 12).getTime());
    await repository.resetUsage(FB);
    assert.deepEqual(await statsFor(TODAY), { [FB]: 30 * 60 });
    assert.equal(await statsFor('2026-03-16'), undefined);
  });

  test("another device's time before its reset counts in stats, not in the limit", async () => {
    await chrome.storage.sync.set({
      'usageSync:other': {
        updatedAt: Date.now(),
        usage: {
          [FB]: { date: TODAY, secondsUsed: 60, resetSeconds: 1800 },
          'x.com': { date: TODAY, secondsUsed: 0, resetSeconds: 300 },
        },
      },
    });
    await spend(FB, 10);
    assert.equal((await repository.getAggregatedUsage())[FB].secondsUsed, 660);
    assert.deepEqual(await statsFor(TODAY), { [FB]: 2460, 'x.com': 300 });
  });
});
