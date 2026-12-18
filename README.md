# ReelRest — take back your time on social media

ReelRest is a free, open-source Chrome extension that helps you spend
less time on social media. You decide how many minutes per day you're willing
to give each site — Facebook, Instagram, TikTok, X/Twitter, YouTube, whatever
eats your evenings. Once your daily budget is spent, the site is blocked until
tomorrow. No willpower required; the extension does the remembering for you.
And because a block page shouldn't be a dead end, when a site is blocked the
app suggests more interesting content to read right there on the blocking
page.

## Why?

Because "just 5 more minutes" is a lie we tell ourselves. Feeds are designed
to keep you scrolling, and an on-screen clock is easy to ignore. ReelRest makes the limit _real_: when your time is up, the site is simply gone
until the next day.

## How to use it

### 1. Install (no store required)

1. Open Chrome and go to `chrome://extensions`
2. Turn on **Developer mode** (toggle, top right)
3. Click **Load unpacked** and select this folder

The shield icon appears in your toolbar. (Tip: pin it with the puzzle-piece
button so it's one click away.)

### 2. Add a site and set your limit

Click the shield icon. In the popup:

1. Type a site's address — `instagram.com`, `youtube.com`, … — and a daily
   limit in minutes (for example 30).
2. Click **Add**.

That's it. From now on, the extension quietly counts the time you spend on
that site (on its subdomains too: `www.instagram.com` counts as
`instagram.com`) — and only while you're actually there: switching tabs
pauses the clock, and after a minute of no keyboard or mouse activity
(machine locked, or you just walked away) it pauses too. The popup shows,
for each site:

- a **progress bar** — green while you have time left, amber when you're
  close, red when you're out
- how many minutes you've used today against your limit

You can adjust a site's limit anytime from the popup. Time only counts while
the site's tab is open _and in front of you_ — switching tabs pauses the
clock, and so does going idle (no input for a minute) or locking your
machine. Each day at midnight, every counter starts fresh.

### Your limits follow you across devices

Change a limit or your topics on your laptop and your desktop picks it up
automatically — and so does the time you've *spent*: scroll Facebook for
your whole budget at the office, and it's already blocked when you get
home. Every machine tracks its own scrolling and the extension adds them
up for the day (you can't be on two computers at once, so summing is
exact enough). Everything rides Chrome's built-in sync (same Chrome
profile, signed in with sync on). If sync isn't available — signed out,
or Chrome sync disabled — the extension works exactly as before: changes
and counters just stay local to that machine.

### A heads-up before time runs out

No one reads a clock while scrolling, so ReelRest taps you on the shoulder:
by default, **5 minutes before a site's daily limit runs out** you get a
browser notification ("Only 5 min left on youtube.com today"). You can
change the lead time — or turn warnings off — in **Manage / reset sites ↗**
(0 disables them). Each site warns at most once a day; resetting a site's
usage also re-arms its warning.

### 3. When the limit is reached

The tab you're on is replaced with a "time's up" page, and the site won't
load again until tomorrow. There is no snooze button where you'll meet it —
by design.

### 4. Resetting or removing a site (the honest way)

Resetting a timer is _deliberately_ kept out of the popup, so that in a weak
moment a single accidental click can't wipe your progress. If you genuinely
need it — you're a parent, you're testing, or you've decided to renegotiate
your own limits:

