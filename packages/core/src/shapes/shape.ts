import is from '@sindresorhus/is'

import { defineCodec, parseWith, type Codec } from '../codec.js'
import { numberToParts, rescale } from '../internal.js'
import {
  codecNamed,
  registerShapes,
  shapeNamed,
  type AnyCodec,
  type NamedClass,
} from './registry.js'

// Standard decorators keep class metadata under `Symbol.metadata`. Node 22 has no such symbol,
// and tsc reads it only when it is there. esbuild and Babel fall back to this same key.
const symbols = Symbol as unknown as { metadata?: symbol }
symbols.metadata ??= Symbol.for('Symbol.metadata')
const METADATA: symbol = symbols.metadata

const FIELDS = Symbol.for('millwork.fields')
const STATE = Symbol('millwork.state')

/* ------------------------------------------------------------------------------------------ */
/* Definitions                                                                                */
/* ------------------------------------------------------------------------------------------ */

/** A shape or value class, or its registered `type` name. */
export type ShapeRef = StructuredClass | string
/** Polymorphic: each discriminator value names a class. */
export type PolymorphicMap = Readonly<Record<string, ShapeRef>>

/** One field of the JSON form. The class form makes the same object. */
export interface FieldInput {
  readonly name: string
  /** A codec, or the registered name of a codec. */
  readonly codec?: string | AnyCodec
  /** The codec options. */
  readonly options?: unknown
  /** A nested shape or value class, or a polymorphic map. */
  readonly shape?: ShapeRef | PolymorphicMap
  /** The discriminator key of a polymorphic field. The default is `$type`. */
  readonly discriminator?: string
  /** A list of shapes. */
  readonly array?: boolean
  /** The field that gives each member of a shape array its identity. */
  readonly key?: string
  /** A field that can be missing. The default is `false`. */
  readonly optional?: boolean
  /** Checks on the raw value, for validation only. See `FieldRules`. */
  readonly rules?: FieldRules
}

/**
 * Checks on the raw value of a field. They have the meaning of the JSON Schema keywords with
 * the same names. Only `shapeSchema` reads them: hydrate does not. The values are JSON, so a
 * schema from a server can give them.
 */
export interface FieldRules {
  readonly minLength?: number
  readonly maxLength?: number
  /** A regular expression source, as in JSON Schema. */
  readonly pattern?: string
  readonly minimum?: number
  readonly maximum?: number
  readonly exclusiveMinimum?: number
  readonly exclusiveMaximum?: number
  readonly multipleOf?: number
  readonly minItems?: number
  readonly maxItems?: number
}

/** One field, as the definition keeps it. */
export interface FieldDefinition extends FieldInput {
  readonly optional: boolean
}

/** The internal definition. The class form and the JSON form make the same one. */
export interface ShapeDefinition {
  readonly kind: 'shape' | 'value'
  readonly type: string
  readonly fields: readonly FieldDefinition[]
}

/** A `Shape` or `Value` subclass. */
export interface StructuredClass<T extends Structured = Structured> extends NamedClass {
  new (values?: object): T
  readonly prototype: T
}

/** A `Shape` or a `Value` instance. */
export type Structured = Shape | Value
type FieldHolder = Record<symbol, unknown>

function isCodec(input: unknown): input is AnyCodec {
  return is.object(input) && is.function((input as AnyCodec).hydrate)
}

function shapeParts(input: FieldInput): Record<string, unknown> {
  const out: Record<string, unknown> = { shape: input.shape }
  if (is.plainObject(input.shape)) out['discriminator'] = input.discriminator ?? '$type'
  if (input.array) {
    out['array'] = true
    if (!is.undefined(input.key)) out['key'] = input.key
  }
  return out
}

function normalize(input: FieldInput): FieldDefinition {
  const out: Record<string, unknown> = { name: input.name }
  if (!is.undefined(input.codec)) out['codec'] = input.codec
  if (!is.undefined(input.rules)) out['rules'] = Object.freeze({ ...input.rules })
  if (!is.undefined(input.options)) out['options'] = input.options
  if (!is.undefined(input.shape)) Object.assign(out, shapeParts(input))
  out['optional'] = input.optional ?? false
  return Object.freeze(out) as unknown as FieldDefinition
}

function addField(holder: FieldHolder, definition: FieldDefinition): void {
  if (!Object.hasOwn(holder, FIELDS)) {
    holder[FIELDS] = [...((holder[FIELDS] as FieldDefinition[] | undefined) ?? [])]
  }
  const list = holder[FIELDS] as FieldDefinition[]
  const at = list.findIndex(item => item.name === definition.name)
  if (at === -1) list.push(definition)
  else list[at] = definition
}

function fieldList(cls: StructuredClass): readonly FieldDefinition[] {
  const metadata = (cls as unknown as FieldHolder)[METADATA] as FieldHolder | undefined
  return (metadata?.[FIELDS] ??
    (cls.prototype as unknown as FieldHolder)[FIELDS] ??
    []) as readonly FieldDefinition[]
}

const fieldMaps = new WeakMap<StructuredClass, Map<string, FieldDefinition>>()

function fieldsOf(cls: StructuredClass): Map<string, FieldDefinition> {
  let map = fieldMaps.get(cls)
  if (!map) fieldMaps.set(cls, (map = new Map(fieldList(cls).map(f => [f.name, f]))))
  return map
}

function fieldOf(cls: StructuredClass, name: string): FieldDefinition {
  const definition = fieldsOf(cls).get(name)
  if (!definition) throw new TypeError(`[millwork] ${cls.type} has no field "${name}"`)
  return definition
}

/** The internal definition of a shape or value class. */
export function definitionOf(cls: StructuredClass): ShapeDefinition {
  return { kind: cls.kind, type: cls.type, fields: [...fieldList(cls)] }
}

/* ------------------------------------------------------------------------------------------ */
/* The field decorator                                                                        */
/* ------------------------------------------------------------------------------------------ */

/** What `@field(...)` takes first: a codec or its name, or a class, or a polymorphic map. */
export type FieldRef = string | AnyCodec | ShapeRef | PolymorphicMap

/** The options of `@field(...)`: the codec options, or the shape options. */
export interface FieldOptions {
  optional?: boolean
  array?: boolean
  key?: string
  discriminator?: string
  /** Checks on the raw value, for validation only. See `FieldRules`. */
  rules?: FieldRules
  [option: string]: unknown
}

