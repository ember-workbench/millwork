// The JSON Schema keywords that hold other schemas, and the ones that limit a value.
import type { Rules } from '../ir.js'

/** The keywords with a map of subschemas: the keys are names, not keywords. */
export const SCHEMA_MAPS = [
  'properties',
  '$defs',
  'definitions',
  'patternProperties',
  'dependentSchemas',
]
/** The keywords with one subschema. */
export const SCHEMA_ONE = [
  'items',
  'additionalProperties',
  'not',
  'if',
  'then',
  'else',
  'contains',
  'propertyNames',
  'unevaluatedItems',
  'unevaluatedProperties',
]
/** The keywords with a list of subschemas. */
export const SCHEMA_LISTS = ['allOf', 'anyOf', 'oneOf', 'prefixItems']

/** Each rule of a field, in the order of the output. */
export const RULE_KEYS: ReadonlyArray<keyof Rules> = [
  'minLength',
  'maxLength',
  'pattern',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'minItems',
  'maxItems',
]
/** The keywords that say what a plain value is: its type, its values and its rules. */
export const VALUE_KEYWORDS: ReadonlySet<string> = new Set([
  'type',
  'format',
  'enum',
  'const',
  ...RULE_KEYS,
])
/** The keywords of a list that go together. */
export const LIST_KEYWORDS: ReadonlySet<string> = new Set([
  'additionalItems',
  'contains',
  'items',
  'maxContains',
  'minContains',
  'prefixItems',
  'unevaluatedItems',
  'uniqueItems',
])