1. Click **Manage / reset sites ↗** at the bottom of the popup (it opens in
   a full browser tab — enough friction to make you ask "do I really want
   this?").
2. There you can change limits, reset a site's day, reset everything, or
   remove a site. Every destructive action asks for confirmation.

### 5. Learning cards, personalized

When a site is blocked you land on a page with a **learning card** — a short
article pick (title, one-line summary, link) you can read in a new tab
instead of scrolling. Cards rotate: you won't see the same one until the
deck cycles. Two ways cards stay interesting:

- **You choose the topics.** In the popup, open **Manage / reset sites ↗**
  and tick the topics you care about — Wellbeing, AI, Focus, Science,
  Philosophy, Career.
- **Fresh picks, twice a day.** The extension bundles ~36 hand-picked
  articles, and once a day it quietly refreshes a small cache of new
  article links from Medium's public per-topic feeds for your chosen
  topics. No account, no tracking; if you're offline or the fetch fails,
  the bundled articles still show.

### Privacy

Everything stays on your computer — except two things. Your **settings**
(site list, limits, topics) and **today's usage counters** are mirrored
through Chrome's built-in sync, so all your devices share the same limits
and the same running total. That is Chrome's own `chrome.storage.sync`
channel — it goes to your Chrome account, if you're signed in with sync
enabled, and to no one else; there is no ReelRest account, no server, no
analytics. The only network request the extension makes itself is the
daily article-feed refresh from medium.com — skip the topic feature and
it never touches the network. Uninstalling deletes all of it.

---

# For contributors

ReelRest is a Chrome MV3 extension: plain ES modules, no build step, no
dependencies, no TypeScript.

## Project layout

| File                               | Responsibility                                       |
| ---------------------------------- | ---------------------------------------------------- |
| `src/background/main.js`           | Composition root: wires listeners, messages, alarms  |
| `src/background/repository.js`     | Storage abstraction (`chrome.storage.local`)         |
| `src/background/domain-matcher.js` | URL → base-domain extraction and matching (Public Suffix List algorithm) |
| `src/background/public-suffixes.js` | Generated PSL data (ICANN section) — regenerate with `node tools/generate-public-suffixes.mjs` |
| `tests/domain-matcher.test.js`     | `node:test` unit tests for the domain matcher        |
| `src/background/limit-policy.js`   | Pure limit logic (over-limit? remaining? accumulate) |
| `src/background/usage-tracker.js`  | Accrues active-tab time via events + alarm           |
| `src/background/site-blocker.js`   | `declarativeNetRequest` dynamic rules                |
| `src/background/warn-notifier.js`  | Once-per-day pre-limit warning notifications         |
| `src/background/card-feed.js`      | Learning-card RSS refresh (Medium feeds) + cache     |
| `src/background/settings-sync.js`  | Settings sync across devices (`chrome.storage.sync`) |
| `src/background/config.js`         | Shared constants                                     |
| `src/popup/*`                      | Settings UI (talks to the worker via messages only)  |
| `src/blocked/*`                    | The block page users land on                         |

The popup serves two modes: the default popup view is read/limit-adjust only,
while `popup.html?view=options` (also registered as the extension's options
page) exposes reset/remove actions behind confirmation dialogs.

## Working on the code

- Load unpacked as described above; after editing background code, click the
  extension's **Reload** arrow on `chrome://extensions` and refresh open tabs.
- Validate changes: `node --check` every touched JS file;
  `python3 -c "import json; json.load(open('manifest.json'))"` for the
  manifest. Run the unit tests with `node --test`. CI runs all of these.
- The popup talks to the service worker **only** via
  `chrome.runtime.sendMessage` — no direct storage access from UI code.

## Releasing to the Chrome Web Store

Every push to `main` and every pull request runs **CI**
(`.github/workflows/ci.yml`): unit tests, a syntax check of every JS file,
manifest validation, and a build of the store zip (downloadable from the run
as `reelrest-zip`).

Publishing is a manual button, run when you're happy with what's on `main`:

1. Bump `"version"` in `manifest.json` (the store only accepts a version
   higher than the live one) and merge it.
2. GitHub → **Actions** → **Publish to Chrome Web Store** → **Run workflow**,
   and pick a mode:
   - `publish`: submit for review; it goes live automatically once approved.
   - `staged`: submit for review; once approved it waits for you to click
     **Publish** in the Developer Dashboard.
   - `upload-only`: just upload a draft and submit it yourself.
3. The workflow re-runs the tests, builds `dist/reelrest-<version>.zip`
   (`tools/package.sh`: `manifest.json` + `src/` only, with the manifest's
   `"key"` removed since the store rejects it), uploads it with the Chrome
   Web Store API v2 (`tools/publish-cws.mjs`), then tags `v<version>` and
   attaches the zip to a GitHub release. It refuses to run twice for the
   same version.

### One-time setup: repository secrets

Add these under **Settings → Secrets and variables → Actions**:

| Secret | Where it comes from |
| --- | --- |
| `CWS_EXTENSION_ID` | The item ID in the Developer Dashboard (also in the store URL). |
| `CWS_PUBLISHER_ID` | Developer Dashboard → **Account** → Publisher ID. |
| `CWS_CLIENT_ID`, `CWS_CLIENT_SECRET` | A Google Cloud project with the **Chrome Web Store API** enabled, an OAuth consent screen (External, your account as a test user, then **Publish app** so the token doesn't expire after 7 days) and an OAuth client of type *Web application* with redirect URI `https://developers.google.com/oauthplayground`. |
| `CWS_REFRESH_TOKEN` | In the [OAuth 2.0 Playground](https://developers.google.com/oauthplayground): gear icon → *Use your own OAuth credentials*, authorize scope `https://www.googleapis.com/auth/chromewebstore` with the Google account that owns the item, then *Exchange authorization code for tokens*. |

Full guide: [Use the Chrome Web Store API](https://developer.chrome.com/docs/webstore/using-api).

## Critical invariants — do not break

- **No timers in the service worker.** MV3 kills workers aggressively.
  Correctness comes from event timestamps (`lastTick`) + the `usage-flush`
  alarm + persisted storage. A `setInterval`-based approach silently loses or
  double-counts time.
- **Time accrues only on the focused active tab.** `UsageTracker` defines
  what counts; each flush is clamped (`MAX_CREDIT_SECONDS`) so
  sleep/hibernate never dumps hours into one tick.
- **DNR rule IDs are deterministic** (`SiteBlocker.ruleIdFor` hashes the
  domain). Never use random IDs — add/remove depends on stability across
  worker restarts.
- **Storage shape:** `settings.sites` is keyed by base domain; `usage`
  records are `{date: 'YYYY-MM-DD', secondsUsed}`. Daily reset is implicit —
  `LimitPolicy` ignores records not dated today; there is no midnight alarm.
- **The background worker is the single source of truth for blocking.** The
  popup duplicates the over-limit check only for display.

## Conventions

- Plain ES modules, JSDoc typedefs stand in for types (`SiteLimit`,
  `UsageRecord`, `Settings` in `repository.js`) — keep them updated when
  changing shapes.
- Keep permissions minimal (`tabs`, `storage`, `alarms`,
  `declarativeNetRequest`, `notifications`, `idle`) — don't add permissions
  without strong justification.

## Ideas welcome

Weekly usage stats. See the TODO list in
[`.claude/CLAUDE.md`](.claude/CLAUDE.md) for the full list.