/** A field decorator, for standard (`accessor`) and legacy (Ember, `declare`) decorators. */
export interface FieldDecorator {
  <This, V>(
    target: ClassAccessorDecoratorTarget<This, V>,
    context: ClassAccessorDecoratorContext<This, V>,
  ): ClassAccessorDecoratorResult<This, V>
  // Legacy: Babel defines the descriptor this gives, but TypeScript types property
  // decorators as returning void.
  (prototype: object, key: string): void
}

/** The options that have a value, or `undefined` when there are none. */
function definedOptions(options: Record<string, unknown>): Record<string, unknown> | undefined {
  for (const name of Object.keys(options)) {
    if (is.undefined(options[name])) delete options[name]
  }
  return Object.keys(options).length > 0 ? options : undefined
}

function spec(
  ref: FieldRef | undefined,
  options: FieldOptions | undefined,
): Omit<FieldInput, 'name'> {
  const { optional, array, key, discriminator, rules, ...rest } = options ?? {}
  const withRules = is.undefined(rules) ? {} : { rules }
  if (is.undefined(ref)) return { optional, ...withRules }
  if (is.string(ref) || isCodec(ref)) {
    return {
      codec: ref as string | AnyCodec,
      options: definedOptions({ array, key, discriminator, ...rest }),
      optional,
      ...withRules,
    }
  }
  return {
    shape: ref as ShapeRef | PolymorphicMap,
    array,
    key,
    discriminator,
    optional,
    ...withRules,
  }
}

function accessors(name: string) {
  return {
    get(this: Structured) {
      return readField(this, name)
    },
    set(this: Structured, next: unknown) {
      writeField(this, name, next)
    },
  }
}

function decorate(input: Omit<FieldInput, 'name'>, target: unknown, context: unknown): unknown {
  if (is.string(context)) {
    addField(target as FieldHolder, normalize({ name: context, ...input }))
    return { configurable: true, enumerable: true, ...accessors(context) }
  }
  const standard = context as ClassAccessorDecoratorContext
  if (standard.kind !== 'accessor') {
    throw new TypeError('[millwork] @field needs an accessor: `@field accessor name: Type`')
  }
  const name = String(standard.name)
  addField(standard.metadata as FieldHolder, normalize({ name, ...input }))
  return accessors(name)
}

function isDecoratorContext(input: unknown): boolean {
  return is.object(input) && is.function((input as { addInitializer?: unknown }).addInitializer)
}

/**
 * Declares a field of a shape or value class.
 *
 * - `@field accessor city!: string`: a plain JSON field.
 * - `@field('money', { wire: 'decimal' }) accessor total!: Money`: a codec field.
 * - `@field(Address) accessor shipTo!: Address`: a nested shape (or value) class.
 * - `@field(LineItem, { array: true, key: 'sku' }) accessor items!: ShapeArray<LineItem>`.
 * - `@field({ card: Card, bank: Bank }, { discriminator: '$type' })`: polymorphic.
 *
 * Ember compiles decorators with legacy semantics. There, use `declare`:
 * `@field('money') declare total: Money`.
 */
export function field<This, V>(
  target: ClassAccessorDecoratorTarget<This, V>,
  context: ClassAccessorDecoratorContext<This, V>,
): ClassAccessorDecoratorResult<This, V>
export function field(prototype: object, key: string): void
export function field(ref?: FieldRef, options?: FieldOptions): FieldDecorator
export function field(...args: unknown[]): unknown {
  if (isDecoratorContext(args[1])) return decorate({}, args[0], args[1])
  if (is.string(args[1])) return decorate({}, args[0], args[1])
  const input = spec(args[0] as FieldRef | undefined, args[1] as FieldOptions | undefined)
  return (target: unknown, context: unknown) => decorate(input, target, context)
}

/* ------------------------------------------------------------------------------------------ */
/* Specs: what each field is at run time                                                      */
/* ------------------------------------------------------------------------------------------ */

type Spec =
  | { kind: 'leaf'; codec?: AnyCodec; options?: unknown; value?: StructuredClass<Value> }
  | { kind: 'object'; cls: StructuredClass<Shape> }
  | { kind: 'poly'; map: ReadonlyMap<string, StructuredClass>; discriminator: string }
  | { kind: 'array'; of: Spec; key?: string }

const PLAIN: Spec = { kind: 'leaf' }

function resolveClass(ref: ShapeRef): StructuredClass {
  if (!is.string(ref)) return ref
  const cls = shapeNamed(ref)
  if (!cls) throw new TypeError(`[millwork] no shape or value named "${ref}": use registerShapes`)
  return cls as StructuredClass
}

function resolveCodec(ref: string | AnyCodec): AnyCodec {
  if (!is.string(ref)) return ref as AnyCodec
  const codec = codecNamed(ref)
  if (codec) return codec
  const cls = shapeNamed(ref)
  if (cls?.kind === 'value') return valueCodec(cls as StructuredClass<Value>) as AnyCodec
  throw new TypeError(`[millwork] no codec named "${ref}": use registerCodecs`)
}

function classSpec(cls: StructuredClass): Spec {
  return cls.kind === 'value'
    ? {
        kind: 'leaf',
        codec: valueCodec(cls as StructuredClass<Value>) as AnyCodec,
        value: cls as StructuredClass<Value>,
      }
    : { kind: 'object', cls: cls as StructuredClass<Shape> }
}

function polySpec(map: PolymorphicMap, discriminator: string | undefined): Spec {
  return {
    kind: 'poly',
    map: new Map(Object.entries(map).map(([key, ref]) => [key, resolveClass(ref)])),
    discriminator: discriminator ?? '$type',
  }
}

function shapeSpec(definition: Omit<FieldInput, 'name'>): Spec {
  const { shape: ref, discriminator, key } = definition
  const base = is.plainObject(ref)
    ? polySpec(ref as PolymorphicMap, discriminator)
    : classSpec(resolveClass(ref as ShapeRef))
  return definition.array ? { kind: 'array', of: base, key } : base
}

const specs = new WeakMap<object, Spec>()

