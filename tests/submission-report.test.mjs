import assert from 'node:assert/strict';
import { test } from 'node:test';
import { visibleItems } from '../src/lib/submissionReport.js';

const silent = { id: 'demo_open', status: 'warn', code: 'demo_silent' };
const shown = (items, demo_url) => visibleItems({ items }, { demo_url }).map((item) => item.code || item.id);

test('an unreadable video length is not shown, a long video is', () => {
  assert.deepEqual(shown([
    { id: 'video_open', status: 'ok' },
    { id: 'video_length', status: 'unknown', code: 'no_length' },
  ]), ['video_open']);
  assert.deepEqual(shown([{ id: 'video_length', status: 'warn', code: 'long_video' }]), ['long_video']);
});

test('a silent demo is hidden only for Streamlit', () => {
  assert.deepEqual(shown([silent], 'https://trace-lite.streamlit.app/'), []);
  assert.deepEqual(shown([silent], 'https://trace-lite.streamlit.app'), []);
  assert.deepEqual(shown([silent], 'https://example.com/?u=.streamlit.app'), ['demo_silent']);
  assert.deepEqual(shown([silent], 'https://streamlit.app.example.com/'), ['demo_silent']);
  assert.deepEqual(shown([silent], undefined), ['demo_silent']);
});

test('no report gives no items', () => assert.deepEqual(visibleItems(null, null), []));
