/**
 * Pure decision logic: given settings + usage, is a site over its limit?
 * Single responsibility, no side effects, trivially unit-testable (SRP/DIP).
 */

/** @returns {string} Local calendar day as YYYY-MM-DD */
export function todayKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export class LimitPolicy {
  /**
   * @param {import('./repository.js').SiteLimit} site
   * @param {import('./repository.js').UsageRecord|null} usage
   * @returns {boolean}
   */
  static isOverLimit(site, usage) {
    if (!site.enabled || site.limitMinutes <= 0) return false;
    if (!usage || usage.date !== todayKey()) return false;
    return usage.secondsUsed >= site.limitMinutes * 60;
  }

  /**
   * @param {import('./repository.js').SiteLimit} site
   * @param {import('./repository.js').UsageRecord|null} usage
   * @returns {number} seconds remaining today (0 when over limit)
   */
  static secondsRemaining(site, usage) {
    if (!site.enabled || site.limitMinutes <= 0) return Infinity;
    const secondsToday =
      usage && usage.date === todayKey() ? usage.secondsUsed : 0;
    return Math.max(0, site.limitMinutes * 60 - secondsToday);
  }

  /**
   * True when the site is enabled, limited, not yet over the limit, and
   * today's remaining seconds have entered the warn window.
   *
   * The window is clamped to the whole limit and requires some usage
   * already accrued, so a warn threshold larger than the limit itself
   * never fires on a fresh visit.
   *
   * @param {import('./repository.js').SiteLimit} site
   * @param {import('./repository.js').UsageRecord|null} usage
   * @param {number} warnSeconds warn this many seconds before the limit; 0 disables
   * @returns {boolean}
   */
  static isInWarnWindow(site, usage, warnSeconds) {
    if (!site.enabled || site.limitMinutes <= 0 || warnSeconds <= 0) {
      return false;
    }
    if (!usage || usage.date !== todayKey() || usage.secondsUsed <= 0) {
      return false;
    }
    const remaining = this.secondsRemaining(site, usage);
    if (remaining <= 0) return false; // over limit → blocker's job, not a warning
    const windowSeconds = Math.min(warnSeconds, site.limitMinutes * 60);
    return remaining <= windowSeconds;
  }

  /**
   * Normalizes a usage record to today (resets stale days).
   * @param {import('./repository.js').UsageRecord|null} prev
   * @param {number} secondsToAdd
   * @returns {import('./repository.js').UsageRecord}
   */
  static accumulate(prev, secondsToAdd) {
    const today = todayKey();
    if (prev?.date !== today) return { date: today, secondsUsed: secondsToAdd };
    return { ...prev, secondsUsed: prev.secondsUsed + secondsToAdd };
  }

  /**
   * Restarts today's timer. The time already spent moves to
   * `resetSeconds`, so limits start over while stats keep the full day.
   * @param {import('./repository.js').UsageRecord|null} prev
   * @returns {import('./repository.js').UsageRecord}
   */
  static reset(prev) {
    const today = todayKey();
    const spent = prev?.date === today ? this.totalSeconds(prev) : 0;
    return {
      date: today,
      secondsUsed: 0,
      ...(spent > 0 && { resetSeconds: spent }),
    };
  }

  /**
   * Time really spent on the record's day, resets included. For stats
   * only: limits must look at `secondsUsed`.
   * @param {import('./repository.js').UsageRecord} record
   * @returns {number}
   */
  static totalSeconds(record) {
    return record.secondsUsed + (record.resetSeconds ?? 0);
  }
}
