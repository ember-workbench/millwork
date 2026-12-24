import { defineCodec } from '@millwork-ts/core'
import {
  converter,
  formatCss,
  formatHex,
  formatHex8,
  formatHsl,
  formatRgb,
  getMode,
  parse,
  type Color,
} from 'culori'

/** The written forms of the `color` codec. */
export type ColorFormat = 'hex' | 'rgb' | 'hsl' | 'oklch'

/** Options of the `color` codec. */
export interface ColorOptions {
  /** The written form. The default is `'hex'`: `"#1e90ff"`, or `"#1e90ff80"` with alpha. */
  format?: ColorFormat
}

/** An rgb object on the wire. The channels are 0 to 255. The alpha `a` is 0 to 1. */
export interface RgbObject {
  r: number
  g: number
  b: number
  a?: number
}

/** The raw forms of the `color` codec: a CSS color string or an rgb object. */
export type ColorRaw = string | RgbObject

// Half of one 8-bit step: a hex round trip stays equal, and the next hex color is not equal.
const TOLERANCE = 0.5 / 255 + 1e-9

const CHANNELS = ['r', 'g', 'b'] as const

const toRgb = converter('rgb')
const toOklch = converter('oklch')

/** The longest color string that hydrate reads. */
const MAX_LENGTH = 256

/**
 * The `color` codec: a CSS color string (hex, `rgb()`, `hsl()`, `oklch()`) or an rgb object
 * to a frozen culori color object. The value keeps the color space of the wire string.
 * `equals` compares in rgb with a tolerance of half of one 8-bit step.
 */
export const color = defineCodec<ColorRaw, Color, ColorOptions | undefined>({
  name: 'color',
  isValue: (input): input is Color =>
    input instanceof Object && isString((input as Color).mode) && isMode((input as Color).mode),
  equals(a, b) {
    const x = toRgb(a)
    const y = toRgb(b)
    // culori leaves out a channel that is `none`. The written forms have 0 there.
    return CHANNELS.every(key => near(x[key] ?? 0, y[key] ?? 0)) && near(alphaOf(x), alphaOf(y))
  },
  parse(raw) {
    if (isString(raw)) return parseCss(raw)
    if (!(raw instanceof Object)) fail('not a color')
    const { r, g, b, a } = raw
    const value: Color = { mode: 'rgb', r: channel(r), g: channel(g), b: channel(b) }
    if (a !== undefined) value.alpha = unit(a)
    return value
  },
  format(value, options) {
    switch (options?.format ?? 'hex') {
      case 'rgb':
        return formatRgb(value)
      case 'hsl':
        return formatHsl(value)
      case 'oklch':
        return formatCss(toOklch(value))
      default:
        return writeHex(value)
    }
  },
})

/** Each codec in this package, keyed by its name. */
export const codecs = Object.freeze({ color })

// culori keeps the modes in a plain object, so `getMode('constructor')` also gives a value.
function isMode(mode: Color['mode']): boolean {
  return getMode(mode)?.mode === mode
}

function alphaOf(value: Color): number {
  return value.alpha ?? 1
}

function parseCss(raw: string): Color {
  // A long string makes the culori parse slow, and no CSS color is this long.
  if (raw.length > MAX_LENGTH) fail(`not a color: longer than ${MAX_LENGTH} chars`)
  return parse(raw) ?? fail(`not a color: ${raw}`)
}

function writeHex(value: Color): string {
  return alphaOf(toRgb(value)) < 1 ? formatHex8(value) : formatHex(value)
}

function near(a: number, b: number): boolean {
  return Math.abs(a - b) <= TOLERANCE
}

function channel(input: unknown): number {
  return Number.isFinite(input) && (input as number) >= 0 && (input as number) <= 255
    ? (input as number) / 255
    : fail(`not a color channel: ${String(input)}`)
}

function unit(input: unknown): number {
  return Number.isFinite(input) && (input as number) >= 0 && (input as number) <= 1
    ? (input as number)
    : fail(`not an alpha: ${String(input)}`)
}

function isString(input: unknown): input is string {
  return Object.prototype.toString.call(input) === '[object String]'
}

function fail(message: string): never {
  throw new TypeError(message)
}
