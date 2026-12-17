import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  toMediumTag,
  feedSlugFor,
  customTopicId,
  customTopicLabel,
  isCustomTopic,
} from '../src/background/topic-tags.js';

describe('toMediumTag', () => {
  test('slugifies what people type', () => {
    assert.equal(toMediumTag('Machine Learning'), 'machine-learning');
    assert.equal(toMediumTag('  #Stoicism '), 'stoicism');
    assert.equal(toMediumTag('self_improvement'), 'self-improvement');
    assert.equal(toMediumTag('Café  culture!!'), 'cafe-culture');
    assert.equal(toMediumTag('--a--b--'), 'a-b');
  });
  test('accepts pasted Medium tag links', () => {
    assert.equal(toMediumTag('https://medium.com/tag/productivity'), 'productivity');
    assert.equal(toMediumTag('https://medium.com/tag/web-development/recommended'), 'web-development');
    assert.equal(toMediumTag('https://medium.com/feed/tag/ux?x=1'), 'ux');
  });
  test('null when nothing usable is left', () => {
    assert.equal(toMediumTag(''), null);
    assert.equal(toMediumTag('!!!'), null);
    assert.equal(toMediumTag(undefined), null);
  });
  test('caps the length without a trailing dash', () => {
    const slug = toMediumTag('a'.repeat(49) + ' bcd');
    assert.ok(slug.length <= 50);
    assert.ok(!slug.endsWith('-'));
  });
});

describe('feedSlugFor', () => {
  test('maps presets and custom tags; rejects the rest', () => {
    assert.equal(feedSlugFor('ai'), 'artificial-intelligence');
    assert.equal(feedSlugFor(customTopicId('stoicism')), 'stoicism');
    assert.equal(feedSlugFor('tag:../../evil'), null);
    assert.equal(feedSlugFor('tag:'), null);
    assert.equal(feedSlugFor('unknown'), null);
    assert.equal(feedSlugFor('toString'), null);
  });
});

describe('custom topic labels', () => {
  test('ids and labels', () => {
    assert.equal(isCustomTopic('tag:x'), true);
    assert.equal(isCustomTopic('design'), false);
    assert.equal(customTopicLabel('tag:machine-learning'), 'Machine Learning');
  });
});

describe('maybeRefresh with custom topics', () => {
  let store;
  let fetched;
  const feed = (title) =>
    `<rss><item><title>${title}</title><link>https://medium.com/p/${title}</link></item></rss>`;

  beforeEach(() => {
    store = {};
    fetched = [];
    globalThis.chrome = {
      storage: {
        local: {
          get: async (key) => (key in store ? { [key]: store[key] } : {}),
          set: async (obj) => Object.assign(store, obj),
        },
      },
    };
    globalThis.fetch = async (url) => {
      fetched.push(url);
      const slug = url.split('/tag/')[1];
      return { ok: true, status: 200, text: async () => feed(slug) };
    };
  });

  test('fetches only a newly added tag while the cache is fresh', async () => {
    const { maybeRefresh } = await import('../src/background/card-feed.js');
    const now = 1_000_000;
    await maybeRefresh({ cardTopics: ['ai'] }, now);
    assert.deepEqual(fetched, ['https://medium.com/feed/tag/artificial-intelligence']);

    fetched = [];
    await maybeRefresh({ cardTopics: ['ai', 'tag:stoicism'] }, now + 60_000);
    assert.deepEqual(fetched, ['https://medium.com/feed/tag/stoicism']);
    assert.deepEqual(Object.keys(store.cardFeed.byTopic).sort(), ['ai', 'tag:stoicism']);
    assert.equal(store.cardFeed.byTopic['tag:stoicism'][0].topic, 'tag:stoicism');
    assert.equal(store.cardFeed.fetchedAt, now); // TTL not restarted

    fetched = [];
    await maybeRefresh({ cardTopics: ['ai', 'tag:stoicism'] }, now + 120_000);
    assert.deepEqual(fetched, []); // nothing new

    await maybeRefresh({ cardTopics: ['tag:stoicism'] }, now + 180_000);
    assert.deepEqual(fetched, []);
    assert.deepEqual(Object.keys(store.cardFeed.byTopic), ['tag:stoicism']);
  });

  test('a failed tag is retried later and older items survive', async () => {
    const { maybeRefresh } = await import('../src/background/card-feed.js');
    await maybeRefresh({ cardTopics: ['ai'] }, 0);
    globalThis.fetch = async (url) => {
      fetched.push(url);
      throw new Error('offline');
    };
    fetched = [];
    await maybeRefresh({ cardTopics: ['ai', 'tag:zen'] }, 1000);
    assert.deepEqual(fetched, ['https://medium.com/feed/tag/zen']);
    assert.ok(store.cardFeed.byTopic.ai); // untouched
    fetched = [];
    await maybeRefresh({ cardTopics: ['ai', 'tag:zen'] }, 2000);
    assert.deepEqual(fetched, ['https://medium.com/feed/tag/zen']); // retried
  });
});
