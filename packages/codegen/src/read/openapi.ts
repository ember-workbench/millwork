// The OpenAPI 3.0 and 3.1 reader. It writes the contract IR (ADR 0014). The shared schema walker
// reads the schemas; this reader adds the operations.
import is from '@sindresorhus/is'

import { ContractError, type Contract, type Operation, type Source } from '../ir.js'
import { camel, pascal } from '../names.js'
import {
  child,
  localResolver,
  parseDocument,
  SchemaWalker,
  type Schema,
  type WalkerOptions,
} from './schema.js'

export { parseDocument, type Schema } from './schema.js'

const SCHEMA_PREFIX = '#/components/schemas/'
const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const

/** A path parameter as a name that a route pattern and generated code can use: `order-id` is `orderId`. */
function paramName(name: string): string {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : camel(name)
}

const PATH_PARAMETER = /\{([^}]+)\}/g

/** The group of an operation: its first tag, else the first part of its path. */
function groupOf(path: string, op: Schema): string {
  const tags = op['tags']
  return is.array(tags) && is.string(tags[0]) ? tags[0] : (path.split('/')[1] ?? 'api')
}

/** The first 2xx response of an operation, with its status. */
function successOf(op: Schema): [string, unknown] {
  const responses = (op['responses'] as Schema | undefined) ?? {}
  return Object.entries(responses).find(([code]) => /^2\d\d$/.test(code)) ?? ['200', {}]
}

/** The state of one read. */
export class OpenApiReader extends SchemaWalker {
  readonly operations: Operation[] = []

  constructor(
    readonly document: Schema,
    file: string,
    options: WalkerOptions = {},
  ) {
    super(localResolver(document, file, SCHEMA_PREFIX), options)
  }

  readAll(): void {
    this.readDefinitions()
    this.readOperations()
  }

  /** A request body or a response, or the one that its `$ref` names. That one can be a `$ref` too. */
  target(node: unknown, at: Source): Schema | undefined {
    if (!is.plainObject(node)) return undefined
    let schema = node as Schema
    const seen = new Set<string>()
    while (is.string(schema['$ref'])) {
      const ref = schema['$ref']
      if (seen.has(ref)) throw new ContractError(`$ref names itself: ${ref}`, at)
      seen.add(ref)
      schema = this.resolve(ref, at).schema
    }
    return schema
  }

  /** The JSON schema of the first JSON media type in a `content` map. */
  jsonContent(content: unknown): Schema | undefined {
    if (!is.plainObject(content)) return undefined
    const entry = Object.entries(content as Record<string, Schema>).find(([type]) =>
      /json/.test(type),
    )
    const schema = entry?.[1]['schema']
    return is.plainObject(schema) ? (schema as Schema) : undefined
  }

  readOperations(): void {
    const paths = (this.document['paths'] as Record<string, Schema> | undefined) ?? {}
    for (const [path, item] of Object.entries(paths)) {
      for (const method of METHODS) {
        const op = item[method] as Schema | undefined
        if (is.plainObject(op)) this.operations.push(this.readOperation(path, method, op))
      }
    }
  }

  readOperation(path: string, method: (typeof METHODS)[number], op: Schema): Operation {
    const at = this.source(`/paths/${path.replaceAll('~', '~0').replaceAll('/', '~1')}/${method}`)
    const id = is.string(op['operationId']) ? op['operationId'] : `${method}${pascal(path)}`
    const body = this.jsonContent(this.target(op['requestBody'], at)?.['content'])
    const [status, response] = successOf(op)
    const responseSchema = this.jsonContent(this.target(response, at)?.['content'])
    const typeOf = (schema: Schema, name: string, part: string) =>
      this.typeOf(schema, pascal(id), name, child(at, part))
    return {
      id,
      method: method.toUpperCase() as Operation['method'],
      path: path.replace(PATH_PARAMETER, (_, name: string) => `:${paramName(name)}`),
      group: groupOf(path, op),
      params: [...path.matchAll(PATH_PARAMETER)].map(match => paramName(match[1]!)),
      status: Number(status),
      ...(body ? { requestBody: typeOf(body, 'body', '/requestBody') } : {}),
      ...(responseSchema
        ? { response: typeOf(responseSchema, 'response', `/responses/${status}`) }
        : {}),
      source: at,
    }
  }
}

/** Reads an OpenAPI 3.0 or 3.1 document. The result is not classified yet. */
export function readOpenApi(text: string, file: string, options: WalkerOptions = {}): Contract {
  const document = parseDocument(text, file)
  const version = document['openapi']
  if (!is.string(version) || !/^3\.[01]\./.test(version)) {
    throw new ContractError('only OpenAPI 3.0 and 3.1 are supported', { file, pointer: '/openapi' })
  }
  const refRules = version.startsWith('3.1.')
  const reader = new OpenApiReader(document, file, { ...options, refRules })
  reader.readAll()
  const info = document['info'] as Schema | undefined
  return {
    kind: 'openapi',
    title: is.string(info?.['title']) ? info['title'] : 'API',
    types: reader.types,
    operations: reader.operations,
    document,
    file,
  }
}
