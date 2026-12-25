import is from '@sindresorhus/is'

import type { CodecRef, ObjectKind, SourceKind } from './ir.js'

/** The emitters. */
export type Target =
  'warp-drive' | 'millwork' | 'real-enums' | 'formwright' | 'harnessed' | 'formwright-forms'

/** The emitters of a config with no `targets`. `formwright-forms` is opt-in: it is not here. */
export const ALL_TARGETS: readonly Target[] = [
  'warp-drive',
  'millwork',
  'real-enums',
  'formwright',
  'harnessed',
]

/** The config of one codegen run. Put it in `millwork.config.ts` with `defineConfig`. */
export interface Config {
  /**
   * The contract. With no `kind`, codegen reads the file and decides by its keys: `openapi`,
   * `__schema` (GraphQL introspection), or `$schema`, `$defs`, `definitions` or `properties`
   * (JSON Schema). Else it uses the file name.
   */
  source: { kind?: SourceKind; path: string }
  /** The output directory. The default is `app/generated`. */
  out?: string
  /**
   * The emitters to run. The default is all of them, but not `'formwright-forms'`: that one writes
   * a Glimmer form for each input type, and the app needs `@ember-formwright/json-schema`.
   */
  targets?: Target[]
  /** The WarpDrive door (ADR 0014). The default is `'schema-record'`. */
  door?: 'schema-record' | 'legacy'
  /** The Millwork date package (`@millwork-ts/temporal`). There is no default (plan decision 11). */
  dates?: string
  /** GraphQL custom scalars: the scalar name to a codec name or a codec reference. */
  scalars?: Record<string, string | CodecRef>
  /** Replaces the codec of a field: the key is `Type.field`. */
  codecs?: Record<string, string | CodecRef>
  /** Replaces the classifier for a type (ADR 0015). */
  classify?: Record<string, ObjectKind>
  /** Uses the app's own class for a type: the type name to an import path. */
  extend?: Record<string, string>
  /** The base URL of the API, for the mocks and the request handler. The default is `''`. */
  baseUrl?: string
  /**
   * The decorator semantics of the app build. `'standard'` (the default) writes
   * `@field accessor city!: string` and `ApiHarness` classes. `'legacy'` is for Ember apps, which
   * compile legacy decorators: it writes `@field declare city: string` and `http` handlers.
   */
  decorators?: 'standard' | 'legacy'
  /** Emit `@is()` accessors on each enum class. The default is `true`. */
  enumAccessors?: boolean
}

/** Types the config of `millwork.config.ts`. */
export function defineConfig(config: Config): Config {
  return config
}

/** A codec name or reference as a reference. */
export function codecRef(input: string | CodecRef): CodecRef {
  return is.string(input) ? { name: input } : input
}
