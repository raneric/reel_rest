/**
 * Popup controller. Talks to the service worker exclusively through
 * messages (separation of concerns) and renders from state.
 *
 * The same page serves two modes:
 *  - popup mode (default): view usage and adjust limits only - no
 *    reset or delete buttons rendered, to reduce temptation.
 *  - options mode (?view=options, opened in a tab via the footer link):
 *    destructive actions (reset usage / remove site) are available,
 *    each behind a confirmation dialog.
 */

import { summarize } from "../background/usage-history.js";
import {
  MAX_CUSTOM_TOPICS,
  customTopicId,
  customTopicLabel,
  isCustomTopic,
  toMediumTag,
} from "../background/topic-tags.js";

/**
 * Thin client over the runtime messaging protocol. Matches the message
 * types handled in background/main.js.
 */
class BackgroundClient {
  /** @returns {Promise<{settings: object, usage: object}>} */
  static getState() {
    return chrome.runtime.sendMessage({ type: "GET_STATE" });
  }

  /** @param {object} settings */
  static saveSettings(settings) {
    return chrome.runtime.sendMessage({ type: "SAVE_SETTINGS", settings });
  }

  /**
   * @param {number} days
   * @returns {Promise<{today: string, history: Record<string, Record<string, number>>}>}
   */
  static getStats(days) {
    return chrome.runtime.sendMessage({ type: "GET_STATS", days });
  }

  /**
   * Asks the worker whether a Medium tag has articles.
   * @param {string} tag
   * @returns {Promise<{ok: boolean, tag: string|null, count: number, sampleTitle: string|null}>}
   */
  static checkMediumTag(tag) {
    return chrome.runtime.sendMessage({ type: "CHECK_MEDIUM_TAG", tag });
  }

  /** @param {string} [domain] */
  static resetUsage(domain) {
    return chrome.runtime.sendMessage({ type: "RESET_USAGE", domain });
  }
}

const IS_OPTIONS_MODE =
  new URLSearchParams(location.search).get("view") === "options";

const listEl = document.getElementById("site-list");
const rowTemplate = document.getElementById("site-row");
const addForm = document.getElementById("add-form");
const emptyEl = document.getElementById("empty-state");
const confirmDialog = document.getElementById("confirm-dialog");
const topicsSection = document.getElementById("topics-section");
const topicsList = document.getElementById("topics-list");
const customTopicForm = document.getElementById("custom-topic-form");
const customTopicInput = document.getElementById("custom-topic-input");
const customTopicAdd = document.getElementById("custom-topic-add");
const customTopicStatus = document.getElementById("custom-topic-status");
const warnSection = document.getElementById("warn-section");
const warnMinutesInput = document.getElementById("warn-minutes");

const TOPIC_LABELS = {
  wellbeing: "Wellbeing",
  ai: "AI",
  focus: "Focus",
  science: "Science",
  philosophy: "Philosophy",
  career: "Career",
  space: "Space",
  history: "History",
  design: "Design",
  money: "Money",
  writing: "Writing",
  creativity: "Creativity",
};

if (IS_OPTIONS_MODE) {
  document.body.classList.add("options-mode");
}

/**
 * Browser-style confirmation via <dialog>. Resolves true when accepted.
 * @param {string} message
 * @param {string} [emoji] big decorative icon shown above the message
 */
function confirmAction(message, emoji = "🤔") {
  return new Promise((resolve) => {
    confirmDialog.querySelector(".dialog-text").textContent = message;
    confirmDialog.querySelector(".dialog-emoji").textContent = emoji;
    const yes = confirmDialog.querySelector(".confirm-yes");
    const no = confirmDialog.querySelector(".confirm-no");
    const done = (result) => {
      confirmDialog.close();
      yes.removeEventListener("click", onYes);
      no.removeEventListener("click", onNo);
      confirmDialog.removeEventListener("close", onClose);
      resolve(result);
    };
    const onYes = () => done(true);
    const onNo = () => done(false);
    const onClose = () => done(false); // Esc key
    yes.addEventListener("click", onYes);
    no.addEventListener("click", onNo);
    confirmDialog.addEventListener("close", onClose);
    confirmDialog.showModal();
  });
}

/**
 * Shown when the user raises a daily limit — raising your own screen-time
 * cap deserves a little friendly judgement. {domain}, {extra} and {total}
 * are filled in by extendExcuse(); a random one is picked each time.
 * @type {string[]}
 */