/** The run-time spec of a field definition (a field of a class, or a record field). */
function specOf(definition: Omit<FieldInput, 'name'>): Spec {
  let found = specs.get(definition)
  if (found) return found
  if (!is.undefined(definition.codec)) {
    found = { kind: 'leaf', codec: resolveCodec(definition.codec), options: definition.options }
  } else {
    found = is.undefined(definition.shape) ? PLAIN : shapeSpec(definition)
  }
  specs.set(definition, found)
  return found
}

function objectSpec(cls: StructuredClass): Spec {
  return { kind: 'object', cls: cls as StructuredClass<Shape> }
}

function polyClass(spec: Spec & { kind: 'poly' }, raw: unknown): StructuredClass | undefined {
  return is.plainObject(raw) ? spec.map.get(String(raw[spec.discriminator])) : undefined
}

/** The class of a raw value that has fields: `undefined` for a leaf, a list or an unknown type. */
function rawClass(spec: Spec, raw: unknown): StructuredClass | undefined {
  if (spec.kind === 'object') return spec.cls
  return spec.kind === 'poly' ? polyClass(spec, raw) : undefined
}

/** The spec of a raw key: a key that is not a field is plain JSON. */
function childSpec(fields: Map<string, FieldDefinition> | undefined, key: string): Spec {
  const definition = fields?.get(key)
  return definition ? specOf(definition) : PLAIN
}

/* ------------------------------------------------------------------------------------------ */
/* Raw helpers: equality, diff, reconcile, restore                                            */
/* ------------------------------------------------------------------------------------------ */

/** The raw wire form of a shape or a value: a plain object with string keys. */
export type RawObject = Record<string, unknown>

function get(raw: unknown, key: string): unknown {
  return is.plainObject(raw) ? raw[key] : undefined
}

/** A copy of a raw object with one key set. An `undefined` value removes the key. */
function withKey(raw: unknown, key: string, value: unknown): RawObject {
  const next: RawObject = is.plainObject(raw) ? { ...raw } : {}
  if (is.undefined(value)) delete next[key]
  else next[key] = value
  return next
}

const bothArrays = (a: unknown, b: unknown) => is.array(a) && is.array(b)
const bothObjects = (a: unknown, b: unknown) => is.plainObject(a) && is.plainObject(b)
const allKeys = (a: RawObject, b: RawObject) => new Set([...Object.keys(a), ...Object.keys(b)])

// The equality functions and `diff` call themselves for each level of the raw value. Their
// helpers do not call them back, so a level needs no more stack than before.
function jsonEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (bothArrays(a, b)) {
    const [x, y] = [a as unknown[], b as unknown[]]
    return x.length === y.length && x.every((item, i) => jsonEqual(item, y[i]))
  }
  if (!bothObjects(a, b)) return false
  const [x, y] = [a as RawObject, b as RawObject]
  return [...allKeys(x, y)].every(key => jsonEqual(x[key], y[key]))
}

function quietHydrate(spec: Spec & { kind: 'leaf' }, raw: unknown): unknown {
  if (!spec.codec || is.nullOrUndefined(raw)) return raw
  try {
    return parseWith(spec.codec, raw, spec.options)
  } catch {
    return undefined
  }
}

/** The answer that needs no spec, or `undefined`. A missing value and `null` are equal. */
function quickEquals(a: unknown, b: unknown): boolean | undefined {
  if (a === b) return true
  const missing = is.nullOrUndefined(a)
  return missing || is.nullOrUndefined(b) ? missing === is.nullOrUndefined(b) : undefined
}

/** The class that two raw objects have, or `undefined` when they have no class in common. */
function sharedClass(spec: Spec, a: unknown, b: unknown): StructuredClass | undefined {
  const cls = rawClass(spec, a)
  return cls && cls === rawClass(spec, b) && bothObjects(a, b) ? cls : undefined
}

/** The two values of a codec field, or `undefined` when one is bad raw or there is no codec. */
function hydratedPair(spec: Spec, a: unknown, b: unknown) {
  if (spec.kind !== 'leaf' || !spec.codec) return undefined
  const x = quietHydrate(spec, a)
  const y = quietHydrate(spec, b)
  return is.undefined(x) || is.undefined(y) ? undefined : { codec: spec.codec, x, y }
}

function rawEquals(spec: Spec, a: unknown, b: unknown): boolean {
  const quick = quickEquals(a, b)
  if (!is.undefined(quick)) return quick
  if (spec.kind === 'array') {
    if (!bothArrays(a, b)) return false
    const [x, y] = [a as unknown[], b as unknown[]]
    return x.length === y.length && x.every((item, i) => rawEquals(spec.of, item, y[i]))
  }
  const cls = sharedClass(spec, a, b)
  if (cls) return objectEquals(cls, a as RawObject, b as RawObject)
  const pair = hydratedPair(spec, a, b)
  return pair ? pair.codec.equals(pair.x, pair.y) : jsonEqual(a, b)
}

function objectEquals(cls: StructuredClass, a: RawObject, b: RawObject): boolean {
  const fields = fieldsOf(cls)
  return [...allKeys(a, b)].every(key => {
    const definition = fields.get(key)
    return definition ? rawEquals(specOf(definition), a[key], b[key]) : jsonEqual(a[key], b[key])
  })
}

/**
 * Gives the remote raw value when `next` is equal to it, so a cache that compares references
 * sees no change. Otherwise it keeps the equal parts of the remote value.
 */
function reconcile(spec: Spec, next: unknown, remote: unknown): unknown {
  if (rawEquals(spec, next, remote)) return remote
  const cls = rawClass(spec, next)
  if (cls && bothObjects(next, remote)) {
    const fields = fieldsOf(cls)
    // `Object.fromEntries` keeps an own `__proto__` key as data; `out[key] = item` would set
    // the prototype of the copy.
    return Object.fromEntries(
      Object.entries(next as RawObject).map(([key, item]) => {
        const definition = fields.get(key)
        const other = (remote as RawObject)[key]
        return [key, definition ? reconcile(specOf(definition), item, other) : item]
      }),
    )
  }
  if (spec.kind === 'array' && bothArrays(next, remote)) {
    const list = next as unknown[]
    const nextKeys = memberKeys(spec, list).keys
    const remoteAt = cachedKeys(spec, remote as unknown[]).at
    return list.map((item, i) => {
      const index = remoteAt.get(nextKeys[i]!)
      return is.undefined(index) ? item : reconcile(spec.of, item, (remote as unknown[])[index])
    })
  }
  return next
}

