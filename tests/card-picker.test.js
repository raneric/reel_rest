import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  pickSeveral,
  countRecentReads,
  localDateKey,
} from '../src/blocked/card-picker.js';
import { readingMinutes, parseFeed } from '../src/background/card-feed.js';

const deck = ['a', 'b', 'c', 'd'].map((id) => ({ id, topic: 'ai', title: id, url: `https://x/${id}` }));
/** Deterministic rng that always picks the first candidate. */
const first = () => 0;

describe('pickSeveral', () => {
  test('returns distinct cards and records them as seen', () => {
    const { cards, nextSeen } = pickSeveral(deck, [], 3, { rng: first });
    assert.deepEqual(cards.map((c) => c.id), ['a', 'b', 'c']);
    assert.deepEqual(nextSeen, ['a', 'b', 'c']);
  });

  test('prefers unseen cards, then wraps without repeating on one screen', () => {
    const { cards, nextSeen } = pickSeveral(deck, ['a', 'b', 'c'], 3, { rng: first });
    assert.deepEqual(cards.map((c) => c.id), ['d', 'a', 'b']);
    assert.equal(new Set(cards.map((c) => c.id)).size, 3);
    // After the wrap the seen-list restarts but keeps this screen's cards.
    assert.deepEqual(nextSeen.sort(), ['a', 'b', 'd']);
  });

  test('skips disliked cards and stops when the deck is too small', () => {
    const { cards } = pickSeveral(deck, [], 5, { rng: first, excludedIds: ['a'] });
    assert.deepEqual(cards.map((c) => c.id).slice(0, 3), ['b', 'c', 'd']);
    assert.ok(cards.length <= deck.length);
  });

  test('empty deck gives nothing', () => {
    assert.deepEqual(pickSeveral([], [], 3).cards, []);
  });
});

describe('countRecentReads', () => {
  const now = new Date(2026, 11, 17, 10, 0);
  test('counts reads in the last N days, today included', () => {
    const log = ['2026-12-01', '2026-12-10', '2026-12-11', '2026-12-17', '2026-12-17'];
    assert.equal(countRecentReads(log, 7, now), 3);
    assert.equal(countRecentReads(log, 1, now), 2);
  });
  test('tolerates a missing or malformed log', () => {
    assert.equal(countRecentReads(undefined, 7, now), 0);
    assert.equal(countRecentReads([null, 5], 7, now), 0);
  });
  test('localDateKey pads month and day', () => {
    assert.equal(localDateKey(new Date(2026, 0, 5)), '2026-01-05');
  });
});

describe('readingMinutes', () => {
  test('estimates minutes from the article body', () => {
    const body = `<p>${'word '.repeat(1150)}</p>`;
    assert.equal(readingMinutes(body), 5);
  });
  test('undefined for missing or teaser-length bodies', () => {
    assert.equal(readingMinutes(''), undefined);
    assert.equal(readingMinutes('<p>short teaser</p>'), undefined);
  });
  test('parseFeed attaches minutes from content:encoded', () => {
    const xml = `<rss><channel><item><title>T</title><link>https://medium.com/p/1?source=rss</link>
      <dc:creator>A</dc:creator><content:encoded><![CDATA[<p>${'w '.repeat(460)}</p>]]></content:encoded>
      </item></channel></rss>`;
    const [card] = parseFeed(xml, 'ai');
    assert.equal(card.minutes, 2);
    assert.equal(card.url, 'https://medium.com/p/1');
  });
});
