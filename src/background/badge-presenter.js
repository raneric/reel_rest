/**
 * Toolbar badge showing the time left today on the focused site.
 *
 * `badgeFor` is pure (what to show); `BadgePresenter` applies it through
 * chrome.action. The badge is global, not per tab: it is recomputed on
 * every focus change and usage tick, which is exactly when the focused
 * site or its remaining time can change. No timers.
 */

import { LimitPolicy } from './limit-policy.js';
import { BADGE_COLOR, BADGE_WARN_COLOR } from './config.js';

/**
 * @typedef {Object} BadgeState
 * @property {string} text   Short label, e.g. "12m", "2h", "0m"
 * @property {string} color  Background color
 */

/**
 * What the badge should show for a site, or null for no badge (site not
 * managed, disabled, or unlimited).
 *
 * Minutes are rounded up so "1m" stays until the limit actually hits.
 * The badge turns red inside the warn window (same rule as the warning
 * notification) and at the limit.
 *
 * @param {import('./repository.js').SiteLimit|undefined} site
 * @param {import('./repository.js').UsageRecord|null|undefined} usage
 * @param {number} warnSeconds warn window in seconds; 0 disables the red state before the limit
 * @returns {BadgeState|null}
 */
export function badgeFor(site, usage, warnSeconds) {
  if (!site || !site.enabled || site.limitMinutes <= 0) return null;
  const record = usage ?? null;
  const remaining = LimitPolicy.secondsRemaining(site, record);
  const minutes = Math.ceil(remaining / 60);
  const text = minutes >= 60 ? `${Math.floor(minutes / 60)}h` : `${minutes}m`;
  const urgent =
    remaining === 0 || LimitPolicy.isInWarnWindow(site, record, warnSeconds);
  return { text, color: urgent ? BADGE_WARN_COLOR : BADGE_COLOR };
}

export class BadgePresenter {
  /** @param {import('./repository.js').UsageRepository} repository */
  constructor(repository) {
    this.repository = repository;
  }

  /**
   * Shows the badge for `domain` (the focused tab's base domain), or
   * clears it. Failures are swallowed: the badge is cosmetic and must
   * never disturb tracking or blocking.
   * @param {string|null} domain
   */
  async update(domain) {
    try {
      let state = null;
      if (domain) {
        const [settings, usage] = await Promise.all([
          this.repository.getSettings(),
          this.repository.getAggregatedUsage(),
        ]);
        state = badgeFor(
          settings.sites[domain],
          usage[domain],
          (settings.warnMinutesBefore ?? 0) * 60,
        );
      }
      if (!state) {
        await chrome.action.setBadgeText({ text: '' });
        return;
      }
      await chrome.action.setBadgeBackgroundColor({ color: state.color });
      await chrome.action.setBadgeTextColor({ color: '#ffffff' });
      await chrome.action.setBadgeText({ text: state.text });
    } catch {
      // Cosmetic only.
    }
  }
}
