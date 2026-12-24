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
  type GraphQLField,
  type GraphQLInputField,
  type GraphQLNamedType,
  type GraphQLSchema,
  type GraphQLType,
  type IntrospectionQuery,
} from 'graphql'

import { codecRef, type Config } from '../config.js'
import {
  ContractError,
  enumMembers,
  type Contract,
  type Field,
  type NamedType,
  type ObjectKind,
  type ObjectType,
  type Operation,
  type TypeRef,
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
    if (isScalarType(named)) {
      const json = BUILT_IN[named.name]
      if (json) return { type: { kind: 'scalar', json }, required: false }
      const mapped = this.config.scalars?.[named.name]
      if (!mapped) {
        throw new ContractError(
          `the custom scalar ${named.name} has no codec: add it to "scalars" in the config`,
          this.source(at),
        )
      }
      return { type: { kind: 'scalar', json: 'unknown', codec: codecRef(mapped) }, required: false }
    }
    return { type: { kind: 'ref', name: named.name }, required: false }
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

  readTypes(): void {
    const roots = new Set(
      [this.schema.getQueryType(), this.schema.getMutationType(), this.schema.getSubscriptionType()]
        .filter(t => t)
        .map(t => t!.name),
    )
    for (const type of Object.values(this.schema.getTypeMap())) {
      if (type.name.startsWith('__') || roots.has(type.name)) continue
      const pointer = type.name
      if (isEnumType(type)) {
        this.types.set(type.name, {
          kind: 'enum',
          name: type.name,
          members: enumMembers(
            type.name,
            type.getValues().map(v => ({ name: pascal(v.name.toLowerCase()), value: v.name })),
            this.source(pointer),
          ),
          source: this.source(pointer),
          ...(type.description ? { description: type.description } : {}),
        })
      } else if (isUnionType(type) || isInterfaceType(type)) {
        const members = this.schema.getPossibleTypes(type).map(t => t.name)
        this.types.set(type.name, {
          kind: 'union',
          name: type.name,
          discriminator: '__typename',
          members: Object.fromEntries(members.map(m => [m, m])),
          source: this.source(pointer),
        })
      } else if (isObjectType(type) || isInputObjectType(type)) {
        const fields = Object.values(type.getFields()).map(f => this.field(type.name, f))
        const id = isObjectType(type) ? type.getFields()['id'] : undefined
        const entity =
          id && isNonNullType(id.type) && String(id.type.ofType) === 'ID' ? 'graphql' : undefined
        const mark = markOf(type)
        const object: ObjectType = {
          kind: 'object',
          name: type.name,
          fields,
          source: this.source(pointer),
          hints: {
            ...(mark ? { mark } : {}),
            ...(entity ? { entity } : {}),
            ...(isInputObjectType(type) ? { input: true } : {}),
          },
          ...(type.description ? { description: type.description } : {}),
        }
        this.types.set(type.name, object)
      }
    }
    // Each union member carries its `__typename`, the discriminator.
    for (const type of this.types.values()) {
      if (type.kind !== 'union') continue
      for (const member of Object.values(type.members)) {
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

/** Reads GraphQL SDL, or an introspection result in a `.json` file. */
export function readGraphql(text: string, file: string, config: Config): Contract {
  let schema: GraphQLSchema
  try {
    schema = parseSchema(text, file)
  } catch (error) {
    throw new ContractError(`the GraphQL schema is not valid: ${(error as Error).message}`, {
      file,
      pointer: '',
    })
  }
  const reader = new GraphqlReader(schema, file, config)
  reader.readTypes()
  reader.readOperations()
  const args: Record<string, string> = {}
  for (const type of [schema.getQueryType(), schema.getMutationType()]) {
    for (const field of Object.values(type?.getFields() ?? {})) {
      for (const arg of field.args) args[`${field.name}.${arg.name}`] = String(arg.type)
    }
  }
  const document: GraphqlDocument = {
    sdl: is.string(text) && !/\.json$/.test(file) ? text : printSchema(schema),
    args,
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
