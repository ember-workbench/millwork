// The millwork-codegen CLI.
import { existsSync, watch, type FSWatcher } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import type { Config } from './config.js'
import { generate, readContract, sourceFiles } from './generate.js'
import { ContractError, objectsOf } from './ir.js'

/** Where the CLI writes, and where it reads the config. */
export interface CliIo {
  readonly cwd: string
  /** Gets each line of normal output. */
  readonly stdout: (line: string) => void
  /** Gets each line of error output. */
  readonly stderr: (line: string) => void
  /** Stops `--watch` when it aborts. */
  readonly signal?: AbortSignal
}

const CONFIG_FILES = [
  'millwork.config.ts',
  'millwork.config.mts',
  'millwork.config.js',
  'millwork.config.mjs',
  'millwork.config.json',
]

const HELP = `millwork-codegen: generate WarpDrive, Millwork, Real Enums, Formwright and Harnessed code
from an OpenAPI, JSON:API, GraphQL or JSON Schema contract.

Usage:
  millwork-codegen [--config <file>]           Write the files.
  millwork-codegen --check [--config <file>]   Fail when the files differ from the contract.
  millwork-codegen --watch [--config <file>]   Write the files again when the contract, or
                                               each file that a JSON Schema $ref names, changes.
  millwork-codegen explain [--config <file>]   Show how each type was classified, and why.

With no source.kind in the config, codegen reads the file and decides by its keys: openapi,
__schema (GraphQL introspection), or $schema, $defs, definitions or properties (JSON Schema).
JSON Schema can be 2020-12 or draft-07. Warnings go to stderr. A contract error gives exit
code 1.`

/** The config of a module. A TypeScript module needs a Node that strips its types. */
async function importConfig(cwd: string, file: string): Promise<Config> {
  try {
    const module = (await import(pathToFileURL(file).href)) as { default?: Config }
    if (!module.default) throw new ContractError(`${file} has no default export`)
    return module.default
  } catch (error) {
    if (file.endsWith('ts') && (error as { code?: string }).code === 'ERR_UNKNOWN_FILE_EXTENSION') {
      throw new ContractError(
        `this Node version cannot load ${relative(cwd, file)}: use Node 22.18 or later, or a millwork.config.mjs`,
      )
    }
    throw error
  }
}

/** Reads the config: the `--config` file, or the first `millwork.config.*` in `cwd`. */
export async function loadConfig(cwd: string, path?: string): Promise<Config> {
  const file = path ? resolve(cwd, path) : CONFIG_FILES.map(f => join(cwd, f)).find(existsSync)
  if (!file || !existsSync(file)) {
    throw new ContractError(
      `no millwork.config file: add ${CONFIG_FILES.join(', ')} or pass --config <file>`,
    )
  }
  if (file.endsWith('.json')) return JSON.parse(await readFile(file, 'utf8')) as Config
  return importConfig(cwd, file)
}

function option(args: readonly string[], name: string): string | undefined {
  const at = args.indexOf(name)
  if (at === -1) return undefined
  const value = args[at + 1]
  if (!value || value.startsWith('-')) throw new ContractError(`${name} needs a file`)
  return value
}

async function write(config: Config, io: CliIo): Promise<number> {
  const files = await generate(config, { cwd: io.cwd, warn: line => io.stderr(`warning: ${line}`) })
  const out = resolve(io.cwd, config.out ?? 'app/generated')
  for (const [path, text] of files) {
    const file = join(out, path)
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, text)
  }
  io.stdout(`millwork-codegen: wrote ${files.size} files to ${relative(io.cwd, out) || '.'}`)
  return 0
}

async function check(config: Config, io: CliIo): Promise<number> {
  const files = await generate(config, { cwd: io.cwd, warn: () => {} })
  const out = resolve(io.cwd, config.out ?? 'app/generated')
  const stale: string[] = []
  for (const [path, text] of files) {
    const file = join(out, path)
    const current = existsSync(file) ? await readFile(file, 'utf8') : undefined
    if (current !== text) stale.push(relative(io.cwd, file))
  }
  if (stale.length === 0) {
    io.stdout('millwork-codegen: the generated files match the contract')
    return 0
  }
  io.stderr('millwork-codegen: these files differ from the contract. Run millwork-codegen.')
  stale.forEach(file => io.stderr(`  ${file}`))
  return 1
}

async function explain(config: Config, io: CliIo): Promise<number> {
  const contract = await readContract(config, { cwd: io.cwd })
  for (const object of objectsOf(contract)) {
    io.stdout(
      `${object.name}: ${object.classified} (${object.rule}) at ${object.source.file}#${object.source.pointer}`,
    )
  }
  return 0
}

/**
 * Watches each source file: the contract, and each file of a JSON Schema file graph. A change
 * writes the files again and watches the files that a new `$ref` names. It gives the paths.
 */
async function watchSources(config: Config, io: CliIo): Promise<string[]> {
  const watchers = new Map<string, FSWatcher>()
  const update = async (): Promise<void> => {
    for (const path of await sourceFiles(config, { cwd: io.cwd })) {
      const file = resolve(io.cwd, path)
      if (watchers.has(file) || io.signal?.aborted) continue
      watchers.set(
        file,
        watch(file, { signal: io.signal }, () => {
          write(config, io)
            .then(update)
            .catch((error: unknown) => io.stderr(String((error as Error).message)))
        }),
      )
    }
  }
  await update()
  return [...watchers.keys()].map(file => relative(io.cwd, file))
}

/** Runs the command that the arguments name. */
async function command(args: readonly string[], io: CliIo): Promise<number> {
  const config = await loadConfig(io.cwd, option(args, '--config'))
  if (args[0] === 'explain') return await explain(config, io)
  if (args.includes('--check')) return await check(config, io)
  const code = await write(config, io)
  if (args.includes('--watch')) {
    const watched = await watchSources(config, io)
    io.stdout(`millwork-codegen: watching ${watched.join(', ')}`)
  }
  return code
}

/** Runs the CLI with its arguments. It gives the exit code. */
export async function run(args: readonly string[], io: CliIo): Promise<number> {
  if (args.includes('--help') || args.includes('-h')) {
    io.stdout(HELP)
    return 0
  }
  try {
    return await command(args, io)
  } catch (error) {
    if (!(error instanceof ContractError)) throw error
    io.stderr(`millwork-codegen: ${error.message}`)
    return 1
  }
}
