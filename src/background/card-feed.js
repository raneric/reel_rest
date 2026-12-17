/**
 * Keeps the learning-card feed cache fresh. Fetches Medium per-tag RSS
 * for the user's chosen topics (only on a stale TTL — no dedicated
 * alarm), parses items with regex because MV3 service workers have no
 * DOMParser, and caches to chrome.storage.local. The bundled deck in
 * src/blocked/cards.json is always the offline fallback. The block page
 * makes no requests of its own; it only loads cached cards' cover
 * images from Medium's image CDN (with no referrer).
 */

import { CARD_FEED_KEY, CARD_REFRESH_TTL_MS } from './config.js';
import { feedSlugFor } from './topic-tags.js';

const MEDIUM_FEED_BASE = 'https://medium.com/feed/tag/';
/** Bump when parseFeed gains fields, so older caches refresh right away
 * instead of waiting out the TTL (2: cover images). */
const CACHE_VERSION = 2;

/**
 * Stable feed-item id: FNV-1a 32-bit hex of the URL (sync, no DOM,
 * same spirit as SiteBlocker.ruleIdFor).
 * @param {string} url
 * @returns {string}
 */
export function feedItemId(url) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < url.length; i += 1) {
    hash ^= url.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/** Named entities beyond the XML five that show up in feed text. */
const NAMED_ENTITIES = Object.freeze({
  nbsp: ' ',
  hellip: '…',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  mdash: '—',
  ndash: '–',
  copy: '©',
  reg: '®',
  trade: '™',
  eacute: 'é',
  egrave: 'è',
  euml: 'ë',
  agrave: 'à',
  ccedil: 'ç',
  uuml: 'ü',
  ouml: 'ö',
  auml: 'ä',
  ntilde: 'ñ',
  iuml: 'ï',
  ugrave: 'ù',
  ocirc: 'ô',
  ecirc: 'ê',
  acirc: 'â',
  szlig: 'ß',
});

/**
 * Decodes XML/HTML character references (named, decimal, hex) without a
 * DOM (MV3 workers have none). Unknown names are left as-is.
 * @param {string} str
 */
export function decodeEntities(str) {
  return str.replace(
    /&(?:#x([0-9a-fA-F]+)|#([0-9]+)|([a-zA-Z][a-zA-Z0-9]*));/g,
    (match, hex, dec, name) => {
      try {
        if (hex) return String.fromCodePoint(parseInt(hex, 16));
        if (dec) return String.fromCodePoint(parseInt(dec, 10));
      } catch {
        return match; // out-of-range code point — keep the literal
      }
      return NAMED_ENTITIES[name] ?? match;
    },
  );
}

/** Decodes entities and strips tags from a feed snippet. */
export function cleanText(raw) {
  return decodeEntities(
    raw.replace(/<[^>]+>/g, ' '),
  )
    .replace(/&amp;/g, '&') // decode once more: feeds double-escape "&amp;amp;"
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/** Average adult silent-reading speed used for "N min read". */
const WORDS_PER_MINUTE = 230;

/**
 * Estimated reading time in whole minutes from an article's HTML body,
 * or undefined when there is no body to measure. Pure.
 * @param {string} html
 * @returns {number|undefined}
 */
export function readingMinutes(html) {
  if (!html) return undefined;
  const words = cleanText(html).split(' ').filter(Boolean).length;
  if (words < 50) return undefined; // a teaser, not the article
  return Math.max(1, Math.round(words / WORDS_PER_MINUTE));
}

/** Hosts Medium serves article images from. Anything else (notably its
 * 1x1 tracking pixel on medium.com/_/stat) is never shown. */
const IMAGE_HOSTS = new Set(['miro.medium.com', 'cdn-images-1.medium.com']);

/**
 * First real article image in a feed item, or undefined. Pure.
 * @param {string} block Raw <item> XML (entities still encoded)
 * @returns {string|undefined}
 */
export function extractImage(block) {
  if (!block) return undefined;
  const srcs = block.matchAll(/<img[^>]*?\ssrc=["']([^"']+)["']/gi);
  for (const [, raw] of srcs) {
    const src = decodeEntities(raw).replace(/&amp;/g, '&');
    try {
      const url = new URL(src);
      if (url.protocol === 'https:' && IMAGE_HOSTS.has(url.hostname)) {
        return url.href;
      }
    } catch {
      // Not a URL; try the next one.
    }
  }
  return undefined;
}

/** First <foo>...</foo> or <foo><![CDATA[...]]></foo> content in `block`. */
function extractTag(block, tag) {
  const match = block.match(
    new RegExp(`<${tag}>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</${tag}>`),
  );
  return match ? match[1] : '';
}

/**
 * Parses Medium tag-feed XML into learning cards. Pure and regex-based;
 * items with no usable title/link are skipped.
 * @param {string} xml Raw feed text
 * @param {string} topic Topic id to stamp on each card
 * @returns {import('./card-picker.js').LearningCard[]}
 */
export function parseFeed(xml, topic) {
  if (!xml) return [];
  const cards = [];
  for (const block of xml.split('<item>').slice(1)) {
    const title = cleanText(extractTag(block, 'title'));
    let link = extractTag(block, 'link').trim();
    if (!title || !/^https?:\/\//.test(link)) continue;
    // Strip Medium's tracking query off the permalink.
    link = link.split('?')[0];
    const source = cleanText(extractTag(block, 'dc:creator'));
    const snippet = block.match(/medium-feed-snippet">([\s\S]{0,300}?)<\/p>/);
    const blurb = snippet ? cleanText(snippet[1]).slice(0, 200) : '';
    const pubDate = extractTag(block, 'pubDate');
    const minutes = readingMinutes(extractTag(block, 'content:encoded'));
    cards.push({
      id: feedItemId(link),
      topic,
      title,
      blurb,
      url: link,
      source,
      minutes,
      image: extractImage(block),
      publishedAt: pubDate ? Date.parse(pubDate) || undefined : undefined,
    });
  }
  return cards;
}

/** @returns {Promise<{byTopic: Object, topics?: string[], fetchedAt: number, version?: number}|null>} */
async function readCache() {
  try {
    const result = await chrome.storage.local.get(CARD_FEED_KEY);
    return result[CARD_FEED_KEY] ?? null;
  } catch {
    return null;
  }
}

/**
 * Refreshes the cache when stale, or fetches just the new ones when the
 * chosen topics change (preset or custom Medium tags). Fetches only the
 * user's chosen topics, silently skipping any feed that fails (bundled
 * deck covers the gap).
 * @param {import('./repository.js').Settings} settings
 * @param {number} [now=Date.now()] Injectable for tests
 * @returns {Promise<void>}
 */
export async function maybeRefresh(settings, now = Date.now()) {
  const topics = [...new Set(settings.cardTopics ?? [])].filter(feedSlugFor);
  if (topics.length === 0) return;
  const cache = await readCache();
  const fresh =
    cache?.version === CACHE_VERSION &&
    Array.isArray(cache.topics) &&
    now - cache.fetchedAt < CARD_REFRESH_TTL_MS;
  // Within the TTL only newly chosen topics are fetched (e.g. a custom
  // tag just added in options); the rest are carried over.
  const toFetch = fresh ? topics.filter((t) => !cache.topics.includes(t)) : topics;
  const removed = fresh && cache.topics.some((t) => !topics.includes(t));
  if (toFetch.length === 0 && !removed) return;

  // Start from whatever is cached for the chosen topics, so a feed that
  // fails now keeps its older items instead of vanishing.
  const byTopic = {};
  for (const t of topics) if (cache?.byTopic?.[t]) byTopic[t] = cache.byTopic[t];
  // Topics fetched within the TTL; a failed fetch stays out so the next
  // tick retries it.
  const covered = fresh ? topics.filter((t) => cache.topics.includes(t)) : [];
  let fetched = 0;
  await Promise.all(
    toFetch.map(async (topic) => {
      const items = await fetchTopic(topic);
      if (items === null) return;
      fetched += 1;
      covered.push(topic);
      if (items.length > 0) byTopic[topic] = items;
      else delete byTopic[topic];
    }),
  );
  // Nothing fetched (offline): keep the old cache and retry next tick.
  if (toFetch.length > 0 && fetched === 0 && !removed) return;
  try {
    await chrome.storage.local.set({
      [CARD_FEED_KEY]: {
        byTopic,
        topics: covered,
        fetchedAt: fresh ? cache.fetchedAt : now,
        version: CACHE_VERSION,
      },
    });
  } catch {
    // Cache write is best-effort; nothing breaks without it.
  }
}

/**
 * Fetches and parses one topic's Medium tag feed (max 20 items).
 * @param {string} topic Preset id or custom "tag:<slug>"
 * @returns {Promise<import('./card-picker.js').LearningCard[]|null>}
 *   null when the feed couldn't be fetched at all
 */
export async function fetchTopic(topic) {
  const slug = feedSlugFor(topic);
  if (!slug) return null;
  try {
    const res = await fetch(MEDIUM_FEED_BASE + encodeURIComponent(slug));
    if (!res.ok) return res.status === 404 ? [] : null;
    return parseFeed(await res.text(), topic).slice(0, 20);
  } catch {
    return null; // offline or feed unavailable: the bundled deck covers it
  }
}

/** @returns {Promise<import('./card-picker.js').LearningCard[]>} */
export async function getCachedCards() {
  const cache = await readCache();
  if (!cache?.byTopic) return [];
  return Object.values(cache.byTopic).flat();
}
