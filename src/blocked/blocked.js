/**
 * Block page controller. Shows which domain triggered the block (from the
 * query string set by the SiteBlocker redirect rule), then puts reading
 * front and centre: one featured learning card plus a couple of
 * alternatives to choose from, and a weekly "articles read" tally.
 * Cards come from the bundled deck (cards.json) merged with feed items
 * cached by the background worker (key 'cardFeed'); filtered to the
 * user's chosen topics (settings.cardTopics). User feedback — opening an
 * article (👍) or "Not for me" (👎) — feeds back into per-topic weights
 * and a disliked-card list via recordFeedback.
 * Feed cards with a cover image show it (from Medium's image CDN, no
 * referrer); everything else, and any image that fails to load, falls
 * back to the topic-coloured emoji banner.
 * Every card-related failure must degrade gracefully to the static
 * message — the block itself always works, and this page makes no
 * requests of its own beyond those images.
 */

import {
  rotateCards,
  cardsForTopics,
  recordFeedback,
  getRecentReadCount,
} from './card-picker.js';
// Re-uses the feed's text cleaner so cards cached before a decoding fix
// still render correctly (cleanText is idempotent on already-clean text).
import { cleanText } from '../background/card-feed.js';
import { isCustomTopic, customTopicLabel } from '../background/topic-tags.js';

const TOPICS = {
  wellbeing: { label: 'Wellbeing', emoji: '🌱' },
  ai: { label: 'AI', emoji: '🤖' },
  focus: { label: 'Focus', emoji: '🎯' },
  science: { label: 'Science', emoji: '🔬' },
  philosophy: { label: 'Philosophy', emoji: '🦉' },
  career: { label: 'Career', emoji: '🧭' },
  space: { label: 'Space', emoji: '🪐' },
  history: { label: 'History', emoji: '🏛️' },
  design: { label: 'Design', emoji: '🎨' },
  money: { label: 'Money', emoji: '💰' },
  writing: { label: 'Writing', emoji: '✍️' },
  creativity: { label: 'Creativity', emoji: '💡' },
};

/** Featured card + this many alternatives on screen. */
const ALTERNATIVES = 2;
/** Max wait for the 👍 write before leaving the page for the article. */
const FEEDBACK_WAIT_MS = 300;

/** Only https images are ever put in an <img> (the feed already limits
 * them to Medium's CDN; this guards stale or hand-edited caches). */
const imageOf = (card) =>
  typeof card?.image === 'string' && card.image.startsWith('https://')
    ? card.image
    : null;

/**
 * Points `img` at `src` and marks `container` with .has-image; with no
 * src, or once loading fails, hides the image so the emoji beneath it
 * shows instead.
 */
function setImage(img, container, src) {
  container.classList.toggle('has-image', Boolean(src));
  img.onerror = null;
  if (!src) {
    img.removeAttribute('src');
    img.hidden = true;
    return;
  }
  img.onerror = () => {
    img.hidden = true;
    container.classList.remove('has-image');
  };
  img.hidden = false;
  img.src = src;
}

/** Label, emoji and CSS class for a card's topic (preset or custom tag). */
function topicOf(card) {
  const topic = card?.topic;
  if (Object.hasOwn(TOPICS, topic)) return { ...TOPICS[topic], cls: `topic-${topic}` };
  if (isCustomTopic(topic)) {
    return { label: customTopicLabel(topic), emoji: '🏷️', cls: 'topic-custom' };
  }
  return { label: 'Read', emoji: '📖', cls: 'topic-other' };
}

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
 * Reads the worker's feed cache and the user's settings.
 * @returns {Promise<{feedCards: Array, topics: string[]|null, sites: Object}>}
 */
async function loadPrefsAndFeed() {
  try {
    const { settings, cardFeed } = await chrome.storage.local.get([
      'settings',
      'cardFeed',
    ]);
    const feedCards = Object.values(cardFeed?.byTopic ?? {}).flat();
    return {
      feedCards,
      topics: settings?.cardTopics ?? null,
      sites: settings?.sites ?? {},
    };
  } catch {
    return { feedCards: [], topics: null, sites: {} };
  }
}

const readsSection = document.getElementById('reads');
/** Cards on screen: [featured, ...alternatives]. */
let shown = [];

/** Fills the featured card. Text only via textContent; href behind a scheme guard. */
function renderFeatured(card) {
  const cardEl = document.getElementById('card');
  const topic = topicOf(card);
  cardEl.className = `card ${topic.cls}`;
  document.getElementById('card-emoji').textContent = topic.emoji;
  setImage(
    document.getElementById('card-image'),
    document.getElementById('card-art'),
    imageOf(card),
  );
  document.getElementById('card-badge').textContent = topic.label;

  const source = document.getElementById('card-source');
  source.textContent = cleanText(card.source ?? '');
  source.hidden = !card.source;
  const minutes = document.getElementById('card-minutes');
  minutes.textContent = card.minutes ? `${card.minutes} min read` : '';
  minutes.hidden = !card.minutes;

  document.getElementById('card-title').textContent = cleanText(card.title);
  const blurb = document.getElementById('card-blurb');
  blurb.textContent = cleanText(card.blurb ?? '');
  blurb.hidden = !card.blurb;

  const link = document.getElementById('card-link');
  if (/^https?:\/\//.test(card.url)) {
    link.href = card.url;
    link.hidden = false;
    link.textContent = card.minutes
      ? `Start reading · ${card.minutes} min →`
      : 'Start reading →';
  } else {
    link.removeAttribute('href');
    link.hidden = true;
  }

  // Restart the entrance animation on every swap.
  cardEl.style.animation = 'none';
  void cardEl.offsetWidth;
  cardEl.style.animation = '';
}

