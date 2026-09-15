import assert from 'node:assert/strict';
import test from 'node:test';

import { matchesNoteQuery, noteSearchText } from './note-search.mjs';

const item = {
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
    transcript: { text: 'spoken phrase that stays out of search' },
    comments: { items: [{ text: 'comment phrase that stays out of search' }] },
  },
};

test('matches the user annotation and primary captured content', () => {
  for (const query of [
    'garden project',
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

test('does not search tags, transcripts, comments, or implementation data', () => {
  assert.equal(matchesNoteQuery(item, 'Ideas'), false);
  assert.equal(matchesNoteQuery(item, 'spoken phrase'), false);
  assert.equal(matchesNoteQuery(item, 'comment phrase'), false);
  assert.equal(
    matchesNoteQuery({ id: 'secret-search-id' }, 'secret-search-id'),
    false,
  );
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