const EXTEND_EXCUSES = [
  "'Just {extra} more minutes' ; the most expensive sentence on the internet. 😅 Extend {domain} to {total} min?",
  "🕺 {domain} just did a happy little dance. It knows something you don't. Grant {extra} more minutes?",
  "🧓 Your future self just sighed from 2043. Extend {domain} to {total} min? 😮‍💨",
  "📰 BREAKING: local human negotiates with their own attention span. Extend {domain} by {extra} min? 🎤",
  "🌱 {domain} has requested {extra} more minutes of your one wild and precious life. Approve? 🙏",
  "🍿 Plot twist: in {extra} minutes you'll be deep in 'just one more video' territory. Extend {domain} anyway? 📺",
  "🌀 The doomscroll demands a tribute: {extra} more minutes. 💸 Pay {domain} its ransom?",
  "👀 Adding {extra} min to {domain}. This dialog will judge you silently either way. Confirm? 🫡",
];

/**
 * Builds the confirmation message for raising a site's daily limit.
 * @param {string} domain
 * @param {number} oldLimit previous limit in minutes
 * @param {number} newLimit new limit in minutes
 * @returns {string}
 */
function extendExcuse(domain, oldLimit, newLimit) {
  const message =
    EXTEND_EXCUSES[Math.floor(Math.random() * EXTEND_EXCUSES.length)];
  return message
    .replaceAll("{domain}", domain)
    .replaceAll("{extra}", String(newLimit - oldLimit))
    .replaceAll("{total}", String(newLimit));
}

/**
 * Same spirit as EXTEND_EXCUSES, but for wiping a day's usage —
 * the user is erasing the evidence. {domain} is filled in by
 * resetExcuse(); a random one is picked each time.
 * @type {string[]}
 */
const RESET_EXCUSES = [
  "🧹 Sweeping today's sins under the rug for {domain}? The rug accepts. Reset?",
  "🪄 Abracadabra! {domain}'s usage today — poof, gone. Reset?",
  "🕵️ Erasing the evidence, are we? Reset today's usage for {domain}?",
  "⏪ Rewind engaged! {domain} gets a brand-new day. Confirm the reset?",
  "🧼 A fresh start for {domain} — the algorithm will forget all about it. Reset?",
  "🎭 Today's usage for {domain}? Never happened. *wink* Reset?",
];

/**
 * The whole-house variant of RESET_EXCUSES, for the "reset ALL sites"
 * button — wiping everything deserves its own drama.
 * @type {string[]}
 */
const RESET_ALL_EXCUSES = [
  "🔥 Nuclear option: reset today's usage for ALL sites? Bold. Very bold.",
  "🌋 Time travel confirmed: today never happened for anyone. Reset ALL sites?",
  "🧹 Sweeping the whole house — ALL sites get a fresh start. Confirm?",
];

/**
 * Builds the confirmation message for a usage reset (one site or all).
 * @param {string|undefined} domain
 * @returns {string}
 */
function resetExcuse(domain) {
  const pool = domain ? RESET_EXCUSES : RESET_ALL_EXCUSES;
  const message = pool[Math.floor(Math.random() * pool.length)];
  return domain ? message.replaceAll("{domain}", domain) : message;
}

