// The allowed values of a form field: the options of a choice, a constant or a checkbox.
import is from '@sindresorhus/is'

import type { Allowed, EnumType, Field } from '../ir.js'
import { pascal, words } from '../names.js'

/** One option of a choice. The form stores the value with its JSON type. */
export interface Choice {
  readonly value: string | number | boolean
  readonly label: string
}

/** A property that a person picks from a list. */
export interface ChoiceEdit {
  readonly kind: 'enum'
  /** The name for the constant of the options. */
  readonly name: string
  readonly choices: readonly Choice[]
  readonly list: boolean
  /** `true` for an enum of the contract: each value is text. */
  readonly text: boolean
  /** `true` when an item of the list can be `null`. */
  readonly nullItem?: boolean
}

/** How a form edits a property with allowed values. */
export type AllowedEdit =
  | ChoiceEdit
  | { readonly kind: 'constant'; readonly value: unknown }
  | { readonly kind: 'leaf'; readonly json: 'boolean'; readonly mustBeOn: boolean }
  | { readonly kind: 'open' }

/** `startsOn` → `Starts on`. */
export function sentence(name: string): string {
  const text = words(name).join(' ')
  return text ? text[0]!.toUpperCase() + text.slice(1) : name
}

/** The label of an enum member. A short code (`CA`) stays as it is. */
function choiceLabel(name: string, value: string): string {
  return /^[A-Z]{2,3}$/.test(value) && name === pascal(value) ? value : sentence(name)
}

const isChoice = (value: unknown): value is Choice['value'] =>
  is.string(value) || is.number(value) || is.boolean(value)

/** The label of a value: its name in the contract, else its text. */
function labelOf(value: Choice['value'], { names }: Allowed): string {
  const name = names.get(value)
  if (!is.undefined(name) || is.string(value)) {
    return choiceLabel(pascal(name ?? String(value)), String(value))
  }
  return is.boolean(value) ? sentence(String(value)) : String(value)
}

/** The choice of an enum of the contract. */
export function enumChoice(type: EnumType, list: boolean): ChoiceEdit {
  const choices = type.members.map(({ name, value }) => ({
    value,
    label: choiceLabel(name, value),
  }))
  return { kind: 'enum', name: type.name, choices, list, text: true }
}

/** The choice of a list of values, or `open` when a control cannot show the values. */
function choiceOf(name: string, allowed: Allowed, list: boolean): AllowedEdit {
  const values = allowed.values.filter(value => value !== null)
  const texts = new Set(values.map(String))
  // A control finds an option by its text, so two options cannot have one text.
  if (values.length === 0 || texts.size < values.length || !values.every(isChoice)) {
    return { kind: 'open' }
  }
  const choices = values.map(value => ({ value, label: labelOf(value, allowed) }))
  const nullItem = list && allowed.values.includes(null)
  return { kind: 'enum', name, choices, list, text: false, ...(nullItem ? { nullItem } : {}) }
}

/** The edit of a value that has only one allowed value, or `undefined`. */
function constantOf({ values, constant }: Allowed, isNullable: boolean): AllowedEdit | undefined {
  const [value] = values
  // A form does not say "yes" for a person: `true` is a checkbox that must be on.
  if (values.length !== 1 || value === true) return undefined
  // The value or `null`: a person picks one, in a list with one option and a blank.
  if (isNullable && value !== null) return undefined
  return constant || value === null || value === false ? { kind: 'constant', value } : undefined
}

/** The checkbox of a boolean, or `undefined`. */
function checkboxOf({ values }: Allowed): AllowedEdit | undefined {
  const real = values.filter(value => value !== null)
  if (!real.includes(true) || !real.every(is.boolean)) return undefined
  return { kind: 'leaf', json: 'boolean', mustBeOn: !real.includes(false) }
}

/**
 * `true` when the enum of the contract has each allowed value: it has the same options. It does not
 * have the `null` of an item of a list.
 */
function isWhole(type: EnumType | undefined, { values }: Allowed, list: boolean): boolean {
  const texts = values.filter(value => value !== null)
  const members = new Set<unknown>(type?.members.map(member => member.value))
  if (texts.length === 0 || (list && texts.length < values.length)) return false
  return texts.length === members.size && texts.every(value => members.has(value))
}

/**
 * How a form edits a property with allowed values, or `undefined` when its type says it already.
 * `type` is the enum of the property or of its items.
 */
export function allowedEdit(
  owner: string,
  { name, form, type: { kind } }: Field,
  type: EnumType | undefined,
): AllowedEdit | undefined {
  const allowed = form?.allowed ?? (kind === 'array' ? form?.allowedItems : undefined)
  const list = !form?.allowed
  if (!allowed || isWhole(type, allowed, list)) return undefined
  const options = `${owner}${pascal(name)}`
  if (list) return choiceOf(options, allowed, true)
  const isNullable = form?.nullable ?? false
  return constantOf(allowed, isNullable) ?? checkboxOf(allowed) ?? choiceOf(options, allowed, false)
}
