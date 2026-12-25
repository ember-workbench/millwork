// The JSON Schema reader (2020-12 and draft-07). It writes the contract IR (ADR 0014) with the
// shared schema walker. It loads the file graph before the walk. A JSON Schema has no operations.
import is from '@sindresorhus/is'

import { ContractError, type Contract, type Source } from '../ir.js'
import { pascal } from '../names.js'
import { FileGraph, graphResolver, type ReadFile } from './file-graph.js'
import { SchemaWalker, type Schema } from './schema.js'

/** The options of `readJsonSchema`. */
export interface JsonSchemaOptions {
  /** Reads a file that a relative `$ref` names, by its path from the config directory. */
  readonly read: ReadFile
  /** The path of the root file from the config directory. The default is the file name. */
  readonly path?: string
  /** Gets each warning. */
  readonly warn?: (message: string) => void
  /** Keeps the parts that the IR has no form for (see `WalkerOptions`). */
  readonly keepSchemas?: boolean
  /** The keywords that each target of the run can use: they give no warning. */
  readonly held?: readonly string[]
}

/** A JSON Schema dialect that the reader accepts. */
export type Dialect = '2020-12' | 'draft-07'

const DIALECTS: ReadonlyArray<readonly [Dialect, RegExp]> = [
  ['2020-12', /^https?:\/\/json-schema\.org\/draft\/2020-12\/schema#?$/],
  ['draft-07', /^https?:\/\/json-schema\.org\/draft-07\/schema#?$/],
]

/** The definitions prefix of each dialect. */
const PREFIX: Readonly<Record<Dialect, string>> = {
  '2020-12': '#/$defs/',
  'draft-07': '#/definitions/',
}

/** The dialect of a document. With no `$schema`, it is 2020-12. */
export function dialectOf(document: Schema, file: string): Dialect {
  const uri = document['$schema']
  if (is.undefined(uri)) return '2020-12'
  const match = DIALECTS.find(([, pattern]) => is.string(uri) && pattern.test(uri))
  if (!match) {
    throw new ContractError('only JSON Schema 2020-12 and draft-07 are supported', {
      file,
      pointer: '/$schema',
    })
  }
  return match[0]
}

/** The name of the root schema: `x-millwork-name`, then `title`, then the file name. */
export function rootName(document: Schema, file: string): string {
  const name = document['x-millwork-name'] ?? document['title']
  const stem = file.slice(file.lastIndexOf('/') + 1).split('.')[0] ?? file
  return pascal(is.string(name) ? name : stem)
}

/** `true` when the root schema gives a named type: an object, an enum or a union. */
function hasRootType(document: Schema): boolean {
  return (
    is.plainObject(document['properties']) ||
    is.array(document['allOf']) ||
    is.array(document['enum']) ||
    is.array(document['oneOf']) ||
    is.array(document['anyOf'])
  )
}

/** Loads the file graph of a JSON Schema: the root file and each file that it refs. */
export function loadJsonSchemaGraph(
  text: string,
  file: string,
  options: JsonSchemaOptions,
): Promise<FileGraph> {
  return FileGraph.load(text, options.path ?? file, options.read)
}

/** Reads the root schema as a named type. It cannot have the name of a definition. */
function readRoot(walker: SchemaWalker, document: Schema, prefix: string, at: Source): void {
  const name = rootName(document, at.file)
  if (walker.types.has(name)) {
    throw new ContractError(
      `the root schema and ${prefix}${name} have the same name ${name}; give the root schema an "x-millwork-name"`,
      at,
    )
  }
  walker.readNamed(name, document, at)
  if (!walker.types.has(name) && (is.array(document['oneOf']) || is.array(document['anyOf']))) {
    throw new ContractError(
      `${name}: a oneOf or anyOf needs a discriminator; or mark it "x-millwork: codec:<name>"`,
      at,
    )
  }
}

/**
 * Reads a JSON Schema document and each file that a relative `$ref` names. The result is not
 * classified yet.
 */
export async function readJsonSchema(
  text: string,
  file: string,
  options: JsonSchemaOptions,
): Promise<Contract> {
  const graph = await loadJsonSchemaGraph(text, file, options)
  const document = graph.documents.get(graph.root)!
  const dialect = dialectOf(document, file)
  const prefix = PREFIX[dialect]
  // A file with no `$schema` has the dialect of the root file.
  const prefixOf = (path: string): string => {
    const other = graph.documents.get(path)
    return other && !is.undefined(other['$schema']) ? PREFIX[dialectOf(other, path)] : prefix
  }
  const walker = new SchemaWalker(graphResolver(graph, prefixOf, rootName), {
    refSiblings: dialect !== 'draft-07',
    inferDiscriminator: true,
    definitionNames: true,
    keepSchemas: options.keepSchemas,
  })
  for (const message of graph.warnings(options.held)) options.warn?.(message)
  walker.readDefinitions()
  const name = rootName(document, file)
  if (hasRootType(document)) readRoot(walker, document, prefix, { file, pointer: '' })
  return {
    kind: 'json-schema',
    title: is.string(document['title']) ? document['title'] : name,
    types: walker.types,
    operations: [],
    document,
    file,
  }
}