/** One row of UI bound to one site entry. */
class SiteRow {
  /**
   * @param {import('../background/repository.js').SiteLimit} site
   * @param {import('../background/repository.js').UsageRecord|null} usage
   * @param {(site: import('../background/repository.js').SiteLimit) => void} onChange
   * @param {() => void} onRemove
   * @param {() => void} onReset
   */
  constructor(site, usage, { onChange, onRemove, onReset }) {
    this.site = site;
    this.usage = usage;
    this.overLimit = SiteRow.isOverLimit(site, usage);

    this.root = rowTemplate.content.cloneNode(true);
    const nameEl = this.root.querySelector(".site-name");
    const usageEl = this.root.querySelector(".usage");
    const fillEl = this.root.querySelector(".progress-fill");
    const limitEl = this.root.querySelector(".limit");
    const limitLabelEl = this.root.querySelector(".limit-label");

    nameEl.textContent = site.domain;
    nameEl.title = site.domain;
    this.root.querySelector(".site-avatar").textContent = site.domain
      .charAt(0)
      .toUpperCase();
    nameEl.classList.toggle("over-limit", this.overLimit);
    limitEl.value = String(site.limitMinutes);
    limitLabelEl.textContent = site.limitMinutes
      ? site.limitMinutes + " min / day"
      : "unlimited";
    usageEl.textContent = SiteRow.formatUsage(usage, site, this.overLimit);
    usageEl.classList.toggle("over-limit", this.overLimit);

    const ratio = SiteRow.progressRatio(site, usage);
    fillEl.style.width = `${Math.round(ratio * 100)}%`;
    fillEl.classList.toggle("warn", ratio >= 0.7 && ratio < 1);
    fillEl.classList.toggle("over", ratio >= 1);

    limitEl.addEventListener("change", async () => {
      const newLimit = Math.max(0, Number(limitEl.value) || 0);
      // Raising a limit is a tempting-thing-by-design: confirm it, and only
      // persist on acceptance. Lowering stays friction-free.
      if (IS_OPTIONS_MODE && newLimit > site.limitMinutes) {
        const ok = await confirmAction(
          extendExcuse(site.domain, site.limitMinutes, newLimit),
          "⏳",
        );
        if (!ok) {
          limitEl.value = String(site.limitMinutes); // revert on cancel
          return;
        }
      }
      onChange({
        ...site,
        limitMinutes: newLimit,
      });
    });
    this.root.querySelector(".remove").addEventListener("click", onRemove);
    this.root.querySelector(".reset").addEventListener("click", onReset);
  }

  /** @returns {Node} */
  render() {
    return this.root;
  }

  /**
   * The policy itself lives in the background worker (single source of
   * truth); the popup only mirrors the same pure rule for display.
   */
  static isOverLimit(site, usage) {
    if (!site.enabled || site.limitMinutes <= 0) return false;
    if (!usage) return false;
    const today = new Date();
    const key = [
      today.getFullYear(),
      String(today.getMonth() + 1).padStart(2, "0"),
      String(today.getDate()).padStart(2, "0"),
    ].join("-");
    return usage.date === key && usage.secondsUsed >= site.limitMinutes * 60;
  }

  /** @returns {number} fraction of the daily limit consumed, 0..1+ */
  static progressRatio(site, usage) {
    if (!site.enabled || site.limitMinutes <= 0) return 0;
    const secondsToday =
      usage && usage.date === SiteRow.todayKey() ? usage.secondsUsed : 0;
    return secondsToday / (site.limitMinutes * 60);
  }

  static todayKey() {
    const t = new Date();
    return [
      t.getFullYear(),
      String(t.getMonth() + 1).padStart(2, "0"),
      String(t.getDate()).padStart(2, "0"),
    ].join("-");
  }

  static formatUsage(usage, site, overLimit) {
    const mins =
      usage && usage.secondsUsed ? Math.floor(usage.secondsUsed / 60) : 0;
    if (overLimit) return "used " + mins + " m - blocked until tomorrow";
    return mins + " m used of " + (site.limitMinutes || "unlimited");
  }
}

/**
 * Options mode only: topic chips for the block-page learning cards —
 * the preset topics, then any custom Medium tags the user added (those
 * carry a remove button; unchecking a preset just hides it). Uses
 * SAVE_SETTINGS like every other settings change.
 */
async function renderTopics(settings) {
  if (!IS_OPTIONS_MODE) return;
  topicsSection.hidden = false;
  const chosen = settings.cardTopics ?? [];
  const chosenSet = new Set(chosen);

  /** Re-reads settings, applies `change` to cardTopics, saves, re-renders. */
  const updateTopics = async (change) => {
    const { settings: current } = await BackgroundClient.getState();
    current.cardTopics = change(current.cardTopics ?? []);
    await BackgroundClient.saveSettings(current);
    await renderTopics(current);
  };

  const presetChips = Object.keys(TOPIC_LABELS).map((topic) => {
    const label = document.createElement("label");
    label.className = "topic-check";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = chosenSet.has(topic);
    box.addEventListener("change", () =>
      updateTopics((topics) =>
        box.checked
          ? [...new Set([...topics, topic])]
          : topics.filter((t) => t !== topic),
      ),
    );
    const text = document.createElement("span");
    text.textContent = TOPIC_LABELS[topic];
    label.append(box, text);
    return label;
  });

  const customChips = chosen.filter(isCustomTopic).map((topic) => {
    const chip = document.createElement("span");
    chip.className = "topic-check topic-custom";
    const text = document.createElement("span");
    text.textContent = customTopicLabel(topic);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "topic-remove";
    remove.textContent = "×";
    remove.title = `Remove ${customTopicLabel(topic)}`;
    remove.setAttribute("aria-label", remove.title);
    remove.addEventListener("click", () =>
      updateTopics((topics) => topics.filter((t) => t !== topic)),
    );
    chip.append(text, remove);
    return chip;
  });

  topicsList.replaceChildren(...presetChips, ...customChips);
  customTopicInput.disabled = customChips.length >= MAX_CUSTOM_TOPICS;
  customTopicInput.placeholder = customTopicInput.disabled
    ? `Up to ${MAX_CUSTOM_TOPICS} custom topics; remove one to add another`
    : "Add any Medium topic, e.g. stoicism";
}

