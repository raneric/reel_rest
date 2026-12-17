/**
 * Block page controller. Shows which domain triggered the block (from the
 * query string set by the SiteBlocker redirect rule), plus a rotating
 * learning card. Cards come from the bundled deck (cards.json) merged
 * with feed items cached by the background worker (key 'cardFeed');
 * filtered to the user's chosen topics (settings.cardTopics). User
 * feedback — opening an article (👍) or "Not for me" (👎) — feeds back
 * into per-topic weights and a disliked-card list via recordFeedback.
 * Every card-related failure must degrade gracefully to the static
 * message —
 * the block itself always works, and this page never touches the network.
 */

import { rotateCard, cardsForTopics, recordFeedback } from './card-picker.js';
// Re-uses the feed's text cleaner so cards cached before a decoding fix
// still render correctly (cleanText is idempotent on already-clean text).
import { cleanText } from '../background/card-feed.js';
import { PAUSE_MINUTES, PAUSE_WAIT_SECONDS } from '../background/config.js';

const TOPIC_LABELS = {
  wellbeing: 'Wellbeing',
  ai: 'AI',
  focus: 'Focus',
  science: 'Science',
  philosophy: 'Philosophy',
  career: 'Career',
  space: 'Space',
  history: 'History',
  design: 'Design',
  money: 'Money',
  writing: 'Writing',
  creativity: 'Creativity',
};

/** @returns {Promise<{version: number, cards: Array}|null>} */
async function loadDeck() {
  try {
    const res = await fetch('cards.json');
    if (!res.ok) return null;
    const deck = await res.json();
    return Array.isArray(deck?.cards) ? deck : null;
  } catch {
    return null;
  }
}

/**
 * Reads the worker's feed cache and the user's topic prefs.
 * @returns {Promise<{feedCards: Array, topics: string[]}>}
 */
async function loadPrefsAndFeed() {
  try {
    const { settings, cardFeed } = await chrome.storage.local.get([
      'settings',
      'cardFeed',
    ]);
    const feedCards = Object.values(cardFeed?.byTopic ?? {}).flat();
    return { feedCards, topics: settings?.cardTopics ?? null };
  } catch {
    return { feedCards: [], topics: null };
  }
}

const cardSection = document.getElementById('card');
/** The card currently on screen — the target of any 👍/👎 feedback. */
let currentCard = null;

/** Fills the card UI. Text only via textContent; href behind a scheme guard. */
function renderCard(card) {
  const badge = document.getElementById('card-badge');
  const source = document.getElementById('card-source');
  const title = document.getElementById('card-title');
  const blurb = document.getElementById('card-blurb');
  const link = document.getElementById('card-link');

  badge.textContent = TOPIC_LABELS[card.topic] ?? card.topic ?? 'Read';
  badge.className = `badge topic-${card.topic ?? 'other'}`;
  source.textContent = cleanText(card.source ?? '');
  source.hidden = !card.source;
  title.textContent = cleanText(card.title);
  blurb.textContent = cleanText(card.blurb ?? '');
  blurb.hidden = !card.blurb;

  if (/^https?:\/\//.test(card.url)) {
    link.href = card.url;
    link.hidden = false;
  } else {
    link.removeAttribute('href');
    link.hidden = true;
  }

  cardSection.hidden = false;
  currentCard = card;
  const intro = document.getElementById('card-intro');
  if (intro) intro.hidden = false;
  const topicHint = document.getElementById('topic-hint');
  if (topicHint) topicHint.hidden = false;
  // Restart the entrance animation on every card swap.
  cardSection.style.animation = 'none';
  void cardSection.offsetWidth;
  cardSection.style.animation = '';
}

/** Wires the block page: domain label first, card second (best effort). */
async function init() {
  const domain = new URLSearchParams(window.location.search).get('domain');
  if (domain) document.getElementById('domain').textContent = domain;

  const [deck, { feedCards, topics }] = await Promise.all([
    loadDeck(),
    loadPrefsAndFeed(),
  ]);
  const allCards = [
    ...(deck?.cards ?? []),
    ...feedCards,
  ];
  if (allCards.length === 0) return; // static message stands alone

  const pool = cardsForTopics(allCards, topics);
  const anotherBtn = document.getElementById('another');
  const notForMeBtn = document.getElementById('not-for-me');
  if (pool.length < 2) {
    anotherBtn.hidden = true;
    notForMeBtn.hidden = true;
  }

  const show = async () => {
    const card = await rotateCard(pool);
    if (card) renderCard(card);
  };

  // 👍 is implicit: opening the article is the positive signal.
  document
    .getElementById('card-link')
    .addEventListener('click', () => void recordFeedback(currentCard, 'like'));
  // 👎 is explicit: exclude the card and demote its topic, then move on.
  notForMeBtn.addEventListener('click', () => {
    void recordFeedback(currentCard, 'dislike');
    void show();
  });
  anotherBtn.addEventListener('click', () => void show());
  await show();
}

