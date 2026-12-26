import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createAuthStorage } from '../src/lib/authStorage.js';

function browser() {
  const data = new Map(); const listeners = [];
  return {
    data,
    store: { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: (k) => data.delete(k) },
    target: { addEventListener: (_, fn) => listeners.push(fn) },
    fire: (event) => listeners.forEach((fn) => fn(event)),
  };
}

describe('session storage', () => {
  it('survives an in-app browser that erases localStorage', () => {
    const b = browser(); const s = createAuthStorage(() => b.store, b.target);
    s.setItem('session', 'one'); b.data.clear();
    assert.equal(s.getItem('session'), 'one');
    assert.equal(b.data.get('session'), 'one');
  });
  it('signing out removes both copies, also from another tab', () => {
    const b = browser(); const s = createAuthStorage(() => b.store, b.target);
    s.setItem('session', 'one'); s.removeItem('session');
    assert.equal(s.getItem('session'), null);
    s.setItem('session', 'two'); b.data.clear(); b.fire({ key: 'session', newValue: null });
    assert.equal(s.getItem('session'), null);
    s.setItem('session', 'three'); b.data.clear(); b.fire({ key: null, newValue: null });
    assert.equal(s.getItem('session'), null);
  });
  it('takes the newer value written by another tab', () => {
    const b = browser(); const s = createAuthStorage(() => b.store, b.target);
    s.setItem('session', 'old'); b.data.set('session', 'rotated');
    assert.equal(s.getItem('session'), 'rotated');
  });
  it('works when the storage is not available at all', () => {
    const s = createAuthStorage(() => { throw new Error('denied'); }, null);
    s.setItem('session', 'one');
    assert.equal(s.getItem('session'), 'one');
  });
});