/** Shows a one-line result under the custom-topic field. */
function setTopicStatus(text, kind = "") {
  customTopicStatus.textContent = text;
  customTopicStatus.className = `hint custom-topic-status ${kind}`.trim();
  customTopicStatus.hidden = !text;
}

customTopicForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const tag = toMediumTag(customTopicInput.value);
  if (!tag) {
    setTopicStatus("Type a topic, like \"stoicism\" or \"machine learning\".", "error");
    return;
  }
  const { settings } = await BackgroundClient.getState();
  const topics = settings.cardTopics ?? [];
  if (topics.includes(customTopicId(tag))) {
    setTopicStatus(`"${customTopicLabel(customTopicId(tag))}" is already in your topics.`);
    return;
  }
  if (topics.filter(isCustomTopic).length >= MAX_CUSTOM_TOPICS) {
    setTopicStatus(`You can add up to ${MAX_CUSTOM_TOPICS} custom topics.`, "error");
    return;
  }

  customTopicAdd.disabled = true;
  setTopicStatus(`Looking for "${tag}" articles on Medium…`);
  try {
    const result = await BackgroundClient.checkMediumTag(tag);
    if (!result?.ok) {
      setTopicStatus("Couldn't reach Medium. Check your connection and try again.", "error");
      return;
    }
    if (result.count === 0) {
      setTopicStatus(
        `Medium has no recent articles tagged "${tag}". Try a broader word.`,
        "error",
      );
      return;
    }
    settings.cardTopics = [...topics, customTopicId(tag)];
    await BackgroundClient.saveSettings(settings);
    customTopicInput.value = "";
    setTopicStatus(
      `Added "${customTopicLabel(customTopicId(tag))}" (${result.count} recent articles, e.g. "${result.sampleTitle}").`,
      "ok",
    );
    await renderTopics(settings);
  } finally {
    customTopicAdd.disabled = false;
  }
});

/**
 * Options mode only: the global "warn N minutes before the limit"
 * setting. Uses SAVE_SETTINGS like every other settings change.
 */
async function renderWarnSetting(settings) {
  if (!IS_OPTIONS_MODE) return;
  warnSection.hidden = false;
  warnMinutesInput.value = String(settings.warnMinutesBefore ?? 0);
}

warnMinutesInput.addEventListener("change", async () => {
  const { settings: current } = await BackgroundClient.getState();
  current.warnMinutesBefore = Math.max(
    0,
    Math.min(120, Number(warnMinutesInput.value) || 0),
  );
  await BackgroundClient.saveSettings(current);
});

// --- Usage stats -------------------------------------------------------------

const statsChart = document.getElementById("stats-chart");
const statsSummary = document.getElementById("stats-summary");
const statsTableBody = document.querySelector("#stats-table tbody");
const statsTable = document.getElementById("stats-table");
const statsEmpty = document.getElementById("stats-empty");
const statsAxisStart = document.getElementById("stats-axis-start");
const statsPeriodButtons = document.querySelectorAll(".seg button[data-days]");
let statsDays = 7;

