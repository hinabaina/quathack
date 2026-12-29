import assert from 'node:assert/strict';
import { test } from 'node:test';
import { visibleItems } from '../src/lib/submissionReport.js';

const silent = { id: 'demo_open', status: 'warn', code: 'demo_silent' };
const shown = (items) => visibleItems({ items }).map((item) => item.code || item.id);

test('an unreadable video length is not shown, a long video is', () => {
  assert.deepEqual(shown([
    { id: 'video_open', status: 'ok' },
    { id: 'video_length', status: 'unknown', code: 'no_length' },
  ]), ['video_open']);
  assert.deepEqual(shown([{ id: 'video_length', status: 'warn', code: 'long_video' }]), ['long_video']);
});

test('demo items are never shown', () => {
  assert.deepEqual(shown([silent, { id: 'demo_open', status: 'fail', code: 'missing' }, { id: 'repo_open', status: 'ok' }]), ['repo_open']);
});

test('no report gives no items', () => assert.deepEqual(visibleItems(null), []));
