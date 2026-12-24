// The GraphQL reader: SDL or an introspection result. It writes the contract IR (ADR 0014).
import is from '@sindresorhus/is'
import {
  buildClientSchema,
  buildSchema,
  isEnumType,
  isInputObjectType,
  isInterfaceType,
  isListType,
  isNonNullType,
  isObjectType,
  isScalarType,
  isUnionType,
  printSchema,
  type GraphQLEnumType,
  type GraphQLField,
  type GraphQLInputField,
  type GraphQLInputObjectType,
  type GraphQLInterfaceType,
  type GraphQLNamedType,
  type GraphQLObjectType,
  type GraphQLSchema,
  type GraphQLType,
  type GraphQLUnionType,
  type IntrospectionQuery,
} from 'graphql'

import { codecRef, type Config } from '../config.js'
import {
  ContractError,
  enumMembers,
  type Contract,
  type EnumType,
  type Field,
  type NamedType,
  type ObjectKind,
  type ObjectType,
  type Operation,
  type TypeRef,
  type UnionType,
} from '../ir.js'
import { pascal } from '../names.js'

const BUILT_IN: Readonly<Record<string, 'string' | 'integer' | 'number' | 'boolean'>> = {
  String: 'string',
  ID: 'string',
  Int: 'integer',
  Float: 'number',
  Boolean: 'boolean',
}
const MARKS: ReadonlySet<string> = new Set(['entity', 'shape', 'value'])

function parseSchema(text: string, file: string): GraphQLSchema {
  if (/\.json$/.test(file)) {
    const json = JSON.parse(text) as { data?: IntrospectionQuery } & IntrospectionQuery
    return buildClientSchema(json.data ?? json)
  }
  return buildSchema(text, { assumeValidSDL: false })
}

/** The `@millwork(kind: ...)` mark of a type, from the SDL. */
function markOf(type: GraphQLNamedType): ObjectKind | undefined {
  const directive = type.astNode?.directives?.find(d => d.name.value === 'millwork')
  const arg = directive?.arguments?.find(a => a.name.value === 'kind')?.value
  const value = arg && 'value' in arg ? String(arg.value) : undefined
  return value && MARKS.has(value) ? (value as ObjectKind) : undefined
}

/** `true` for an object type with `id: ID!`. */
function hasId(type: GraphQLNamedType): boolean {
  const id = isObjectType(type) ? type.getFields()['id'] : undefined
  return !!id && isNonNullType(id.type) && String(id.type.ofType) === 'ID'
}

class GraphqlReader {
  readonly types = new Map<string, NamedType>()
  readonly operations: Operation[] = []

  constructor(
    readonly schema: GraphQLSchema,
    readonly file: string,
    readonly config: Pick<Config, 'scalars' | 'baseUrl'>,
  ) {}

  source(pointer: string) {
    return { file: this.file, pointer }
  }

  typeOf(type: GraphQLType, at: string): { type: TypeRef; required: boolean } {
    if (isNonNullType(type)) return { type: this.typeOf(type.ofType, at).type, required: true }
    if (isListType(type)) {
      return { type: { kind: 'array', of: this.typeOf(type.ofType, at).type }, required: false }
    }
    const named = type as GraphQLNamedType
    const leaf = isScalarType(named)
    return {
      type: leaf ? this.scalarType(named.name, at) : { kind: 'ref', name: named.name },
      required: false,
    }
  }

  /** A built-in scalar, or a custom scalar with its codec from the config. */
  scalarType(name: string, at: string): TypeRef {
    const json = BUILT_IN[name]
    if (json) return { kind: 'scalar', json }
    const mapped = this.config.scalars?.[name]
    if (!mapped) {
      throw new ContractError(
        `the custom scalar ${name} has no codec: add it to "scalars" in the config`,
        this.source(at),
      )
    }
    return { kind: 'scalar', json: 'unknown', codec: codecRef(mapped) }
  }

  field(owner: string, field: GraphQLField<unknown, unknown> | GraphQLInputField): Field {
    const { type, required } = this.typeOf(field.type, `${owner}.${field.name}`)
    return {
      name: field.name,
      type,
      optional: !required,
      nullable: !required,
      readOnly: false,
      ...(field.description ? { description: field.description } : {}),
    }
  }

  enumType(type: GraphQLEnumType): EnumType {
    const source = this.source(type.name)
    const members = type
      .getValues()
      .map(v => ({ name: pascal(v.name.toLowerCase()), value: v.name }))
    return {
      kind: 'enum',
      name: type.name,
      members: enumMembers(type.name, members, source),
      source,
      ...(type.description ? { description: type.description } : {}),
    }
  }

