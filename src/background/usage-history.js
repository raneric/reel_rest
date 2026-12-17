/**
 * Pure helpers for multi-day usage history (stats view). No chrome.*
 * calls here: storage lives in repository.js, so this stays unit-testable
 * and importable from the popup.
 *
 * A history is `{ 'YYYY-MM-DD': { [domain]: secondsUsed } }`.
 *
 * @typedef {Record<string, Record<string, number>>} UsageHistory
 */

/**
 * Shifts a 'YYYY-MM-DD' key by whole local days (DST-safe: noon anchor).
 * @param {string} dateKey
 * @param {number} days may be negative
 * @returns {string}
 */
export function addDays(dateKey, days) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const date = new Date(y, m - 1, d + days, 12);
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${mm}-${dd}`;
}

/**
 * The `count` day keys ending at `today`, oldest first.
 * @param {string} today
 * @param {number} count
 * @returns {string[]}
 */
export function lastDays(today, count) {
  return Array.from({ length: count }, (_, i) => addDays(today, i - count + 1));
}

/**
 * Sets one domain's total for a day (the day's usage record is already a
 * running total, so this overwrites rather than adds). Returns a new
 * history; zero seconds removes the entry.
 * @param {UsageHistory} history
 * @param {string} date
 * @param {string} domain
 * @param {number} seconds
 * @returns {UsageHistory}
 */
export function recordDay(history, date, domain, seconds) {
  const day = { ...(history[date] ?? {}) };
  if (seconds > 0) day[domain] = seconds;
  else delete day[domain];
  const next = { ...history };
  if (Object.keys(day).length > 0) next[date] = day;
  else delete next[date];
  return next;
}

/**
 * Keeps only days in the `keepDays`-day window ending at `today`
 * (inclusive). Also drops malformed or future keys.
 * @param {UsageHistory} history
 * @param {string} today
 * @param {number} keepDays
 * @returns {UsageHistory}
 */
export function pruneHistory(history, today, keepDays) {
  const oldest = addDays(today, -(keepDays - 1));
  /** @type {UsageHistory} */
  const kept = {};
  for (const [date, day] of Object.entries(history ?? {})) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    if (date < oldest || date > today) continue;
    kept[date] = day;
  }
  return kept;
}

/**
 * Drops the oldest days until the JSON form fits `maxBytes` (sync items
 * are capped at 8 KB including the key).
 * @param {UsageHistory} history
 * @param {number} maxBytes
 * @returns {UsageHistory}
 */
export function fitToBytes(history, maxBytes) {
  const dates = Object.keys(history).sort();
  const fitted = { ...history };
  while (dates.length > 0 && byteLength(JSON.stringify(fitted)) > maxBytes) {
    delete fitted[/** @type {string} */ (dates.shift())];
  }
  return fitted;
}

/** @param {string} text */
function byteLength(text) {
  return new TextEncoder().encode(text).length;
}

/**
 * Sums several histories (one per device) into one.
 * @param {UsageHistory[]} histories
 * @returns {UsageHistory}
 */
export function mergeHistories(histories) {
  /** @type {UsageHistory} */
  const merged = {};
  for (const history of histories) {
    for (const [date, day] of Object.entries(history ?? {})) {
      for (const [domain, seconds] of Object.entries(day ?? {})) {
        if (typeof seconds !== 'number' || seconds <= 0) continue;
        merged[date] ??= {};
        merged[date][domain] = (merged[date][domain] ?? 0) + seconds;
      }
    }
  }
  return merged;
}

/**
 * @typedef {Object} StatsSummary
 * @property {{date: string, seconds: number}[]} daily  One entry per day, oldest first
 * @property {{domain: string, seconds: number, averageSeconds: number}[]} sites
 *           Per-site totals over the window, most used first
 * @property {number} totalSeconds
 * @property {number} averageSeconds  Total divided by the window length
 */

/**
 * Summarizes the `days`-day window ending at `today`.
 * @param {UsageHistory} history
 * @param {string} today
 * @param {number} days
 * @returns {StatsSummary}
 */
export function summarize(history, today, days) {
  const window = lastDays(today, days);
  /** @type {Record<string, number>} */
  const perSite = {};
  const daily = window.map((date) => {
    let seconds = 0;
    for (const [domain, s] of Object.entries(history[date] ?? {})) {
      seconds += s;
      perSite[domain] = (perSite[domain] ?? 0) + s;
    }
    return { date, seconds };
  });
  const totalSeconds = daily.reduce((sum, d) => sum + d.seconds, 0);
  const sites = Object.entries(perSite)
    .map(([domain, seconds]) => ({
      domain,
      seconds,
      averageSeconds: seconds / days,
    }))
    .sort((a, b) => b.seconds - a.seconds || a.domain.localeCompare(b.domain));
  return { daily, sites, totalSeconds, averageSeconds: totalSeconds / days };
}
