/**
 * Custom learning-card topics: any Medium tag the user types in options.
 * Stored in settings.cardTopics next to the preset ids, as "tag:<slug>"
 * so a custom "design" tag can never collide with the preset "design".
 * Pure helpers, shared by the worker (feed URLs), the popup (input +
 * labels) and the block page (labels).
 */

import { TOPIC_FEEDS } from './config.js';

export const CUSTOM_TOPIC_PREFIX = 'tag:';
/** Upper bound on custom tags: each one is a feed fetch per refresh. */
export const MAX_CUSTOM_TOPICS = 10;
const MAX_SLUG_LENGTH = 50;

/**
 * Turns what the user typed into a Medium tag slug, or null if nothing
 * usable is left. Accepts "Machine Learning", "#productivity" and pasted
 * links like https://medium.com/tag/self-improvement.
 * @param {string} input
 * @returns {string|null}
 */
export function toMediumTag(input) {
  if (typeof input !== 'string') return null;
  let text = input.trim();
  const fromUrl = text.match(/medium\.com\/(?:feed\/)?tag\/([^/?#\s]+)/i);
  if (fromUrl) text = decodeURIComponent(fromUrl[1]);
  const slug = text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '') // drop accents: "café" -> "cafe"
    .replace(/^#+/, '')
    .replace(/[\s_]+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/-$/, '');
  return slug || null;
}

/** @param {string} topic */
export function isCustomTopic(topic) {
  return typeof topic === 'string' && topic.startsWith(CUSTOM_TOPIC_PREFIX);
}

/** @param {string} slug @returns {string} */
export function customTopicId(slug) {
  return CUSTOM_TOPIC_PREFIX + slug;
}

/**
 * Medium tag slug to fetch for a topic id (preset or custom), or null
 * for anything unknown or malformed.
 * @param {string} topic
 * @returns {string|null}
 */
export function feedSlugFor(topic) {
  if (Object.hasOwn(TOPIC_FEEDS, topic)) return TOPIC_FEEDS[topic];
  if (!isCustomTopic(topic)) return null;
  const slug = topic.slice(CUSTOM_TOPIC_PREFIX.length);
  return toMediumTag(slug) === slug ? slug : null;
}

/**
 * Display label for a custom topic: "tag:machine-learning" -> "Machine Learning".
 * @param {string} topic
 */
export function customTopicLabel(topic) {
  return topic
    .slice(CUSTOM_TOPIC_PREFIX.length)
    .split('-')
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(' ');
}