/**
 * The key of each member: its `key` field, or its index when the array has no key. A member
 * with a missing or duplicate key uses its index too, with a NUL prefix so that it is not
 * equal to a real key. Then two members never share one node.
 */
function memberKeys(spec: Spec & { kind: 'array' }, list: readonly unknown[]): MemberKeys {
  const field = spec.key
  let keys: string[]
  if (field) {
    const values = list.map(item => get(item, field))
    const counts = new Map<string, number>()
    for (const value of values) counts.set(String(value), (counts.get(String(value)) ?? 0) + 1)
    keys = values.map((value, i) =>
      is.nullOrUndefined(value) || counts.get(String(value))! > 1 ? `\u0000${i}` : String(value),
    )
  } else {
    keys = list.map((_, i) => String(i))
  }
  return { keys, at: new Map(keys.map((key, i) => [key, i])) }
}

/** The keys of the members of a list, and the index of each key. The keys are unique. */
interface MemberKeys {
  readonly keys: readonly string[]
  readonly at: ReadonlyMap<string, number>
}

// The keys of each raw list that a Slot reads. A raw list is not changed in place: each change
// makes a copy. So one computation serves each member read, and a read stays O(1).
const keyCache = new WeakMap<readonly unknown[], { field: unknown; found: MemberKeys }>()
function cachedKeys(spec: Spec & { kind: 'array' }, list: readonly unknown[]): MemberKeys {
  const hit = keyCache.get(list)
  if (hit && hit.field === spec.key) return hit.found
  const found = memberKeys(spec, list)
  keyCache.set(list, { field: spec.key, found })
  return found
}

function indexIn(list: readonly unknown[], spec: Spec & { kind: 'array' }, key: string): number {
  return memberKeys(spec, list).at.get(key) ?? -1
}

type ArraySpec = Spec & { kind: 'array' }

/** Where a Slot keeps the nodes of one raw value. */
interface NodeRef {
  key: string
  readonly nodes: Map<string, Structured>
  readonly binding: Binding
}

/** One member of a shape array in a Slot. Its key can change; its nodes stay. */
interface MemberRef extends NodeRef {
  index: number
  /** The last raw element that the member read. */
  raw: unknown
}

/** One change between the remote raw value and the local raw value. */
export interface Change {
  /** `set` for a value, `add` and `remove` for a member of a shape array, `move` for order. */
  readonly kind: 'set' | 'add' | 'remove' | 'move'
  /** The path from the shape. A shape array member is named by its key (or its index). */
  readonly path: readonly string[]
  /** The remote value. A leaf gives its hydrated value; a shape or member gives raw JSON. */
  readonly from: unknown
  /** The local value, in the same form as `from`. */
  readonly to: unknown
}

/** The two raw lists of an array field, with the key of each member. */
interface ListPair {
  readonly remote: readonly unknown[]
  readonly local: readonly unknown[]
  readonly remoteKeys: MemberKeys
  readonly localKeys: MemberKeys
}

/** Adds a change for each member that only one of the two lists has. */
function diffMembers(lists: ListPair, path: string[], out: Change[]): void {
  const { remote, local, remoteKeys, localKeys } = lists
  remote.forEach((item, i) => {
    const key = remoteKeys.keys[i]!
    if (!localKeys.at.has(key)) {
      out.push({ kind: 'remove', path: [...path, key], from: item, to: undefined })
    }
  })
  local.forEach((item, i) => {
    const key = localKeys.keys[i]!
    if (!remoteKeys.at.has(key)) {
      out.push({ kind: 'add', path: [...path, key], from: undefined, to: item })
    }
  })
}

/** Adds one change when the members that both lists have are in a different order. */
function diffOrder({ remoteKeys, localKeys }: ListPair, path: string[], out: Change[]): void {
  const common = (keys: MemberKeys, other: MemberKeys) =>
    keys.keys.filter(key => other.at.has(key)).join('\u0000')
  if (common(remoteKeys, localKeys) !== common(localKeys, remoteKeys)) {
    out.push({ kind: 'move', path, from: [...remoteKeys.keys], to: [...localKeys.keys] })
  }
}

/** One change for a whole field. */
function setChange(spec: Spec, remote: unknown, local: unknown, path: string[]): Change {
  return spec.kind === 'leaf'
    ? { kind: 'set', path, from: quietHydrate(spec, remote), to: quietHydrate(spec, local) }
    : { kind: 'set', path, from: remote, to: local }
}

function diff(spec: Spec, remote: unknown, local: unknown, path: string[], out: Change[]): void {
  if (rawEquals(spec, remote, local)) return
  const cls = sharedClass(spec, remote, local)
  if (cls) {
    const [from, to] = [remote as RawObject, local as RawObject]
    const fields = fieldsOf(cls)
    for (const key of allKeys(from, to)) {
      diff(childSpec(fields, key), from[key], to[key], [...path, key], out)
    }
    return
  }
  if (spec.kind !== 'array' || !bothArrays(remote, local)) {
    out.push(setChange(spec, remote, local, path))
    return
  }
  const [from, to] = [remote as unknown[], local as unknown[]]
  const remoteKeys = cachedKeys(spec, from)
  const localKeys = cachedKeys(spec, to)
  const lists: ListPair = { remote: from, local: to, remoteKeys, localKeys }
  diffMembers(lists, path, out)
  to.forEach((item, i) => {
    const key = localKeys.keys[i]!
    const at = remoteKeys.at.get(key)
    if (!is.undefined(at)) diff(spec.of, from[at], item, [...path, key], out)
  })
  diffOrder(lists, path, out)
}

/** Rolls back one whole member: it comes back, it goes away, or it gets its remote value. */
function restoreMember(list: unknown[], source: unknown[], at: number, from: number): void {
  if (from === -1) {
    if (at !== -1) list.splice(at, 1)
  } else if (at === -1) {
    list.splice(Math.min(from, list.length), 0, source[from])
  } else {
    list[at] = source[from]
  }
}

