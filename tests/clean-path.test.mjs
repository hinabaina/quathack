import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanPath } from '../src/lib/cleanPath.js';

test('cleanPath removes messenger noise from a pasted link', () => {
  assert.equal(cleanPath('/cabinet%C2%A0'), '/cabinet'); // no-break space
  assert.equal(cleanPath('/cabinet%E2%80%8B'), '/cabinet'); // zero-width space
  assert.equal(cleanPath('/cabinet%20'), '/cabinet');
  assert.equal(cleanPath('/cabinet.'), '/cabinet');
  assert.equal(cleanPath('/cabinet).'), '/cabinet');
  assert.equal(cleanPath('/cabinet%C2%BB'), '/cabinet'); // »
  assert.equal(cleanPath('/%D1%81abinet'), '/cabinet'); // Cyrillic "с"
  assert.equal(cleanPath('/l%D0%BEgin'), '/login'); // Cyrillic "о"
  assert.equal(cleanPath('/%E2%80%8B'), '/');
});

test('cleanPath leaves real and unknown paths alone, so the 404 page cannot loop', () => {
  for (const p of ['/cabinet', '/teams/3f2a6c1e-0000-4000-8000-000000000000', '/registration', '/%D0%B6', '/%E0%A4%A', '/a%2Fb']) {
    assert.equal(cleanPath(p), p);
  }
  // A cleaned path is already clean.
  for (const p of ['/cabinet%C2%A0', '/%D1%81abinet).']) {
    const once = cleanPath(p);
    assert.equal(cleanPath(once), once);
  }
});
