# Digital Detox — Chrome Extension

Chrome MV3 extension that lets users set daily time limits per social media site. When a limit is reached, the site is blocked (redirected to a block page) until the next day.

## Build & Run

No build step — plain ES modules, loaded directly from this folder.

- Load: `chrome://extensions` → Developer mode → **Load unpacked** → select this folder
- After editing background code, click the extension's "Reload" arrow on `chrome://extensions` (or the popup's reload button) and refresh any open tabs
- Validate changes: `node --test` (runs `tests/*.test.js`); `node --check` every JS file; `python3 -c "import json; json.load(open('manifest.json'))"` for the manifest. CI (`.github/workflows/ci.yml`) runs the same on every push to `main` and every PR.
- Release: bump `version` in `manifest.json`, then run the manual **Publish to Chrome Web Store** workflow (`.github/workflows/publish.yml`; modes `publish` / `staged` / `upload-only`). It builds the zip with `tools/package.sh`, uploads via CWS API v2 (`tools/publish-cws.mjs`, secrets `CWS_*`), and tags `v<version>` + GitHub release. One version = one tag; the job refuses a version already tagged.

## Architecture

MV3 service worker + popup UI. Data flows through `chrome.runtime.sendMessage` between popup and worker.

```
src/background/main.js          # composition root — wiring only, no logic
src/background/repository.js    # storage abstraction over chrome.storage.local (settings + usage)
src/background/domain-matcher.js# URL → base domain extraction/matching (e.g. www.x.com → x.com)
src/background/limit-policy.js  # pure decision logic (over-limit, remaining, accumulate) — unit-testable
src/background/usage-tracker.js # accrues active-tab time via events + 30s alarm flush
src/background/site-blocker.js  # declarativeNetRequest dynamic rules, deterministic rule IDs
src/background/badge-presenter.js# toolbar badge: minutes left on the focused site (pure badgeFor + chrome.action)
src/background/warn-notifier.js # one-per-day "N minutes left" chrome.notifications warning
src/background/usage-history.js# pure multi-day history helpers (prune, merge devices, fit sync quota, summarize) — also imported by the popup
src/background/card-feed.js     # learning-card RSS refresh (Medium tag feeds) + cache
src/background/topic-tags.js    # pure helpers for custom card topics (any Medium tag, stored as "tag:<slug>")
src/background/settings-sync.js # settings sync across devices (chrome.storage.sync)
src/background/config.js        # shared constants
src/popup/*                     # settings UI (talks to worker via messages only)
src/blocked/*                   # the block page users land on
```

## Critical invariants — do not break

- **Keep `"key"` in `manifest.json`.** It pins the extension ID (`dpjgapgjkfpdbmkdoddldgkgicahajgn`). Without it, an unpacked install's ID comes from its folder path, so each computer gets a different ID and `chrome.storage.sync` (settings, usage, history) never reaches the other devices. `tools/package.sh` strips `key` from the store zip (the Web Store rejects it); keep it in the repo. To make unpacked installs share the store build's ID, replace it with the store item's public key (Developer Dashboard → Package → View public key).

