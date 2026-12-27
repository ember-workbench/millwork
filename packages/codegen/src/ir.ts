// The contract IR: one data model that each reader writes and each emitter reads (ADR 0014).

/** Where a node comes from: a file and a JSON pointer, or a GraphQL type path. */
export interface Source {
  readonly file: string
  readonly pointer: string
}

/** The kind of a contract source. */
export type SourceKind = 'openapi' | 'jsonapi' | 'graphql' | 'json-schema'

/** What an object becomes (ADR 0015). */
export type ObjectKind = 'entity' | 'shape' | 'value'

/** The Millwork codec of a leaf: its registered name and its options. */
export interface CodecRef {
  readonly name: string
  readonly options?: Readonly<Record<string, unknown>>
}

/** A JSON leaf. `codec` is set when a Millwork codec reads it. */
export interface ScalarType {
  readonly kind: 'scalar'
  readonly json: 'string' | 'number' | 'integer' | 'boolean' | 'unknown'
  readonly codec?: CodecRef
  /** The first value of an `enum` with no text and no `type`. The mocks use it. */
  readonly sample?: number | boolean
  /** The JSON Schema of the raw value, with no `$ref`. Set for the `formwright-forms` target only. */
  readonly schema?: Readonly<Record<string, unknown>>
}

/** A reference to a named object, enum or union. */
export interface RefType {
  readonly kind: 'ref'
  readonly name: string
}

/** A list. */
export interface ArrayType {
  readonly kind: 'array'
  readonly of: TypeRef
}

/** The type of a field: a leaf, a named type or a list. */
export type TypeRef = ScalarType | RefType | ArrayType

/** The JSON Schema rules of a field. The same names as Millwork `FieldRules`. */
export interface Rules {
  minLength?: number
  maxLength?: number
  pattern?: string
  minimum?: number
  maximum?: number
  exclusiveMinimum?: number
  exclusiveMaximum?: number
  multipleOf?: number
  minItems?: number
  maxItems?: number
}

/** A link from an entity to an entity. */
export interface Relation {
  readonly kind: 'belongsTo' | 'hasMany'
  /** The target object name. */
  readonly target: string
  /** The field on the target that links back, or `null`. */
  inverse: string | null
}

/** The allowed values of a property or of the items of a list, from `enum` and `const`. */
export interface Allowed {
  /** Each value that the contract accepts, with its JSON type. `null` can be one of them. */
  readonly values: readonly unknown[]
  /** The names that `x-enum-varnames` gives to the values. */
  readonly names: ReadonlyMap<unknown, string>
  /** `true` when a `const` gives the value. */
  readonly constant: boolean
}

/** What all the schemas of one value say of it: the strictest rule of each part. */
export interface MergedRules {
  /** The JSON type of a leaf, when the parts have one in common. */
  readonly json?: Exclude<ScalarType['json'], 'unknown'>
  readonly rules: Rules
  /** The rules that do not fit in `rules`, such as a second `pattern`. Each one also counts. */
  readonly more: readonly Rules[]
  /** Each `format` that the validator of a form checks. */
  readonly formats: readonly string[]
  /** The rules that a form does not check, such as `not`. */
  readonly unchecked: readonly string[]
  /** `false` when no value can pass each part. */
  readonly isPossible: boolean
}

/** What only a form needs to know of a field. The other targets do not read it. */
export interface FormFacts {
  /** `true` when the contract accepts `null`, also behind a `$ref` or in an `allOf`. */
  readonly nullable: boolean
  readonly allowed?: Allowed
  /** The allowed values of the items of a list. */
  readonly allowedItems?: Allowed
  /**
   * The rules of a value with more than one schema: behind a `$ref`, in an `allOf`, or in the
   * option of an `anyOf`. Not set for one schema: `rules` of the field has its rules. It is set
   * when that schema has a `pattern` that JavaScript cannot read.
   */
  readonly merged?: MergedRules
}

/** One field of an object. */
export interface Field {
  readonly name: string
  readonly type: TypeRef
  readonly optional: boolean
  readonly nullable: boolean
  readonly readOnly: boolean
  readonly rules?: Rules
  readonly title?: string
  readonly description?: string
  readonly example?: unknown
  readonly default?: unknown
  /** Set on entity fields that link to an entity. */
  relation?: Relation
  /** A constant value (a discriminator member, for example). */
  readonly constant?: string
  /**
   * The JSON Schema of a field with logic next to its `$ref`, with each `$ref` in place. Set for
   * the `formwright-forms` target only.
   */
  readonly schema?: Readonly<Record<string, unknown>>
  /** Set for the `formwright-forms` target only. */
  readonly form?: FormFacts
}

