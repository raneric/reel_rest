/**
 * Service-worker entry point. Wires the collaborators together —
 * it contains no policy or logic of its own (composition root).
 */

import { repository } from './repository.js';
import { UsageTracker } from './usage-tracker.js';
import { SiteBlocker } from './site-blocker.js';
import { WarnNotifier } from './warn-notifier.js';
import { LimitPolicy } from './limit-policy.js';
import { DomainMatcher } from './domain-matcher.js';
import { maybeRefresh } from './card-feed.js';
import { SettingsSync } from './settings-sync.js';
import { BadgePresenter } from './badge-presenter.js';
import { todayKey } from './limit-policy.js';
import {
  FLUSH_INTERVAL_MINUTES,
  PAUSE_ALARM_PREFIX,
  PAUSE_MINUTES,
} from './config.js';

const blocker = new SiteBlocker();
const warnNotifier = new WarnNotifier(repository);
const badge = new BadgePresenter(repository);

/** Refreshes the learning-card feed cache if it is stale (best effort). */
async function refreshCards() {
  try {
    await maybeRefresh(await repository.getSettings());
  } catch {
    // Card freshness is cosmetic; never let it disturb tracking/blocking.
  }
}

/**
 * Keeps DNR rules in lockstep with over-limit domains, then fires any
 * due limit warnings (fire-and-forget: a notifier failure must never
 * delay or break blocking).
 * @param {{overLimit: string[], warnings: {domain: string, secondsRemaining: number}[]}} evaluation
 */
async function syncBlocking(evaluation) {
  const overLimit = await withoutPaused(evaluation.overLimit);
  await blocker.sync(overLimit);
  await redirectOpenTabs(overLimit);
  void warnNotifier.sync(evaluation.warnings).catch(() => {
    // Warnings are cosmetic; the flag rollback inside handles retries.
  });
}

/**
 * Drops domains with a running "5 more minutes" pause: their block is
 * lifted until the pause ends (its usage still accrues meanwhile).
 * @param {string[]} domains
 * @returns {Promise<string[]>}
 */
async function withoutPaused(domains) {
  if (domains.length === 0) return domains;
  const pauses = await repository.getPauses();
  const now = Date.now();
  return domains.filter((d) => !LimitPolicy.isPaused(pauses[d], now));
}

/**
 * DNR rules only apply to *new* main-frame navigations, so tabs already
 * sitting on an over-limit site would stay usable. Actively redirect them.
 * @param {Iterable<string>} overLimitDomains
 */
async function redirectOpenTabs(overLimitDomains) {
  const targets = new Set(overLimitDomains);
  if (targets.size === 0) return;
  const tabs = await chrome.tabs.query({});
  await Promise.all(
    tabs
      .filter((tab) => {
        if (!tab.url) return false;
        const domain = DomainMatcher.extractBaseDomain(tab.url);
        return domain !== null && targets.has(domain);
      })
      .map((tab) =>
        chrome.tabs.update(tab.id, {
          url: SiteBlocker.blockedUrlFor(
            /** @type {string} */ (DomainMatcher.extractBaseDomain(tab.url)),
          ),
        }),
      ),
  );
}

// Usage warnings deliberately ride only the alarm tick (not enforce()):
// warnings at browser startup or on settings changes would be noise, and
// the 30s tick bounds the delay to well under a minute.
const tracker = new UsageTracker(
  repository,
  (evaluation) => syncBlocking(evaluation),
  (activeDomain) => badge.update(activeDomain),
);
tracker.start();

/**
 * Applies settings adopted from another device: re-enforces blocking and
 * refreshes the card cache (topics may have changed). Mirrors what the
 * SAVE_SETTINGS message does, without re-publishing to sync.
 */
const settingsSync = new SettingsSync(repository, async () => {
  await enforce();
  await tracker.handleFocusEvent(); // re-detect under the new limits
  void refreshCards();
});

/**
 * Recomputes blocking for every managed site from persisted state.
 * Used at startup, after popup changes, and on any settings/usage write.
 * Deliberately does NOT fire limit warnings: those belong to the usage
 * tick only (a warning at browser launch or on a limit change would be
 * noise).
 */