- **No timers in the service worker.** MV3 kills workers aggressively. All correctness comes from event timestamps (`lastTick`) + the `usage-flush` alarm + persisted storage. A `setInterval`-based approach will silently lose or double-count time.
- **Time accrues only on the focused active tab, and only while the user is active.** `UsageTracker.detectActiveDomain()` defines what counts; `chrome.idle` (`onStateChanged` → `isIdle`) pauses accrual when the user is AFK/locked; flushing clamps elapsed time (`MAX_CREDIT_SECONDS`) so sleep/hibernate never dumps hours into one tick.
- **DNR rule IDs must stay deterministic** (`SiteBlocker.ruleIdFor` hashes the domain). Never generate random IDs — sync add/remove relies on stability across worker restarts.
- **Storage shape:** `settings.sites` is keyed by base domain; `usage` records are `{date: 'YYYY-MM-DD', secondsUsed, resetSeconds?}` (`secondsUsed` counts against the limit; a reset moves it into `resetSeconds`, which only stats add back via `LimitPolicy.totalSeconds`); `warned` maps domain → 'YYYY-MM-DD' last warned (per-day de-dup for warnings). `settingsMeta.updatedAt` timestamps the last local save; `settingsSync` (in `chrome.storage.sync`) holds the `{settings, updatedAt}` mirror; `usageSync:<deviceId>` items (in sync) hold each device's today-usage. `usageHistory` (local) is `{'YYYY-MM-DD': {domain: seconds}}`, 90 days, written alongside `usage` in `updateUsage`; `historySync:<deviceId>` (sync) mirrors the 29 finished days before today (≤7.5 KB, oldest days dropped first), pushed at most once a day from the usage tick (`historySyncedFor` marks the day). Daily reset is implicit — records dated before today are ignored/reset by `LimitPolicy`, no midnight alarm exists.
- **Card topics:** `settings.cardTopics` mixes preset ids (`TOPIC_FEEDS` keys) and up to 10 custom Medium tags as `tag:<slug>` (`topic-tags.js`); the options page checks a tag has articles (`CHECK_MEDIUM_TAG`) before saving it. `cardFeed.topics` lists the topics fetched within the TTL, so adding a topic fetches only that one.
- **Popup duplicates the over-limit check only for display.** The background worker is the single source of truth for actual blocking.

## Conventions

- Plain ES modules, no TypeScript, no bundler, no external dependencies.
- JSDoc typedefs stand in for types (`SiteLimit`, `UsageRecord`, `Settings` in `repository.js`) — keep them updated when changing shapes.
- Permissions are minimal (`tabs`, `storage`, `alarms`, `declarativeNetRequest`, `notifications` for the pre-limit warning, `idle` so AFK time doesn't count, plus `host_permissions` for `https://medium.com/*` used only by the learning-card feed refresh) — don't add permissions without strong justification.

## Planned improvements (TODO)

- [x] Tests: plain `node:test`, no dependencies. `tests/limit-policy.test.js` (clock frozen with `mock.timers`) and `tests/domain-matcher.test.js`. Run all with `node --test` from the repo root.
- [x] Warning notification N minutes before a limit hits (`chrome.notifications`) — global `warnMinutesBefore` setting, fired once per domain per day from the usage tick.
- ~~"Pause for 5 minutes" grace period~~ — **dropped on purpose** (built in PR 4, then removed): a pause button on the block page is a temptation, and usage can be reset from the options page anyway. Don't re-add it.
- [x] Weekly/monthly usage stats view — popup "Stats" card (7 / 30 days, daily bars + per-site totals), across all synced devices: `GET_STATS` → `repository.getUsageHistory(days)` merges local history, other devices' `historySync:*` past days, and today from `getAggregatedUsage()`. Remote history items idle >30 days are removed. "Reset usage" restarts the limit timer only; stats keep all time spent, today included.
- [x] Proper public-suffix handling in `DomainMatcher` — `src/background/public-suffixes.js` bundles the PSL ICANN section (regenerate via `node tools/generate-public-suffixes.mjs`).
- [x] Extension icons (16/48/128 PNG in `src/assets`) + action badge showing remaining minutes (`badge-presenter.js`; global badge refreshed on focus/idle changes, each usage tick and every `enforce()`; red inside the warn window; reads aggregated usage).
- [x] Sync settings across devices — `settings-sync.js` mirrors `settings` to `chrome.storage.sync` (`settingsSync` key: `{settings, updatedAt}`), newest-wins. Fresh installs (never saved locally) never push defaults. **Usage syncs too:** each device publishes its own today-usage to `usageSync:<deviceId>` (`repository.pushUsageToSync`, throttled); `getAggregatedUsage()` sums all devices' same-day records — read it (not `getAllUsage`) anywhere limits are evaluated. A `storage.onChanged` listener re-runs `enforce()` (which also redirects open tabs) as soon as another device's `usageSync:*` item arrives. `warned` flags stay local (each device warns once).
- [x] Idle detection (`chrome.idle`) so AFK time doesn't count (60s threshold, `IDLE_DETECTION_INTERVAL_SECONDS` in `config.js`).