/** What the reader knows before classification. */
export interface ObjectHints {
  /** An explicit mark: `x-millwork`, a GraphQL directive or the config. */
  mark?: ObjectKind
  /** A JSON:API resource object, a GraphQL type with `id: ID!`, or an id that a response returns. */
  entity?: 'jsonapi' | 'graphql' | 'response'
  /** The JSON:API resource type (`orders`). */
  resourceType?: string
  /** A GraphQL `input` type. */
  input?: boolean
}

/** An object: an entity, a shape or a value after classification. */
export interface ObjectType {
  readonly kind: 'object'
  readonly name: string
  readonly fields: Field[]
  readonly source: Source
  readonly description?: string
  readonly hints: ObjectHints
  /**
   * The JSON Schema logic of the object, with no `$ref`: `if`, `then` and `else`, dependent
   * properties, and a `oneOf` or an `anyOf` next to the properties. Each entry is one part of an
   * `allOf`. Set for the `formwright-forms` target only.
   */
  readonly logic?: ReadonlyArray<Readonly<Record<string, unknown>>>
  /** Set by the classifier. */
  classified?: ObjectKind
  /** The classifier rule that decided `classified`. */
  rule?: string
}

/** One member of an enum. */
export interface EnumMember {
  /** The member name in PascalCase (`Pending`). */
  readonly name: string
  /** The wire value (`pending`). */
  readonly value: string
}

/** A closed set of string values. It becomes a Real Enums class. */
export interface EnumType {
  readonly kind: 'enum'
  readonly name: string
  readonly members: readonly EnumMember[]
  readonly source: Source
  readonly description?: string
}

/** A polymorphic type: each discriminator value names an object. */
export interface UnionType {
  readonly kind: 'union'
  readonly name: string
  readonly discriminator: string
  readonly members: Readonly<Record<string, string>>
  readonly source: Source
}

/** A named type of the contract. */
export type NamedType = ObjectType | EnumType | UnionType

/** A request and its main response. Mocks and normalizers use it. */
export interface Operation {
  readonly id: string
  readonly method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  /** The path with `:param` segments (`/orders/:id`). GraphQL: the endpoint. */
  readonly path: string
  readonly group: string
  readonly params: readonly string[]
  readonly requestBody?: TypeRef
  readonly status: number
  readonly response?: TypeRef
  /** A GraphQL root field. */
  readonly graphql?: { readonly root: 'Query' | 'Mutation'; readonly field: string }
  readonly source: Source
}

/** One contract, as each reader writes it and each emitter reads it. */
export interface Contract {
  readonly kind: SourceKind
  readonly title: string
  readonly types: Map<string, NamedType>
  readonly operations: Operation[]
  /** The source document: for mock validation (OpenAPI or GraphQL SDL), or the JSON Schema. */
  readonly document: unknown
  readonly file: string
}

/** A problem in the contract. The CLI prints each one with its source. */
export class ContractError extends Error {
  constructor(
    message: string,
    readonly source?: Source,
  ) {
    super(source ? `${message} (${source.file}#${source.pointer})` : message)
    this.name = 'ContractError'
  }
}

/** The members of an enum. Two members cannot have one name: the enum class has a static for each. */
export function enumMembers(name: string, members: EnumMember[], source: Source): EnumMember[] {
  const values = new Map<string, string>()
  for (const member of members) {
    const other = values.get(member.name)
    if (other !== undefined && other !== member.value) {
      throw new ContractError(
        `the values "${other}" and "${member.value}" of the enum ${name} give the same member name ${member.name}; in OpenAPI and JSON Schema, "x-enum-varnames" gives the names`,
        source,
      )
    }
    values.set(member.name, member.value)
  }
  return members
}

export function objectsOf(contract: Contract): ObjectType[] {
  return [...contract.types.values()].filter((t): t is ObjectType => t.kind === 'object')
}

export function enumsOf(contract: Contract): EnumType[] {
  return [...contract.types.values()].filter((t): t is EnumType => t.kind === 'enum')
}

export function unionsOf(contract: Contract): UnionType[] {
  return [...contract.types.values()].filter((t): t is UnionType => t.kind === 'union')
}