  unionType(type: GraphQLUnionType | GraphQLInterfaceType): UnionType {
    const members = this.schema.getPossibleTypes(type).map(t => t.name)
    return {
      kind: 'union',
      name: type.name,
      discriminator: '__typename',
      members: Object.fromEntries(members.map(m => [m, m])),
      source: this.source(type.name),
    }
  }

  objectType(type: GraphQLObjectType | GraphQLInputObjectType): ObjectType {
    const mark = markOf(type)
    return {
      kind: 'object',
      name: type.name,
      fields: Object.values(type.getFields()).map(f => this.field(type.name, f)),
      source: this.source(type.name),
      hints: {
        ...(mark ? { mark } : {}),
        ...(hasId(type) ? { entity: 'graphql' } : {}),
        ...(isInputObjectType(type) ? { input: true } : {}),
      },
      ...(type.description ? { description: type.description } : {}),
    }
  }

  /** The IR type of a named type. A scalar gives none. */
  namedType(type: GraphQLNamedType): NamedType | undefined {
    if (isEnumType(type)) return this.enumType(type)
    if (isUnionType(type) || isInterfaceType(type)) return this.unionType(type)
    return isObjectType(type) || isInputObjectType(type) ? this.objectType(type) : undefined
  }

  /** Gives each union member its `__typename`, the discriminator. */
  addTypeNames(union: UnionType): void {
    for (const member of Object.values(union.members)) {
      const object = this.types.get(member)
      if (object?.kind !== 'object' || object.fields.some(f => f.name === '__typename')) continue
      object.fields.unshift({
        name: '__typename',
        type: { kind: 'scalar', json: 'string' },
        optional: false,
        nullable: false,
        readOnly: true,
        constant: member,
      })
    }
  }

  readTypes(): void {
    const { schema } = this
    const roots = [schema.getQueryType(), schema.getMutationType(), schema.getSubscriptionType()]
    const rootNames = new Set(roots.map(type => type?.name))
    for (const type of Object.values(schema.getTypeMap())) {
      if (type.name.startsWith('__') || rootNames.has(type.name)) continue
      const named = this.namedType(type)
      if (named) this.types.set(type.name, named)
    }
    for (const type of this.types.values()) if (type.kind === 'union') this.addTypeNames(type)
  }

  readOperations(): void {
    const roots = [
      ['Query', this.schema.getQueryType()],
      ['Mutation', this.schema.getMutationType()],
    ] as const
    for (const [root, type] of roots) {
      if (!type) continue
      for (const field of Object.values(type.getFields())) {
        this.operations.push({
          id: field.name,
          method: 'POST',
          path: `${this.config.baseUrl ?? ''}/graphql`,
          group: 'graphql',
          params: field.args.map(a => a.name),
          status: 200,
          response: this.typeOf(field.type, `${root}.${field.name}`).type,
          graphql: { root, field: field.name },
          source: this.source(`${root}.${field.name}`),
        })
      }
    }
  }
}

/** The GraphQL schema of a contract: its SDL text and its argument types. */
export interface GraphqlDocument {
  readonly sdl: string
  /** The type of each argument of each root field: `order.id` gives `ID!`. */
  readonly args: Readonly<Record<string, string>>
}

/** The schema of a file. A schema that is not valid is an error of the contract. */
function schemaOf(text: string, file: string): GraphQLSchema {
  try {
    return parseSchema(text, file)
  } catch (error) {
    throw new ContractError(`the GraphQL schema is not valid: ${(error as Error).message}`, {
      file,
      pointer: '',
    })
  }
}

/** The type of each argument of each root field. */
function argsOf(schema: GraphQLSchema): Record<string, string> {
  const args: Record<string, string> = {}
  for (const type of [schema.getQueryType(), schema.getMutationType()]) {
    for (const field of Object.values(type?.getFields() ?? {})) {
      for (const arg of field.args) args[`${field.name}.${arg.name}`] = String(arg.type)
    }
  }
  return args
}

/** Reads GraphQL SDL, or an introspection result in a `.json` file. */
export function readGraphql(text: string, file: string, config: Config): Contract {
  const schema = schemaOf(text, file)
  const reader = new GraphqlReader(schema, file, config)
  reader.readTypes()
  reader.readOperations()
  const document: GraphqlDocument = {
    sdl: is.string(text) && !/\.json$/.test(file) ? text : printSchema(schema),
    args: argsOf(schema),
  }
  return {
    kind: 'graphql',
    title: file,
    types: reader.types,
    operations: reader.operations,
    document,
    file,
  }
}