/** @param {number} seconds */
function formatDuration(seconds) {
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

/** @param {string} dateKey 'YYYY-MM-DD' → "Mon 15 Mar" */
function formatDay(dateKey) {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

/** Renders the stats card (all synced devices) for the chosen period. */
async function renderStats() {
  const { today, history } = await BackgroundClient.getStats(statsDays);
  const stats = summarize(history, today, statsDays);
  const hasData = stats.totalSeconds > 0;

  statsSummary.replaceChildren();
  const total = document.createElement("strong");
  total.textContent = formatDuration(stats.totalSeconds);
  statsSummary.append(
    total,
    ` in ${statsDays} days · ${formatDuration(stats.averageSeconds)} / day on average`,
  );

  const max = Math.max(...stats.daily.map((d) => d.seconds), 1);
  statsChart.setAttribute(
    "aria-label",
    `Daily time on tracked sites, last ${statsDays} days`,
  );
  statsChart.replaceChildren(
    ...stats.daily.map(({ date, seconds }) => {
      const bar = document.createElement("div");
      bar.className = "stats-bar" + (date === today ? " is-today" : "");
      bar.title = `${formatDay(date)}: ${formatDuration(seconds)}`;
      const fill = document.createElement("span");
      fill.style.height = `${(seconds / max) * 100}%`;
      bar.append(fill);
      return bar;
    }),
  );
  statsAxisStart.textContent = formatDay(stats.daily[0].date);

  statsTable.hidden = !hasData;
  statsEmpty.hidden = hasData;
  statsTableBody.replaceChildren(
    ...stats.sites.map(({ domain, seconds, averageSeconds }) => {
      const tr = document.createElement("tr");
      for (const text of [domain, formatDuration(seconds), formatDuration(averageSeconds)]) {
        const td = document.createElement("td");
        td.textContent = text;
        tr.append(td);
      }
      return tr;
    }),
  );
}

for (const button of statsPeriodButtons) {
  button.addEventListener("click", () => {
    statsDays = Number(button.dataset.days);
    for (const b of statsPeriodButtons) {
      b.setAttribute("aria-pressed", String(b === button));
    }
    void renderStats();
  });
}

/** Loads state and renders the site list. */
async function render() {
  const { settings, usage } = await BackgroundClient.getState();
  const sites = Object.values(settings.sites);
  emptyEl.hidden = sites.length > 0;
  await renderTopics(settings);
  await renderWarnSetting(settings);
  void renderStats();
  listEl.replaceChildren(
    ...sites.map((site) => {
      const row = new SiteRow(site, usage[site.domain] || null, {
        onChange: (updated) => persist(updated),
        onRemove: () => removeSite(site.domain),
        onReset: () => resetOne(site.domain),
      });
      return row.render();
    }),
  );
}

/**
 * Updates one site entry and saves. A site that is removed from the
 * settings can no longer accrue usage - its usage record is dropped too.
 * @param {import('../background/repository.js').SiteLimit} site
 */
async function persist(site) {
  const { settings } = await BackgroundClient.getState();
  settings.sites[site.domain] = site;
  await BackgroundClient.saveSettings(settings);
}

/** @param {string} domain */
async function removeSite(domain) {
  if (IS_OPTIONS_MODE) {
    const ok = await confirmAction(
      'Remove "' + domain + '"? Its usage history will be deleted too.',
      "🗑️",
    );
    if (!ok) return;
  }
  const { settings } = await BackgroundClient.getState();
  delete settings.sites[domain];
  await BackgroundClient.saveSettings(settings);
  await render();
}

/** @param {string} [domain] */
async function resetOne(domain) {
  if (IS_OPTIONS_MODE) {
    const ok = await confirmAction(resetExcuse(domain), domain ? "🧹" : "🔥");
    if (!ok) return;
  }
  await BackgroundClient.resetUsage(domain);
  await render();
}

addForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const domainInput = document.getElementById("new-domain");
  const limitInput = document.getElementById("new-limit");
  const domain = domainInput.value.trim().toLowerCase();
  const limitMinutes = Math.max(0, Number(limitInput.value) || 0);
  const { settings } = await BackgroundClient.getState();
  if (settings.sites[domain]) {
    const oldLimit = settings.sites[domain].limitMinutes;
    // Same friction as editing a row: raising an existing limit needs
    // confirmation, in popup mode too (the form is the only editor there).
    if (limitMinutes > oldLimit) {
      const ok = await confirmAction(
        extendExcuse(domain, oldLimit, limitMinutes),
        "⏳",
      );
      if (!ok) return;
    }
    settings.sites[domain].limitMinutes = limitMinutes;
  } else {
    settings.sites[domain] = { domain, limitMinutes, enabled: true };
  }
  await BackgroundClient.saveSettings(settings);
  addForm.reset();
  limitInput.value = "30";
  await render();
});

document
  .getElementById("reset-all")
  .addEventListener("click", () => resetOne());

render();
