/** Shared constants for the background service worker. */

export const BLOCKED_PAGE_URL = "src/blocked/blocked.html";
/** DNR rule ids are numeric; reserved range avoids colliding with static rules. */
export const RULE_ID_BASE = 100000;
/** How often accumulated usage is flushed to storage (minutes). */
export const FLUSH_INTERVAL_MINUTES = 0.5;

// --- Idle detection ---------------------------------------------------------

/** Seconds of no user input after which time stops counting (chrome.idle). */
export const IDLE_DETECTION_INTERVAL_SECONDS = 60;

// --- Limit warnings ---------------------------------------------------------

/** Default "warn N minutes before the limit" setting; 0 disables warnings. */
export const DEFAULT_WARN_MINUTES = 5;
/** Icon shown on limit-warning notifications (extension-relative path). */
export const NOTIFICATION_ICON = "src/assets/icon128.png";

// --- Pause ("5 more minutes") ----------------------------------------------

/** Length of a pause that lifts a site's block (minutes). */
export const PAUSE_MINUTES = 5;
/** Wait on the block page before the pause can be confirmed (seconds). */
export const PAUSE_WAIT_SECONDS = 30;
/** chrome.alarms name prefix that ends a pause: "<prefix><domain>". */
export const PAUSE_ALARM_PREFIX = "pause-end:";

// --- Toolbar badge ----------------------------------------------------------

/** Badge background while time remains (matches the popup accent). */
export const BADGE_COLOR = "#1877f2";
/** Badge background inside the warn window and at the limit. */
export const BADGE_WARN_COLOR = "#d93025";

// --- Learning cards ---------------------------------------------------------

/** chrome.storage.local key holding the fetched-feed card cache. */
export const CARD_FEED_KEY = "cardFeed";
/** Re-fetch feeds when the cache is older than this. */
export const CARD_REFRESH_TTL_MS = 24 * 60 * 60 * 1000;
/** Public Medium per-tag RSS feeds backing each card topic. */
export const TOPIC_FEEDS = Object.freeze({
  wellbeing: "psychology",
  ai: "artificial-intelligence",
  focus: "focus",
  science: "science",
  philosophy: "philosophy",
  career: "careers",
  space: "space",
  history: "history",
  design: "design",
  money: "money",
  writing: "writing",
  creativity: "creativity",
});