function restore(spec: Spec, local: unknown, remote: unknown, path: readonly string[]): unknown {
  if (path.length === 0 || spec.kind === 'leaf') return remote
  const [segment, ...rest] = path as [string, ...string[]]
  if (spec.kind === 'array') {
    const list = is.array(local) ? [...local] : []
    const source = is.array(remote) ? remote : []
    const at = indexIn(list, spec, segment)
    const from = indexIn(source, spec, segment)
    if (rest.length === 0) restoreMember(list, source, at, from)
    else if (at !== -1) list[at] = restore(spec.of, list[at], source[from], rest)
    return list
  }
  const cls = rawClass(spec, local) ?? rawClass(spec, remote)
  const child = childSpec(cls && fieldsOf(cls), segment)
  const value = restore(child, get(local, segment), get(remote, segment), rest)
  return withKey(local, segment, value)
}

/* ------------------------------------------------------------------------------------------ */
/* Values to raw                                                                              */
/* ------------------------------------------------------------------------------------------ */

function toRawObject(cls: StructuredClass, values: object): RawObject {
  const raw: RawObject = {}
  for (const [name, definition] of fieldsOf(cls)) {
    const item = (values as RawObject)[name]
    if (!is.undefined(item)) raw[name] = toRaw(specOf(definition), item)
  }
  return raw
}

type NodeSpec = Spec & { kind: 'object' | 'poly' }

function leafRaw(spec: Spec & { kind: 'leaf' }, value: unknown): unknown {
  if (!spec.codec) return value
  return is.nullOrUndefined(value) ? null : spec.codec.serialize(value, spec.options)
}

/** `true` when the value is an instance that has its own raw value. */
function isInstance(spec: NodeSpec, value: unknown): value is Structured {
  return spec.kind === 'object'
    ? value instanceof spec.cls
    : value instanceof Shape || value instanceof Value
}

function instanceRaw(spec: NodeSpec, value: Structured): unknown {
  if (spec.kind === 'object') return rawOf(value)
  const entry = [...spec.map].find(([, cls]) => value.constructor === cls)
  if (!entry) throw new TypeError(`[millwork] ${value.constructor.name} is not in the map`)
  return { ...(rawOf(value) as RawObject), [spec.discriminator]: entry[0] }
}

/** The class to write field values with. */
function classToWrite(spec: NodeSpec, value: unknown): StructuredClass {
  if (spec.kind === 'object') {
    if (is.plainObject(value)) return spec.cls
    throw new TypeError(`[millwork] ${spec.cls.type}: cannot write ${String(value)}`)
  }
  const cls = polyClass(spec, value)
  if (!cls) throw new TypeError(`[millwork] the value has no known "${spec.discriminator}"`)
  return cls
}

function toRaw(spec: Spec, value: unknown): unknown {
  if (spec.kind === 'leaf') return leafRaw(spec, value)
  if (is.nullOrUndefined(value)) return null
  if (spec.kind === 'array') {
    if (!is.array(value)) throw new TypeError('[millwork] a shape array needs an array')
    return value.map(item => toRaw(spec.of, item))
  }
  if (isInstance(spec, value)) return instanceRaw(spec, value)
  const raw = toRawObject(classToWrite(spec, value), value as object)
  if (spec.kind === 'object') return raw
  return { ...raw, [spec.discriminator]: String((value as RawObject)[spec.discriminator]) }
}

/* ------------------------------------------------------------------------------------------ */
/* Bindings and slots                                                                         */
/* ------------------------------------------------------------------------------------------ */

/**
 * Where a shape reads and writes its raw value. A standalone shape has a local binding. The
 * WarpDrive adapter gives a binding to a record field.
 */
export interface Binding {
  /** The current (local) raw value. */
  read(): unknown
  /** The remote raw value: what the server sent. */
  remote(): unknown
  /** Replaces the raw value. */
  write(next: unknown): void
}

function localBinding(raw: unknown): Binding {
  let local = raw
  return {
    read: () => local,
    remote: () => raw,
    write: next => {
      local = next
    },
  }
}

function frozenBinding(raw: unknown, type: string): Binding {
  return {
    read: () => raw,
    remote: () => raw,
    write: () => {
      throw new TypeError(`[millwork] ${type} is a value: use with() to change it`)
    },
  }
}

class Bound {
  constructor(readonly binding: Binding) {}
}

interface NodeState {
  readonly binding: Binding
  readonly spec: Spec
  readonly slots: Map<string, Slot>
  readonly memo: Map<string, { raw: unknown; value: unknown }>
}

function state(node: object): NodeState {
  const found = (node as Record<symbol, NodeState | undefined>)[STATE]
  if (!found) throw new TypeError('[millwork] not a shape, value or shape array')
  return found
}

function setup(node: object, binding: Binding, spec: Spec): void {
  Object.defineProperty(node, STATE, {
    value: { binding, spec, slots: new Map(), memo: new Map() } satisfies NodeState,
  })
}

/** The raw JSON value of a shape, value or shape array. */
export function rawOf(node: Shape | Value | ShapeArray<Structured>): unknown {
  return state(node).binding.read()
}

/** A raw value for a `Slot` write. A binding that writes through a setter passes this. */
export class RawWrite {
  constructor(readonly raw: unknown) {}
}

/**
 * The live node of one field: a shape, a polymorphic shape or a shape array. It keeps the
 * node identity while the raw value changes. Shapes use it for their nested fields; the
 * WarpDrive adapter uses it for record fields.
 */
export class Slot {
  readonly #spec: Spec
  readonly #binding: Binding
  readonly #root: NodeRef
  readonly #refs = new Map<string, MemberRef>()
  #order: MemberRef[] = []
  readonly #values = new Map<string, { raw: unknown; value: unknown }>()
  #array: { raw: unknown; value: ShapeArray<Structured> } | undefined

  constructor(definition: Omit<FieldInput, 'name'>, binding: Binding) {
    this.#spec = specOf(definition)
    this.#binding = binding
    this.#root = { key: '', nodes: new Map(), binding }
    if (this.#spec.kind === 'leaf') {
      throw new TypeError('[millwork] a Slot holds a shape, a polymorphic shape or a shape array')
    }
  }

