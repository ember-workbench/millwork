// The OpenAPI 3.0 and 3.1 reader. It writes the contract IR (ADR 0014). The shared schema walker
// reads the schemas; this reader adds the operations.
import is from '@sindresorhus/is'

import { ContractError, type Contract, type Operation, type Source } from '../ir.js'
import { camel, pascal } from '../names.js'
import { child, localResolver, parseDocument, SchemaWalker, type Schema } from './schema.js'

export { parseDocument, type Schema } from './schema.js'

const SCHEMA_PREFIX = '#/components/schemas/'
const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const

/** A path parameter as a name that a route pattern and generated code can use: `order-id` is `orderId`. */
function paramName(name: string): string {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : camel(name)
}

/** The state of one read. */
export class OpenApiReader extends SchemaWalker {
  readonly operations: Operation[] = []

  constructor(
    readonly document: Schema,
    file: string,
  ) {
    super(localResolver(document, file, SCHEMA_PREFIX))
  }

  readAll(): void {
    this.readDefinitions()
    this.readOperations()
  }

  /** A request body or a response, or the one that its `$ref` names. */
  target(node: unknown, at: Source): Schema | undefined {
    if (!is.plainObject(node)) return undefined
    const { $ref: ref } = node as Schema
    return is.string(ref) ? this.resolve(ref, at).schema : (node as Schema)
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
        if (!is.plainObject(op)) continue
        const pointer = `/paths/${path.replaceAll('~', '~0').replaceAll('/', '~1')}/${method}`
        const id = is.string(op['operationId']) ? op['operationId'] : `${method}${pascal(path)}`
        const tags = op['tags']
        const group = is.array(tags) && is.string(tags[0]) ? tags[0] : (path.split('/')[1] ?? 'api')
        const at = this.source(pointer)
        const params = [...path.matchAll(/\{([^}]+)\}/g)].map(match => paramName(match[1]!))
        const body = this.jsonContent(this.target(op['requestBody'], at)?.['content'])
        const responses = (op['responses'] as Record<string, Schema> | undefined) ?? {}
        const [status, response] = Object.entries(responses).find(([code]) =>
          /^2\d\d$/.test(code),
        ) ?? ['200', {}]
        const responseSchema = this.jsonContent(this.target(response, at)?.['content'])
        this.operations.push({
          id,
          method: method.toUpperCase() as Operation['method'],
          path: path.replace(/\{([^}]+)\}/g, (_, name: string) => `:${paramName(name)}`),
          group,
          params,
          status: Number(status),
          ...(body
            ? { requestBody: this.typeOf(body, pascal(id), 'body', child(at, '/requestBody')) }
            : {}),
          ...(responseSchema
            ? {
                response: this.typeOf(
                  responseSchema,
                  pascal(id),
                  'response',
                  child(at, `/responses/${status}`),
                ),
              }
            : {}),
          source: at,
        })
      }
    }
  }
}

/** Reads an OpenAPI 3.0 or 3.1 document. The result is not classified yet. */
export function readOpenApi(text: string, file: string): Contract {
  const document = parseDocument(text, file)
  const version = document['openapi']
  if (!is.string(version) || !/^3\.[01]\./.test(version)) {
    throw new ContractError('only OpenAPI 3.0 and 3.1 are supported', { file, pointer: '/openapi' })
  }
  const reader = new OpenApiReader(document, file)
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
