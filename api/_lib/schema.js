export function validateJsonSchema(schema, value, path = '$') {
  if (!schema || typeof schema !== 'object') return `Invalid schema at ${path}`;
  if (schema.enum && !schema.enum.some(item => JSON.stringify(item) === JSON.stringify(value))) {
    return `Value at ${path} is not in the allowed enum`;
  }
  if (schema.const !== undefined && JSON.stringify(schema.const) !== JSON.stringify(value)) {
    return `Value at ${path} does not match const`;
  }
  const type = schema.type;
  if (type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return `Expected object at ${path}`;
    for (const key of schema.required || []) {
      if (!Object.prototype.hasOwnProperty.call(value, key)) return `Missing required field ${path}.${key}`;
    }
    for (const [key, field] of Object.entries(schema.properties || {})) {
      if (Object.prototype.hasOwnProperty.call(value, key)) {
        const issue = validateJsonSchema(field, value[key], `${path}.${key}`);
        if (issue) return issue;
      }
    }
    if (schema.additionalProperties === false) {
      const allowed = new Set(Object.keys(schema.properties || {}));
      const extra = Object.keys(value).find(key => !allowed.has(key));
      if (extra) return `Unexpected field ${path}.${extra}`;
    }
  } else if (type === 'array') {
    if (!Array.isArray(value)) return `Expected array at ${path}`;
    if (Number.isInteger(schema.minItems) && value.length < schema.minItems) return `Too few items at ${path}`;
    if (Number.isInteger(schema.maxItems) && value.length > schema.maxItems) return `Too many items at ${path}`;
    if (schema.items) {
      for (let i = 0; i < value.length; i++) {
        const issue = validateJsonSchema(schema.items, value[i], `${path}[${i}]`);
        if (issue) return issue;
      }
    }
  } else if (type === 'string') {
    if (typeof value !== 'string') return `Expected string at ${path}`;
    if (Number.isInteger(schema.minLength) && value.length < schema.minLength) return `String too short at ${path}`;
    if (Number.isInteger(schema.maxLength) && value.length > schema.maxLength) return `String too long at ${path}`;
    if (schema.pattern && !(new RegExp(schema.pattern)).test(value)) return `String pattern mismatch at ${path}`;
  } else if (type === 'integer') {
    if (!Number.isInteger(value)) return `Expected integer at ${path}`;
  } else if (type === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) return `Expected number at ${path}`;
  } else if (type === 'boolean') {
    if (typeof value !== 'boolean') return `Expected boolean at ${path}`;
  } else if (type === 'null') {
    if (value !== null) return `Expected null at ${path}`;
  }
  if ((type === 'number' || type === 'integer') && Number.isFinite(value)) {
    if (Number.isFinite(schema.minimum) && value < schema.minimum) return `Value below minimum at ${path}`;
    if (Number.isFinite(schema.maximum) && value > schema.maximum) return `Value above maximum at ${path}`;
  }
  return null;
}
