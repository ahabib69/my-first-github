import test from 'node:test';
import assert from 'node:assert/strict';
import { catchAllSegments } from './routes.js';

test('reads catch-all segments from Vercel query arrays', () => {
  assert.deepEqual(catchAllSegments({ query: { path: ['groq', 'chat'] }, url: '/api/gateway/groq/chat' }, 'gateway'), ['groq', 'chat']);
});
test('supports Vercel string catch-all params', () => {
  assert.deepEqual(catchAllSegments({ query: { path: 'groq/chat' }, url: '/api/gateway/groq/chat' }, 'gateway'), ['groq', 'chat']);
});
test('falls back to rewritten request URL when Vercel omits params', () => {
  assert.deepEqual(catchAllSegments({ query: {}, url: '/api/u/hello-world?x=1' }, 'u'), ['hello-world']);
});