/** Renders the alternatives list; clicking one promotes it to featured. */
function renderAlternatives(alts) {
  const list = document.getElementById('alt-list');
  list.replaceChildren();
  for (const card of alts) {
    const topic = topicOf(card);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `alt ${topic.cls}`;

    const emoji = document.createElement('span');
    emoji.className = 'alt-emoji';
    emoji.setAttribute('aria-hidden', 'true');
    emoji.textContent = topic.emoji;
    const thumb = document.createElement('img');
    thumb.className = 'alt-image';
    thumb.alt = '';
    thumb.referrerPolicy = 'no-referrer';
    thumb.decoding = 'async';
    emoji.append(thumb);
    setImage(thumb, emoji, imageOf(card));

    const text = document.createElement('span');
    text.className = 'alt-text';
    const title = document.createElement('span');
    title.className = 'alt-title';
    title.textContent = cleanText(card.title);
    const meta = document.createElement('span');
    meta.className = 'alt-meta';
    meta.textContent = [topic.label, card.minutes ? `${card.minutes} min` : '']
      .filter(Boolean)
      .join(' · ');
    text.append(title, meta);

    btn.append(emoji, text);
    btn.addEventListener('click', () => {
      // Swap: the chosen alternative becomes featured, the old featured
      // takes its slot, so nothing on screen is lost.
      const i = shown.indexOf(card);
      if (i <= 0) return;
      [shown[0], shown[i]] = [shown[i], shown[0]];
      render();
    });
    const li = document.createElement('li');
    li.append(btn);
    list.append(li);
  }
  document.getElementById('alts').hidden = alts.length === 0;
}

function render() {
  if (shown.length === 0) return;
  renderFeatured(shown[0]);
  renderAlternatives(shown.slice(1));
  readsSection.hidden = false;
}

/** "📚 N articles read this week" — positive reinforcement for choosing to read. */
async function renderTally() {
  const tally = document.getElementById('tally');
  const count = await getRecentReadCount(7);
  tally.textContent =
    count === 0
      ? '📚 No articles read this week yet. Make this the first.'
      : `📚 You chose reading over scrolling ${count} ${count === 1 ? 'time' : 'times'} this week.`;
  tally.hidden = false;
}

/** Headline that names what the user already got today. */
function renderHeadline(domain, sites) {
  const minutes = sites?.[domain]?.limitMinutes;
  if (!domain || !(minutes > 0)) return;
  document.getElementById('headline').textContent =
    `You've had your ${minutes} ${minutes === 1 ? 'minute' : 'minutes'} for today.`;
}

/** Wires the block page: domain label first, cards second (best effort). */
async function init() {
  const domain = new URLSearchParams(window.location.search).get('domain');
  if (domain) document.getElementById('domain').textContent = domain;

  const [deck, { feedCards, topics, sites }] = await Promise.all([
    loadDeck(),
    loadPrefsAndFeed(),
  ]);
  renderHeadline(domain, sites);
  const allCards = [...(deck?.cards ?? []), ...feedCards];
  if (allCards.length === 0) return; // static message stands alone

  const pool = cardsForTopics(allCards, topics);
  const anotherBtn = document.getElementById('another');
  const notForMeBtn = document.getElementById('not-for-me');
  if (pool.length < 2) {
    anotherBtn.hidden = true;
    notForMeBtn.hidden = true;
  }

  const shuffle = async () => {
    const cards = await rotateCards(pool, 1 + ALTERNATIVES);
    if (cards.length > 0) {
      shown = cards;
      render();
    }
  };

  // 👍 is implicit: opening the article is the positive signal. A plain
  // click opens it in this tab (the user's attention is already here);
  // the feedback write gets a short head start before we navigate.
  document.getElementById('card-link').addEventListener('click', (event) => {
    const card = shown[0];
    const feedback = recordFeedback(card, 'like');
    const plainClick =
      event.button === 0 &&
      !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
    if (!plainClick || !card) return; // new tab/window: browser handles it
    event.preventDefault();
    const go = () => window.location.assign(card.url);
    Promise.race([
      feedback,
      new Promise((resolve) => setTimeout(resolve, FEEDBACK_WAIT_MS)),
    ]).then(go, go);
  });

  // 👎 is explicit: exclude the card and demote its topic, then promote
  // the next alternative and top the list back up.
  notForMeBtn.addEventListener('click', async () => {
    const [disliked, ...rest] = shown;
    await recordFeedback(disliked, 'dislike');
    const shownIds = new Set(shown.map((c) => c.id));
    const fresh = await rotateCards(
      pool.filter((c) => !shownIds.has(c.id)),
      1 + ALTERNATIVES - rest.length,
    );
    shown = [...rest, ...fresh];
    if (shown.length === 0) shown = [disliked]; // never leave it empty
    render();
  });
  anotherBtn.addEventListener('click', () => void shuffle());

  await shuffle();
  await renderTally().catch(() => {});
}

init().catch(() => {
  // A card bug must never blank the page; the static message is already
  // rendered, so just keep the reading section hidden.
  if (readsSection) readsSection.hidden = true;
});
