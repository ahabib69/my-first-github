import test from 'node:test';
import assert from 'node:assert/strict';
import { validateJsonSchema } from './schema.js';

test('validates nested JSON Schema objects, arrays and required fields', () => {
  const schema = {
    type: 'object',
    required: ['name', 'scores'],
    additionalProperties: false,
    properties: {
      name: { type: 'string', minLength: 2 },
      scores: { type: 'array', items: { type: 'number', minimum: 0 } }
    }
  };
  assert.equal(validateJsonSchema(schema, { name: 'Asad', scores: [1, 2] }), null);
  assert.match(validateJsonSchema(schema, { name: 'A', scores: [1] }), /too short/i);
  assert.match(validateJsonSchema(schema, { name: 'Asad' }), /Missing required/);
  assert.match(validateJsonSchema(schema, { name: 'Asad', scores: ['bad'] }), /Expected number/);
  assert.match(validateJsonSchema(schema, { name: 'Asad', scores: [], extra: true }), /Unexpected field/);
});
