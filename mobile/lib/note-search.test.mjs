import assert from 'node:assert/strict';
import test from 'node:test';

import { matchesNoteQuery, noteSearchText } from './note-search.mjs';

const item = {
  id: 'saved-item-1042',
  platformItemId: 'post-7788',
  sourceUrl: 'https://shared.example.com/first-link',
  canonicalUrl: 'https://example.com/posts/quieter-interface',
  annotation: 'Remember this for the garden project',
  tags: ['Ideas'],
  payload: {
    content: {
      title: 'A quieter interface',
      text: 'First line\nwith captured post text',
      description: 'A practical design reference',
      siteName: 'Example Journal',
    },
    author: { name: 'Ada Rivera', handle: '@adarivera' },
    links: [
      { type: 'article', url: 'https://journal.example.com/related-story' },
    ],
    transcript: { text: 'spoken phrase that stays out of search' },
    comments: { items: [{ text: 'comment phrase that stays out of search' }] },
  },
};

test('matches the user annotation and primary captured content', () => {
  for (const query of [
    'garden project',
    'ideas',
    'QUIETER INTERFACE',
    'captured post',
    'practical design',
    'example journal',
    'ada rivera',
    '@adarivera',
  ]) {
    assert.equal(matchesNoteQuery(item, query), true, query);
  }
});

test('normalizes whitespace and treats query characters literally', () => {
  assert.equal(matchesNoteQuery(item, 'first line with captured'), true);
  assert.equal(
    matchesNoteQuery({ annotation: 'Use [draft]*.txt' }, '[draft]*.'),
    true,
  );
});

test('matches saved item IDs, platform IDs, and every related URL', () => {
  for (const query of [
    'saved-item-1042',
    'post-7788',
    'https://shared.example.com/first-link',
    'example.com/posts/quieter-interface',
    'journal.example.com/related-story',
  ]) {
    assert.equal(matchesNoteQuery(item, query), true, query);
  }
});

test('does not search transcript or comment text', () => {
  assert.equal(matchesNoteQuery(item, 'spoken phrase'), false);
  assert.equal(matchesNoteQuery(item, 'comment phrase'), false);
});

test('an empty query matches and malformed optional fields are ignored', () => {
  assert.equal(matchesNoteQuery(null, '   '), true);
  assert.equal(
    matchesNoteQuery(
      { annotation: 42, payload: { content: null, author: { name: {} } } },
      'anything',
    ),
    false,
  );
  assert.equal(noteSearchText(null), '');
});
