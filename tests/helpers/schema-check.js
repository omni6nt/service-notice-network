/**
 * A tiny JSON Schema checker for tests, so the project needs no dependency. It supports only
 * the keywords service-notice.schema.json uses and throws on any other, so a new keyword
 * can never be ignored by accident.
 */
const ANNOTATIONS = new Set(["$schema", "title", "description", "format"]);

const TYPES = {
  object: (v) => typeof v === "object" && v !== null && !Array.isArray(v),
  string: (v) => typeof v === "string",
  number: (v) => typeof v === "number",
  integer: (v) => Number.isInteger(v),
  boolean: (v) => typeof v === "boolean",
};

const KEYWORDS = {
  type: (v, type) => TYPES[type](v),
  const: (v, expected) => v === expected,
  enum: (v, allowed) => allowed.includes(v),
  pattern: (v, source) => typeof v !== "string" || new RegExp(source, "u").test(v),
  minimum: (v, limit) => typeof v !== "number" || v >= limit,
  maximum: (v, limit) => typeof v !== "number" || v <= limit,
  required: (v, keys) => !TYPES.object(v) || keys.every((key) => Object.hasOwn(v, key)),
  properties: (v, schemas) =>
    !TYPES.object(v) ||
    Object.entries(schemas).every(([key, sub]) => !Object.hasOwn(v, key) || matchesSchema(v[key], sub)),
};

export function matchesSchema(value, schema) {
  return Object.entries(schema).every(([keyword, argument]) => {
    if (ANNOTATIONS.has(keyword)) {
      return true;
    }
    if (!KEYWORDS[keyword]) {
      throw new Error(`Unsupported schema keyword: ${keyword}`);
    }
    return KEYWORDS[keyword](value, argument);
  });
}