async function enforce() {
  const [settings, usage] = await Promise.all([
    repository.getSettings(),
    repository.getAggregatedUsage(),
  ]);
  const overLimit = await withoutPaused(
    Object.entries(settings.sites)
      .filter(([domain, site]) => LimitPolicy.isOverLimit(site, usage[domain]))
      .map(([domain]) => domain),
  );
  await blocker.sync(overLimit);
  return overLimit;
  // Limits or usage may have changed: refresh the focused site's badge.
  void badge.update(await tracker.detectActiveDomain());
}

/**
 * Block-page state for one site: today's usage (all devices) and
 * whether today's pause is still available.
 * @param {string} domain
 */
async function pauseStatus(domain) {
  const [settings, usage, pauses] = await Promise.all([
    repository.getSettings(),
    repository.getAggregatedUsage(),
    repository.getPauses(),
  ]);
  const record = usage[domain] ?? null;
  return {
    secondsUsedToday: record?.date === todayKey() ? record.secondsUsed : 0,
    canPause: LimitPolicy.canPause(settings.sites[domain], record, pauses[domain]),
    pausedToday: pauses[domain]?.date === todayKey(),
  };
}

/**
 * Grants today's single pause for a site: lifts its block for
 * PAUSE_MINUTES, then a one-shot alarm re-blocks it (the 30s usage tick
 * re-blocks too, should the alarm be lost). The friction (wait + typed
 * phrase) lives on the block page; the worker enforces the rules.
 * @param {string} domain
 */
async function startPause(domain) {
  const status = await pauseStatus(domain);
  if (!status.canPause) return { ok: false, error: 'Pause not available' };
  const until = Date.now() + PAUSE_MINUTES * 60 * 1000;
  await repository.setPause(domain, { date: todayKey(), until });
  await chrome.alarms.create(PAUSE_ALARM_PREFIX + domain, { when: until });
  await enforce();
  return { ok: true, until };
}

/** Creates the flush alarm if it does not exist yet. */
async function ensureAlarm() {
  const existing = await chrome.alarms.get('usage-flush');
  if (!existing) {
    chrome.alarms.create('usage-flush', {
      periodInMinutes: FLUSH_INTERVAL_MINUTES,
    });
  }
}

// --- Event wiring -----------------------------------------------------------

chrome.runtime.onInstalled.addListener(async () => {
  await ensureAlarm();
  await settingsSync.reconcile();
  await enforce();
});

chrome.runtime.onStartup.addListener(async () => {
  await blocker.hydrate();
  await ensureAlarm();
  await settingsSync.reconcile();
  await enforce();
});

// Every time the service worker wakes up it must restore blocking state.
chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === 'usage-flush') {
    await tracker.tick();
    await repository.pushHistoryToSync();
    await refreshCards();
  } else if (alarm.name.startsWith(PAUSE_ALARM_PREFIX)) {
    // Pause over: re-block, and send tabs still on the site to the block page.
    await syncBlocking({ overLimit: await enforce(), warnings: [] });
  }
});

// One-shot flush on startup of a new worker (covers cold starts). The
// sync reconcile runs first so adopted settings shape the first enforce.
settingsSync.start();
void (async () => {
  await settingsSync.reconcile();
  await blocker.hydrate();
  await enforce();
})();

// Messages from the popup UI.
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    switch (message?.type) {
      case 'GET_STATE': {
        const [settings, usage] = await Promise.all([
          repository.getSettings(),
          repository.getAggregatedUsage(),
        ]);
        sendResponse({ settings, usage });
        break;
      }
      case 'SAVE_SETTINGS':
        await repository.saveSettings(message.settings);
        await enforce();
        void refreshCards(); // topics may have changed
        sendResponse({ ok: true });
        break;
      case 'GET_STATS': {
        const days = Math.min(90, Math.max(1, Number(message.days) || 7));
        sendResponse(await repository.getUsageHistory(days));
        break;
      }
      case 'GET_PAUSE_STATUS':
        sendResponse(await pauseStatus(String(message.domain ?? '')));
        break;
      case 'START_PAUSE':
        sendResponse(await startPause(String(message.domain ?? '')));
        break;
      case 'RESET_USAGE':
        await repository.resetUsage(message.domain);
        await enforce();
        sendResponse({ ok: true });
        break;
      default:
        sendResponse({ ok: false, error: 'Unknown message type' });
    }
  })();
  return true; // keep the channel open for the async sendResponse
});