  /** The node for this raw value (the current raw value when there is no argument). */
  node(...given: [raw?: unknown]): unknown {
    // An explicit `undefined` is a raw value too: a field with no remote value.
    const raw = given.length > 0 ? given[0] : this.#binding.read()
    const spec = this.#spec
    if (spec.kind === 'array') {
      if (this.#array && this.#array.raw === raw) return this.#array.value
      const list = is.array(raw) ? raw : []
      const { keys } = cachedKeys(spec, list)
      const order = list.map((_, i) => this.#ref(spec, list, keys, i))
      this.#order = order
      const members = order.map((ref, i) => this.#instance(spec.of, list[i], ref))
      const value = ShapeArray.from(members) as ShapeArray<Structured>
      setup(value, this.#binding, spec)
      Object.freeze(value)
      this.#array = { raw, value }
      return value
    }
    return this.#instance(spec, raw, this.#root)
  }

  /** The raw value to write for an assigned value, reconciled with the remote raw value. */
  prepare(value: unknown): unknown {
    if (value instanceof RawWrite) return value.raw
    return reconcile(this.#spec, toRaw(this.#spec, value), this.#binding.remote())
  }

  /** The member at index `i`: an old member that follows its row, or a new member. */
  #ref(spec: ArraySpec, list: readonly unknown[], keys: readonly string[], i: number): MemberRef {
    const key = keys[i]!
    const known = this.#refs.get(key)
    if (known) return known
    const before = this.#order[i]
    if (before && this.#locate(spec, before, list) === i) return before
    // The binding runs after `ref` exists.
    const binding: Binding = {
      read: () => {
        const current = this.#binding.read()
        return is.array(current) ? current[this.#locate(spec, ref, current)] : undefined
      },
      remote: () => {
        const remote = this.#binding.remote()
        if (!is.array(remote)) return undefined
        return remote[cachedKeys(spec, remote).at.get(ref.key) ?? -1]
      },
      write: next => {
        const current = this.#binding.read()
        if (!is.array(current)) return
        const at = this.#locate(spec, ref, current)
        if (at === -1) return
        const copy = [...current]
        copy[at] = next
        // A write can change the key of the member (or make it a duplicate): the member
        // follows its row.
        const after = memberKeys(spec, copy).keys[at]!
        if (after !== ref.key) this.#rekey(ref, after)
        ref.raw = next
        this.#binding.write(reconcile(spec, copy, this.#binding.remote()))
      },
    }
    const ref: MemberRef = { key, index: i, raw: list[i], nodes: new Map(), binding }
    this.#refs.set(key, ref)
    return ref
  }

  /**
   * The index of a member in a list. When its key is gone but its row is at the same index
   * with the same content, the key changed (another member took it, so it is a duplicate
   * now): the member follows its row. A removed member gives -1.
   */
  #locate(spec: ArraySpec, ref: MemberRef, list: readonly unknown[]): number {
    const { keys, at } = cachedKeys(spec, list)
    const found = at.get(ref.key)
    if (!is.undefined(found)) {
      ref.index = found
      ref.raw = list[found]
      return found
    }
    const key = keys[ref.index]
    if (is.undefined(key) || this.#refs.has(key)) return -1
    if (!rawEquals(spec.of, ref.raw, list[ref.index])) return -1
    this.#rekey(ref, key)
    ref.raw = list[ref.index]
    return ref.index
  }

  #rekey(ref: MemberRef, key: string): void {
    if (this.#refs.get(ref.key) === ref) this.#refs.delete(ref.key)
    ref.key = key
    this.#refs.set(key, ref)
  }

  #leaf(spec: Spec & { kind: 'leaf' }, raw: unknown, key: string): unknown {
    const hit = this.#values.get(key)
    if (hit && hit.raw === raw) return hit.value
    const value = spec.codec ? spec.codec.hydrate(raw, spec.options) : raw
    this.#values.set(key, { raw, value })
    return value
  }

  #instance(spec: Spec, raw: unknown, { key, nodes, binding }: NodeRef): unknown {
    if (spec.kind === 'leaf') return this.#leaf(spec, raw, key)
    const cls = rawClass(spec, raw)
    if (!cls) return undefined
    if (cls.kind === 'value') {
      return this.#instance(classSpec(cls), raw, { key: `${key}\u0000${cls.type}`, nodes, binding })
    }
    let node = nodes.get(cls.type)
    if (!node) nodes.set(cls.type, (node = new cls(new Bound(binding))))
    return node
  }
}

/* ------------------------------------------------------------------------------------------ */
/* Field access                                                                               */
/* ------------------------------------------------------------------------------------------ */

function readField(node: Structured, name: string): unknown {
  const current = state(node)
  const definition = fieldOf(node.constructor as StructuredClass, name)
  const spec = specOf(definition)
  if (spec.kind === 'leaf') {
    const raw = get(current.binding.read(), name)
    if (!spec.codec) return raw
    const hit = current.memo.get(name)
    if (hit && hit.raw === raw) return hit.value
    const value = spec.codec.hydrate(raw, spec.options)
    current.memo.set(name, { raw, value })
    return value
  }
  let slot = current.slots.get(name)
  if (!slot) {
    const parent = current.binding
    slot = new Slot(definition, {
      read: () => get(parent.read(), name),
      remote: () => get(parent.remote(), name),
      write: next => writeRaw(node, name, next),
    })
    current.slots.set(name, slot)
  }
  return slot.node()
}

function writeRaw(node: Structured, name: string, raw: unknown): void {
  const { binding, spec } = state(node)
  binding.write(reconcile(spec, withKey(binding.read(), name, raw), binding.remote()))
}

function writeField(node: Structured, name: string, value: unknown): void {
  const cls = node.constructor as StructuredClass
  if (cls.kind === 'value') {
    throw new TypeError(`[millwork] ${cls.type} is a value: use with() to change it`)
  }
  writeRaw(node, name, toRaw(specOf(fieldOf(cls, name)), value))
}

/* ------------------------------------------------------------------------------------------ */
/* Tracked                                                                                    */
/* ------------------------------------------------------------------------------------------ */

/** Per-path change tracking. Shapes and shape arrays have it. Formwright binds to it. */
export interface Tracked {
  /** `true` when the local raw value is not equal to the remote raw value. */
  readonly isDirty: boolean
  /** Each change from the remote value, with its path. */
  changes(): Change[]
  /** Rolls back one path, or everything when there is no path. */
  rollback(path?: readonly string[]): void
}

function isDirty(node: object): boolean {
  const { binding, spec } = state(node)
  return !rawEquals(spec, binding.read(), binding.remote())
}

function changes(node: object): Change[] {
  const { binding, spec } = state(node)
  const out: Change[] = []
  diff(spec, binding.remote(), binding.read(), [], out)
  return out
}

function rollback(node: object, path: readonly string[] = []): void {
  const { binding, spec } = state(node)
  const remote = binding.remote()
  if (path.length === 0) return binding.write(remote)
  binding.write(reconcile(spec, restore(spec, binding.read(), remote, path), remote))
}

/* ------------------------------------------------------------------------------------------ */
/* The classes                                                                                */
/* ------------------------------------------------------------------------------------------ */

function bind<T>(cls: new (values?: object) => T, binding: Binding): T {
  return new cls(new Bound(binding))
}

/**
 * A mutable nested structure with no identity. The app edits it in place. It tracks each
 * change by path and rolls back by path.
 */
export class Shape implements Tracked {
  /** The registry name. Each subclass sets it: minifiers rename classes. */
  static type = ''
  static readonly kind: 'shape' | 'value' = 'shape'

  /** A new, clean shape from field values (hydrated values, not raw JSON). */
  constructor(values?: object) {
    const cls = new.target as unknown as StructuredClass
    const binding =
      values instanceof Bound ? values.binding : localBinding(toRawObject(cls, values ?? {}))
    setup(this, binding, objectSpec(cls))
  }

  /** A standalone shape over a raw JSON value. */
  static fromRaw<T>(this: new (values?: object) => T, raw: unknown): T {
    return bind(this, localBinding(raw))
  }

  get isDirty(): boolean {
    return isDirty(this)
  }

  changes(): Change[] {
    return changes(this)
  }

  rollback(path?: readonly string[]): void {
    rollback(this, path)
  }

  /** Structural equality, field by field, with each codec `equals`. */
  equals(other: unknown): boolean {
    return (
      other instanceof Shape &&
      other.constructor === this.constructor &&
      rawEquals(state(this).spec, rawOf(this), rawOf(other))
    )
  }
}

const valueCodecs = new WeakMap<StructuredClass<Value>, Codec<RawObject, Value>>()

/** The codec of a value class: raw JSON object in, value instance out. */
export function valueCodec<T extends Value>(cls: StructuredClass<T>): Codec<RawObject, T> {
  let codec = valueCodecs.get(cls)
  if (!codec) {
    codec = defineCodec<RawObject, Value, undefined>({
      name: cls.type,
      isValue: (input): input is Value => input instanceof cls,
      parse(raw) {
        const issues = check(objectSpec(cls), raw, [])
        if (issues.length > 0) throw new TypeError(issues[0]!.message)
        return bind(cls, frozenBinding(raw, cls.type))
      },
      format: item => rawOf(item) as RawObject,
      equals: (a, b) => rawEquals(objectSpec(cls), rawOf(a), rawOf(b)),
    })
    valueCodecs.set(cls, codec)
  }
  return codec as Codec<RawObject, T>
}

/** An immutable value object made of fields. To change it, make a copy with `with()`. */
export class Value {
  /** The registry and codec name. Each subclass sets it: minifiers rename classes. */
  static type = ''
  static readonly kind: 'shape' | 'value' = 'value'

  constructor(values?: object) {
    const cls = new.target as unknown as StructuredClass
    const binding =
      values instanceof Bound
        ? values.binding
        : frozenBinding(deepFreeze(toRawObject(cls, values ?? {})), cls.type)
    setup(this, binding, objectSpec(cls))
  }

  /** A value over a raw JSON value. */
  static fromRaw<T>(this: new (values?: object) => T, raw: unknown): T {
    return bind(this, frozenBinding(raw, (this as unknown as NamedClass).type))
  }

  /** The codec of this value class, for a record field or a legacy transform. */
  static get codec(): Codec<RawObject, Value> {
    return valueCodec(this as unknown as StructuredClass<Value>)
  }

  /** A copy with some fields changed. */
  with(changes: Partial<Omit<this, keyof Value>>): this {
    const cls = this.constructor as StructuredClass
    const raw = { ...(rawOf(this) as RawObject), ...toRawObject(cls, changes) }
    return bind(
      this.constructor as new (values?: object) => this,
      frozenBinding(deepFreeze(raw), cls.type),
    )
  }

  /** Structural equality, field by field, with each codec `equals`. */
  equals(other: unknown): boolean {
    return (
      other instanceof Value &&
      other.constructor === this.constructor &&
      rawEquals(state(this).spec, rawOf(this), rawOf(other))
    )
  }
}

function deepFreeze<T>(value: T): T {
  if ((is.plainObject(value) || is.array(value)) && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const child of Object.values(value)) deepFreeze(child)
  }
  return value
}

/**
 * A read-only list of shapes. Change it with `add`, `remove` and `move`, so each change goes
 * through the owner and is tracked.
 */
export class ShapeArray<T> extends Array<T> implements Tracked {
  /** Makes array methods such as `map` give a plain `Array`, not a `ShapeArray`. */
  static override get [Symbol.species]() {
    return Array
  }

  get isDirty(): boolean {
    return isDirty(this)
  }

  changes(): Change[] {
    return changes(this)
  }

  rollback(path?: readonly string[]): void {
    rollback(this, path)
  }

  /** Adds a member (a shape, or its field values) at an index, or at the end. */
  add(member: T | object, at?: number): void {
    this.#edit(list => {
      list.splice(at ?? list.length, 0, toRaw(this.#spec.of, member))
    })
  }

  /** Removes a member: the shape itself, its key, or its index when there is no key. */
  remove(member: T | string | number): void {
    this.#edit(list => {
      const at = this.#indexOf(list, member)
      if (at !== -1) list.splice(at, 1)
    })
  }

  /** Moves the member at one index to another index. */
  move(from: number, to: number): void {
    this.#edit(list => {
      list.splice(to, 0, ...list.splice(from, 1))
    })
  }

  get #spec(): Spec & { kind: 'array' } {
    return state(this).spec as Spec & { kind: 'array' }
  }

  #indexOf(list: unknown[], member: unknown): number {
    if (is.number(member)) return member
    if (is.string(member)) return indexIn(list, this.#spec, member)
    const at = this.indexOf(member as T)
    if (at === -1 || !this.#spec.key) return at
    // The member reads its own element of the current list, so find that element.
    return list.indexOf(rawOf(member as Shape))
  }

  #edit(change: (list: unknown[]) => void): void {
    const { binding } = state(this)
    const current = binding.read()
    const list = is.array(current) ? [...current] : []
    change(list)
    binding.write(reconcile(this.#spec, list, binding.remote()))
  }
}

/* ------------------------------------------------------------------------------------------ */
/* The JSON form                                                                              */
/* ------------------------------------------------------------------------------------------ */

/** The JSON form of a shape or value class. */
export interface StructureInput {
  readonly type: string
  readonly fields: readonly FieldInput[]
}

function install<C extends StructuredClass>(cls: C, fields: readonly FieldInput[]): C {
  for (const input of fields) {
    addField(cls.prototype as unknown as FieldHolder, normalize(input))
    Object.defineProperty(cls.prototype, input.name, {
      configurable: true,
      enumerable: true,
      ...accessors(input.name),
    })
  }
  registerShapes(cls)
  return cls
}

/** A shape class from the JSON form. It has the same power as a class with `@field`. */
export function shape(input: StructureInput): typeof Shape {
  return install(
    class extends Shape {
      static override type = input.type
    },
    input.fields,
  )
}

/** A value class from the JSON form. It has the same power as a class with `@field`. */
export function value(input: StructureInput): typeof Value {
  return install(
    class extends Value {
      static override type = input.type
    },
    input.fields,
  )
}

/* ------------------------------------------------------------------------------------------ */
/* Validation                                                                                 */
/* ------------------------------------------------------------------------------------------ */

/** One validation issue, in the Standard Schema form. */
export interface Issue {
  readonly message: string
  readonly path: ReadonlyArray<string | number>
}

type Path = Array<string | number>

const issueAt = (path: Path, message: string, at: Path = path): Issue => ({
  message: `[millwork] ${path.length > 0 ? path.join('.') : 'value'}: ${message}`,
  path: at,
})

/** The issues of a raw value that has no class: a codec field, or an unknown discriminator. */
function leafIssues(spec: Spec, raw: unknown, path: Path): Issue[] {
  if (spec.kind === 'poly') {
    return [issueAt(path, `unknown ${spec.discriminator}`, [...path, spec.discriminator])]
  }
  if (spec.kind !== 'leaf' || !spec.codec) return []
  try {
    parseWith(spec.codec, raw, spec.options)
    return []
  } catch (error) {
    return [issueAt(path, error instanceof Error ? error.message : String(error))]
  }
}

/** Checks a raw value against a spec. It gives each issue with its path. */
function check(spec: Spec, raw: unknown, path: Path): Issue[] {
  if (spec.kind === 'array') {
    if (!is.array(raw)) return [issueAt(path, 'not an array')]
    return raw.flatMap((item, i) => check(spec.of, item, [...path, i]))
  }
  const cls = spec.kind === 'leaf' ? spec.value : rawClass(spec, raw)
  if (!cls) return leafIssues(spec, raw, path)
  if (!is.plainObject(raw)) return [issueAt(path, 'not an object')]
  return [...fieldsOf(cls).values()].flatMap(definition => {
    const item = raw[definition.name]
    const at = [...path, definition.name]
    if (is.nullOrUndefined(item)) return definition.optional ? [] : [issueAt(at, 'required')]
    const broken = definition.rules ? checkRules(definition.rules, item, at) : []
    return [...broken, ...check(specOf(definition), item, at)]
  })
}

type RuleName = keyof FieldRules

// The float division accepts a calculated number: `0.1 * 7` is 0.7000000000000001. The exact
// division accepts a decimal: `19.99 / 0.01` is 1998.9999999999998 in floats.
function isMultiple(raw: number, of: number): boolean {
  if (Number.isInteger(raw / of)) return true
  if (!Number.isFinite(raw) || !Number.isFinite(of) || of === 0) return false
  const a = numberToParts(raw)
  const b = numberToParts(of)
  const scale = Math.max(a.scale, b.scale)
  return rescale(a, scale) % rescale(b, scale) === 0n
}

const RULES: ReadonlyArray<[RuleName, (raw: unknown, limit: number & string) => boolean]> = [
  ['minLength', (raw, n) => !is.string(raw) || [...raw].length >= n],
  ['maxLength', (raw, n) => !is.string(raw) || [...raw].length <= n],
  ['pattern', (raw, source) => !is.string(raw) || new RegExp(source, 'u').test(raw)],
  ['minimum', (raw, n) => !is.number(raw) || raw >= n],
  ['maximum', (raw, n) => !is.number(raw) || raw <= n],
  ['exclusiveMinimum', (raw, n) => !is.number(raw) || raw > n],
  ['exclusiveMaximum', (raw, n) => !is.number(raw) || raw < n],
  ['multipleOf', (raw, n) => !is.number(raw) || isMultiple(raw, n)],
  ['minItems', (raw, n) => !is.array(raw) || raw.length >= n],
  ['maxItems', (raw, n) => !is.array(raw) || raw.length <= n],
]

/** Checks the rules of one field. A rule skips a raw value of another JSON type. */
function checkRules(rules: FieldRules, raw: unknown, path: Array<string | number>): Issue[] {
  const where = path.join('.')
  return RULES.flatMap(([name, test]) => {
    const limit = rules[name]
    if (is.undefined(limit) || test(raw, limit as number & string)) return []
    return [{ message: `[millwork] ${where}: ${name} ${limit}`, path }]
  })
}

/** Checks raw JSON against a shape or value class. A schema caller gets a new instance. */
export function validateRaw(cls: StructuredClass, raw: unknown): readonly Issue[] {
  return check(objectSpec(cls), raw, [])
}

/** A new standalone instance over raw JSON: a shape for a shape class, a value for a value class. */
export function instanceFromRaw<T extends Structured>(cls: StructuredClass<T>, raw: unknown): T {
  return cls.kind === 'value'
    ? bind(cls, frozenBinding(raw, cls.type))
    : bind(cls, localBinding(raw))
}
