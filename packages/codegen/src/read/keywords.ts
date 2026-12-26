// The JSON Schema keywords that hold other schemas.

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
