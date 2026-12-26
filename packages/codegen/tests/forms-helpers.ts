// Contracts and runs for the tests of the formwright-forms target.
import type { Config } from '../src/config.js'
import { generate } from '../src/generate.js'

/** The forms module of a contract, and the warnings of the run. */
export async function forms(document: unknown, config: Partial<Config> = {}) {
  const warnings: string[] = []
  const files = await generate(
    { source: { path: 'api.json' }, targets: ['formwright-forms'], ...config },
    {
      read: () => (typeof document === 'string' ? document : JSON.stringify(document)),
      warn: message => warnings.push(message),
      format: (text: string) => text,
    },
  )
  return { text: files.get('forms.gts') ?? '', files, warnings }
}

/** An OpenAPI contract with one request body. */
export function api(
  schemas: Record<string, unknown>,
  body: unknown = { $ref: '#/components/schemas/A' },
) {
  return {
    openapi: '3.1.0',
    info: { title: 'T' },
    paths: {
      '/a': {
        post: {
          operationId: 'createA',
          requestBody: { content: { 'application/json': { schema: body } } },
        },
      },
    },
    components: { schemas },
  }
}

export const object = (
  properties: Record<string, unknown>,
  more: Record<string, unknown> = {},
) => ({ type: 'object', properties, ...more })

/** The literal of a constant of a forms module, on one line. */
export function constantOf(source: string, name: string): string | undefined {
  const [, text] =
    new RegExp(`const ${name} = ([^\\n]*[^[{(\\n]\\n|.*?\\n[}\\]])`, 's').exec(source) ?? []
  return text
    ?.replace(/\s+/g, ' ')
    .replace(/, (?=[}\]])/g, ' ')
    .trim()
}
