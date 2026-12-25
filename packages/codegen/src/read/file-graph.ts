// The file graph of a JSON Schema: the root file and each file that a relative `$ref` names.
// It loads each file before the walk, so that the walker stays synchronous (PRD DEC-3).
import { posix } from 'node:path'

import is from '@sindresorhus/is'

import { ContractError, type Source } from '../ir.js'
import {
  atPointer,
  parseDocument,
  type Definition,
  type RefResolver,
  type Schema,
} from './schema.js'

/** Reads a file by its path from the config directory. It is the `read` option of `generate`. */
export type ReadFile = (path: string) => string | Promise<string>

/** A file and a JSON pointer in it. */
export interface Location {
  /** The file, relative to the folder of the root file. */
  readonly file: string
  /** The JSON pointer in the file (`/$defs/Address`), or `''` for the root. */
  readonly pointer: string
}

/** The keywords that the IR cannot hold. The reader warns and continues (FR-10). */
const UNSUPPORTED = ['if', 'then', 'else', 'patternProperties', 'prefixItems', '$dynamicRef']
/** The keywords with a map of subschemas: the keys are names, not keywords. */
const SCHEMA_MAPS = ['properties', '$defs', 'definitions', 'patternProperties', 'dependentSchemas']
/** The keywords with one subschema. */
const SCHEMA_ONE = [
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
const SCHEMA_LISTS = ['allOf', 'anyOf', 'oneOf', 'prefixItems']

function escape(part: string): string {
  return part.replaceAll('~', '~0').replaceAll('/', '~1')
}

/** Calls `visit` on each subschema of a schema, with its pointer. */
function eachSchema(
  schema: unknown,
  pointer: string,
  visit: (schema: Schema, pointer: string) => void,
): void {
  if (!is.plainObject(schema)) return
  const node = schema as Schema
  visit(node, pointer)
  for (const key of SCHEMA_MAPS) {
    const map = node[key]
    if (!is.plainObject(map)) continue
    for (const [name, child] of Object.entries(map)) {
      eachSchema(child, `${pointer}/${escape(key)}/${escape(name)}`, visit)
    }
  }
  for (const key of SCHEMA_ONE) eachSchema(node[key], `${pointer}/${escape(key)}`, visit)
  for (const key of SCHEMA_LISTS) {
    const list = node[key]
    if (!is.array(list)) continue
    list.forEach((child, i) => eachSchema(child, `${pointer}/${escape(key)}/${i}`, visit))
  }
}

/** A percent-decoded part of a `$ref`. A bad escape stops the run. */
function decode(part: string, ref: string, at: Source): string {
  try {
    return decodeURIComponent(part)
  } catch {
    throw new ContractError(`a $ref has a bad percent escape: ${ref}`, at)
  }
}

/** The path of a `$ref` as it is, and its decoded JSON pointer. */
function splitRef(ref: string, at: Source): { path: string; pointer: string } {
  const hash = ref.indexOf('#')
  if (hash === -1) return { path: ref, pointer: '' }
  const pointer = decode(ref.slice(hash + 1), ref, at)
  if (pointer !== '' && !pointer.startsWith('/')) {
    throw new ContractError(`only JSON pointer fragments are supported, not $anchor: ${ref}`, at)
  }
  return { path: ref.slice(0, hash), pointer }
}

/** True when the path of a `$ref` (`file`, after normalize) is not in the root folder. */
function outOfFolder(path: string, file: string): boolean {
  // The default reader uses the platform's path rules: on Windows, `\` is a separator too.
  return posix.isAbsolute(path) || path.includes('\\') || file === '..' || file.startsWith('../')
}

function listOf(words: readonly string[]): string {
  const quoted = words.map(word => `"${word}"`)
  return quoted.length === 1
    ? quoted[0]!
    : `${quoted.slice(0, -1).join(', ')} and ${quoted.at(-1)!}`
}

/** The root file of a JSON Schema and each file that it refs, directly or through another file. */
export class FileGraph {
  /** Each document by its file, relative to the folder of the root file. */
  readonly documents = new Map<string, Schema>()

  private constructor(
    /** The root file name. */
    readonly root: string,
    /** The folder of the root file, as the `read` option sees it. */
    readonly folder: string,
  ) {}

  /** Loads the root file and each file that a relative `$ref` names. Each file loads one time. */
  static async load(rootText: string, sourcePath: string, read: ReadFile): Promise<FileGraph> {
    const root = posix.basename(sourcePath)
    const graph = new FileGraph(root, posix.dirname(sourcePath))
    graph.documents.set(root, parseDocument(rootText, root))
    const queue = [root]
    while (queue.length > 0) {
      const file = queue.shift()!
      for (const target of graph.refsOf(file)) {
        if (graph.documents.has(target)) continue
        const text = await read(graph.readPath(target))
        graph.documents.set(target, parseDocument(text, target))
        queue.push(target)
      }
    }
    return graph
  }

  /** The path of a file for the `read` option. */
  readPath(file: string): string {
    return this.folder === '.' ? file : posix.join(this.folder, file)
  }

  /** The `read` path of each file of the graph, for `--watch`. */
  readPaths(): string[] {
    return [...this.documents.keys()].map(file => this.readPath(file))
  }

  /** The files that the `$ref` values of one file name. It stops the run on a bad `$ref`. */
  private refsOf(file: string): string[] {
    const targets: string[] = []
    eachSchema(this.documents.get(file), '', (schema, pointer) => {
      const ref = schema['$ref']
      if (!is.string(ref)) return
      const target = this.locate(ref, { file, pointer })
      if (target.file !== file) targets.push(target.file)
    })
    return targets
  }

  /**
   * The file and the pointer of a `$ref`, relative to the file at `at`. A URL, an absolute path
   * and a path out of the root folder stop the run.
   */
  locate(ref: string, at: Source): Location {
    const { path, pointer } = splitRef(ref, at)
    if (path === '') return { file: at.file, pointer }
    if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(path)) {
      throw new ContractError(`only local and relative file $ref values are supported: ${ref}`, at)
    }
    const file = posix.normalize(posix.join(posix.dirname(at.file), decode(path, ref, at)))
    if (outOfFolder(path, file)) {
      throw new ContractError(`a $ref must stay in the folder of the source file: ${ref}`, at)
    }
    return { file, pointer }
  }

  /** One warning for each schema with keywords that the IR cannot hold (FR-10). */
  warnings(): string[] {
    const messages: string[] = []
    for (const [file, document] of this.documents) {
      eachSchema(document, '', (schema, pointer) => {
        const found = UNSUPPORTED.filter(word => !is.undefined(schema[word]))
        if (found.length === 0) return
        const verb = found.length === 1 ? 'is' : 'are'
        messages.push(
          `${file}#${pointer}: ${listOf(found)} ${verb} not supported; the field keeps its other rules`,
        )
      })
    }
    return messages
  }
}

