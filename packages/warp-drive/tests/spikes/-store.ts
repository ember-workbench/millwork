// Shared set-up for the M0 spikes: a real WarpDrive store, with no Ember app.
import { readFileSync } from 'node:fs'

import { useRecommendedStore } from '@warp-drive/core'
import type { Store, StoreSetupOptions } from '@warp-drive/core'
import { setupSignals } from '@warp-drive/core/configure'
import type { Transformation } from '@warp-drive/core/reactive'
import type { Value } from '@warp-drive/core/types/json/raw'
import type { SingleResourceDocument } from '@warp-drive/core/types/spec/json-api-raw'
import { Type } from '@warp-drive/core/types/symbols'
import { JSONAPICache } from '@warp-drive/json-api'

// A framework gives the signal hooks. WarpDrive permits no-op hooks; then it does not memoize
// with `createMemo`. The field read path does not use `createMemo` (see ADR 0002).
setupSignals(() => ({
  createSignal: () => ({}),
  consumeSignal: () => {},
  notifySignal: () => {},
  createMemo: (_object, _key, fn) => fn,
  willSyncFlushWatchers: () => false,
}))

/** The installed `@warp-drive/core` version. The floors CI job installs 5.8.0. */
export const warpDriveVersion: string = JSON.parse(
  readFileSync(
    new URL('../../node_modules/@warp-drive/core/package.json', import.meta.url),
    'utf8',
  ),
).version

// WarpDrive #11159 first shipped in 5.10.0-alpha.10.
const [major, minor] = warpDriveVersion.split('.').map(Number)
const alpha = /^5\.10\.0-alpha\.(\d+)/.exec(warpDriveVersion)
export const keepsSiblingEdits =
  (major > 5 || (major === 5 && minor >= 10)) && (alpha === null || Number(alpha[1]) >= 10)

type Options = Omit<StoreSetupOptions<JSONAPICache>, 'cache'>

/** A Polaris-mode store: `useRecommendedStore` with the JSON:API cache. */
export function polarisStore(options: Options) {
  const Store = useRecommendedStore({ cache: JSONAPICache, ...options })
  return new Store()
}

export function transformation<Raw extends Value, Hydrated>(
  name: string,
  hydrate: (raw: Raw | undefined) => Hydrated,
  serialize: (value: Hydrated) => Raw,
): Transformation<Raw, Hydrated> {
  return { [Type]: name, hydrate: raw => hydrate(raw), serialize: value => serialize(value) }
}

/** The JSON:API resource document for one record. */
export function resource(
  type: string,
  id: string,
  attributes: Record<string, Value>,
): SingleResourceDocument {
  return { data: { type, id, attributes } }
}

/** `store.push` for one resource. The spike record types have no WarpDrive type brand. */
export function push<T>(store: Store, document: SingleResourceDocument): T {
  return store.push(document) as T
}
