import { mkdtempSync, readFileSync, writeFileSync, copyFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, test } from 'vitest'

import { run } from '../src/cli.js'

/** A temp app with the REST fixture and a JSON config. */
function app(): string {
  const dir = mkdtempSync(join(tmpdir(), 'millwork-codegen-'))
  copyFileSync(
    fileURLToPath(new URL('./fixtures/orders.openapi.yaml', import.meta.url)),
    join(dir, 'api.yaml'),
  )
  writeFileSync(
    join(dir, 'millwork.config.json'),
    JSON.stringify({
      source: { path: 'api.yaml' },
      out: 'generated',
      dates: '@millwork-ts/temporal',
    }),
  )
  return dir
}

function io() {
  const out: string[] = []
  const err: string[] = []
  return { out, err, stdout: (s: string) => out.push(s), stderr: (s: string) => err.push(s) }
}

describe('the CLI', () => {
  test('generate writes each file into the out directory', async () => {
    const dir = app()
    const sink = io()
    expect(await run([], { cwd: dir, ...sink })).toBe(0)
    expect(existsSync(join(dir, 'generated/structures.ts'))).toBe(true)
    expect(sink.out.join('\n')).toMatch(/wrote \d+ files to generated/)
  })

  test('--check passes when the files match, and fails with the file names when they do not', async () => {
    const dir = app()
    await run([], { cwd: dir, ...io() })
    expect(await run(['--check'], { cwd: dir, ...io() })).toBe(0)
    const file = join(dir, 'generated/enums.ts')
    writeFileSync(file, `${readFileSync(file, 'utf8')}\n// edited\n`)
    const sink = io()
    expect(await run(['--check'], { cwd: dir, ...sink })).toBe(1)
    expect(sink.err.join('\n')).toContain('enums.ts')
  })

  test('explain prints the classification rule of each object', async () => {
    const sink = io()
    expect(await run(['explain'], { cwd: app(), ...sink })).toBe(0)
    const text = sink.out.join('\n')
    expect(text).toContain('Order: entity (entity: response id)')
    expect(text).toContain('Address: shape (shape: default)')
  })

  test('--config reads a module, and an error of the module comes through', async () => {
    const dir = app()
    const config = (name: string, text: string) => {
      writeFileSync(join(dir, name), text)
      return run(['explain', '--config', name], { cwd: dir, ...io() })
    }
    expect(await config('a.mjs', "export default { source: { path: 'api.yaml' } }")).toBe(0)
    const sink = io()
    writeFileSync(join(dir, 'b.mjs'), 'export const a = 1')
    expect(await run(['--config', 'b.mjs'], { cwd: dir, ...sink })).toBe(1)
    expect(sink.err.join('\n')).toContain('b.mjs has no default export')
    await expect(config('c.mjs', "throw new Error('broken')")).rejects.toThrow('broken')
    expect(await run(['--config', 'none.json'], { cwd: dir, ...io() })).toBe(1)
  })

  test('--check names a file that is not there', async () => {
    const sink = io()
    expect(await run(['--check'], { cwd: app(), ...sink })).toBe(1)
    expect(sink.err.join('\n')).toContain('generated/structures.ts')
  })

  test('--config with no file is an error, and it writes nothing', async () => {
    const dir = app()
    for (const args of [['--config'], ['--config', '--check']]) {
      const sink = io()
      expect(await run(args, { cwd: dir, ...sink })).toBe(1)
      expect(sink.err.join('\n')).toContain('--config needs a file')
    }
    expect(existsSync(join(dir, 'generated'))).toBe(false)
  })

  test('a missing config is an error with a hint', async () => {
    const sink = io()
    const dir = mkdtempSync(join(tmpdir(), 'millwork-codegen-'))
    expect(await run([], { cwd: dir, ...sink })).toBe(1)
    expect(sink.err.join('\n')).toMatch(/no millwork\.config/)
  })

  test('--help names each source kind, and says what --watch watches', async () => {
    const sink = io()
    expect(await run(['--help'], { cwd: tmpdir(), ...sink })).toBe(0)
    const help = sink.out.join('\n')
    expect(help).toContain('OpenAPI, JSON:API, GraphQL or JSON Schema')
    expect(help).toContain('each file that a JSON Schema $ref names')
    expect(help).toContain('$schema, $defs, definitions or properties (JSON Schema)')
  })
})