/**
 * The resolver of a file graph. `prefixOf` gives the definitions prefix of each file
 * (`#/$defs/` or `#/definitions/`). `nameOf` gives the name of the root schema of a file.
 */
export function graphResolver(
  graph: FileGraph,
  prefixOf: (file: string) => string,
  nameOf: (document: Schema, file: string) => string,
): RefResolver {
  const document = (file: string, at: Source, ref: string): Schema => {
    const found = graph.documents.get(file)
    if (!found) throw new ContractError(`$ref not found: ${ref}`, at)
    return found
  }
  const definition = (file: string, name: string, ref: string): Definition => {
    const prefix = prefixOf(file)
    const node = atPointer(graph.documents.get(file), prefix.slice(1, -1))
    return {
      ref,
      name,
      schema: is.plainObject(node) ? ((node as Schema)[name] as Schema | undefined) : undefined,
      source: { file, pointer: `${prefix.slice(1)}${name}` },
    }
  }
  return {
    file: graph.root,
    definitions() {
      const prefix = prefixOf(graph.root)
      const node = atPointer(graph.documents.get(graph.root), prefix.slice(1, -1))
      const names = is.plainObject(node) ? Object.keys(node) : []
      return names.map(name => definition(graph.root, name, `${prefix}${name}`))
    },
    named(ref, at) {
      const { file, pointer } = graph.locate(ref, at)
      if (pointer === '' && file !== graph.root) {
        const root = document(file, at, ref)
        return { ref, name: nameOf(root, file), schema: root, source: { file, pointer: '' } }
      }
      const prefix = prefixOf(file).slice(1)
      const rest = pointer.slice(prefix.length)
      return pointer.startsWith(prefix) && rest !== '' && !rest.includes('/')
        ? definition(file, rest, ref)
        : undefined
    },
    resolve(ref, at) {
      const { file, pointer } = graph.locate(ref, at)
      if (file === graph.root && pointer === '') {
        throw new ContractError(
          `a $ref to the root schema of the source file is not supported: ${ref}`,
          at,
        )
      }
      const target = atPointer(document(file, at, ref), pointer)
      if (!is.plainObject(target)) throw new ContractError(`$ref not found: ${ref}`, at)
      return { schema: target as Schema, source: { file, pointer } }
    },
  }
}
