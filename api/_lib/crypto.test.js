import test from 'node:test';
import assert from 'node:assert/strict';
import { newApiKey, hashKey, encryptSecret, decryptSecret } from './crypto.js';

test('API keys use sk_live_ plus exactly 48 hex characters and are hashable', () => {
  const a = newApiKey();
  const b = newApiKey();
  assert.match(a.secret, /^sk_live_[a-f0-9]{48}$/);
  assert.equal(a.hash, hashKey(a.secret));
  assert.equal(a.prefix, a.secret.slice(0, 16));
  assert.notEqual(a.hash, b.hash);
});

test('provider credentials round-trip with authenticated encryption', () => {
  process.env.MASTER_ENCRYPTION_KEY = '0123456789abcdef'.repeat(4);
  const secret = 'provider-secret-example';
  const encrypted = encryptSecret(secret);
  assert.notEqual(encrypted, secret);
  assert.equal(decryptSecret(encrypted), secret);
  assert.throws(() => decryptSecret(encrypted.slice(0, -4) + 'AAAA'));
});