// --- "5 more minutes" pause ---------------------------------------------------

/** @param {number} seconds */
function formatDuration(seconds) {
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/**
 * Friction, in order: a deliberate click, a wait showing today's usage,
 * then typing a phrase (paste disabled). The worker re-checks the
 * once-per-day rule, so the page only shapes the experience.
 * @param {string} domain
 */
async function initPause(domain) {
  const status = await chrome.runtime.sendMessage({
    type: 'GET_PAUSE_STATUS',
    domain,
  });
  if (!status) return;
  const section = document.getElementById('pause');
  if (!status.canPause) {
    // Only mention the pause once it has been used today.
    if (status.pausedToday) {
      section.hidden = false;
      document.getElementById('pause-used').hidden = false;
    }
    return;
  }
  section.hidden = false;

  const openBtn = document.getElementById('pause-open');
  const panel = document.getElementById('pause-panel');
  const wait = document.getElementById('pause-wait');
  const form = document.getElementById('pause-form');
  const countdown = document.getElementById('pause-countdown');
  const meter = document.querySelector('.pause-meter');
  const meterFill = document.getElementById('pause-meter-fill');
  const input = document.getElementById('pause-phrase');
  const confirmBtn = document.getElementById('pause-confirm');
  const errorEl = document.getElementById('pause-error');
  const expected = `I choose ${PAUSE_MINUTES} more minutes on ${domain}`;

  openBtn.textContent = `I really need ${PAUSE_MINUTES} more minutes`;
  confirmBtn.textContent = `Unblock for ${PAUSE_MINUTES} minutes`;
  document.getElementById('pause-spent').textContent =
    formatDuration(status.secondsUsedToday);
  document.getElementById('pause-domain').textContent = domain;
  document.getElementById('pause-expected').textContent = expected;
  openBtn.hidden = false;

  let timer = null;
  openBtn.addEventListener('click', () => {
    openBtn.hidden = true;
    panel.hidden = false;
    wait.hidden = false;
    form.hidden = true;
    const started = Date.now();
    const step = () => {
      const elapsed = (Date.now() - started) / 1000;
      const left = Math.max(0, Math.ceil(PAUSE_WAIT_SECONDS - elapsed));
      const pct = Math.min(100, (elapsed / PAUSE_WAIT_SECONDS) * 100);
      countdown.textContent = String(left);
      meterFill.style.width = `${pct}%`;
      meter.setAttribute('aria-valuenow', String(Math.round(pct)));
      if (left === 0) {
        clearInterval(timer);
        wait.hidden = true;
        form.hidden = false;
        input.focus();
      }
    };
    step();
    timer = setInterval(step, 250);
  });

  const normalize = (text) => text.trim().replace(/\s+/g, ' ').toLowerCase();
  input.addEventListener('paste', (event) => event.preventDefault());
  input.addEventListener('drop', (event) => event.preventDefault());
  input.addEventListener('input', () => {
    confirmBtn.disabled = normalize(input.value) !== normalize(expected);
  });

  document.getElementById('pause-cancel').addEventListener('click', () => {
    clearInterval(timer);
    panel.hidden = true;
    input.value = '';
    confirmBtn.disabled = true;
    openBtn.hidden = false;
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (normalize(input.value) !== normalize(expected)) return;
    confirmBtn.disabled = true;
    const result = await chrome.runtime.sendMessage({
      type: 'START_PAUSE',
      domain,
    });
    if (result?.ok) {
      window.location.href = `https://${domain}/`;
      return;
    }
    errorEl.textContent = 'This pause is no longer available today.';
    errorEl.hidden = false;
  });
}

init().catch(() => {
  // A card bug must never blank the page; the static message is already
  // rendered, so just keep the card hidden.
  if (cardSection) cardSection.hidden = true;
  const intro = document.getElementById('card-intro');
  if (intro) intro.hidden = true;
  const topicHint = document.getElementById('topic-hint');
  if (topicHint) topicHint.hidden = true;
});

{
  const domain = new URLSearchParams(window.location.search).get('domain');
  if (domain) {
    initPause(domain).catch(() => {
      // The pause is optional; the block page works without it.
    });
  }
}
