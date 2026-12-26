// Checks the website and the API reference. The site checks read docs/site only. The API
// checks build the reference first (`pnpm docs:api`, after `pnpm build`), then check what
// search engines and agents read from it: the pages, their meta, the sitemap and
// llms-full.txt. A TypeDoc warning fails the build, so it fails the API checks.
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { before, describe, test } from 'node:test'
import assert from 'node:assert/strict'

const root = new URL('../', import.meta.url)
const read = path => readFileSync(new URL(path, root), 'utf8')
const site = 'https://ember-workbench.dev/millwork/'
const base = `${site}api/`

const packages = [
  'core',
  'warp-drive',
  'temporal',
  'luxon',
  'date-fns',
  'dayjs',
  'dinero',
  'decimal',
  'phone',
  'color',
  'quantity',
  'semver',
  'ip',
  'rrule',
  'cron',
  'geo',
  'codegen',
  'contract',
]

describe('the website', () => {
  // Link previews (Slack, X, LinkedIn, iMessage) read these. Without og:image, Slack shows the
  // SVG favicon, which it cannot render.
  test('the landing page has link-preview meta with an absolute 1200x630 PNG card', () => {
    const page = read('docs/site/index.html')
    const meta = key =>
      new RegExp(`<meta\\s+(?:property|name)="${key}"\\s+content="([^"]+)"`).exec(page)?.[1]

    assert.equal(meta('og:url'), site)
    assert.ok(meta('og:title'))
    assert.ok(meta('og:description'))
    assert.equal(meta('twitter:card'), 'summary_large_image')
    const image = meta('og:image')
    assert.ok(image.startsWith(site))

    const png = readFileSync(new URL(`docs/site/${image.slice(site.length)}`, root))
    assert.equal(png.subarray(1, 4).toString(), 'PNG')
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630])
  })

  test('the landing page shows each package', () => {
    const page = read('docs/site/index.html')
    for (const name of packages) assert.match(page, new RegExp(`@millwork-ts/${name}\\b`))
  })

  test('the codegen page has its own canonical URL, and the landing page and guide link to it', () => {
    const page = read('docs/site/codegen/index.html')
    assert.match(page, new RegExp(`<link rel="canonical" href="${site}codegen/"`))
    for (const id of ['openapi', 'jsonapi', 'graphql', 'classify', 'harnessed', 'formwright'])
      assert.match(page, new RegExp(`<section id="${id}">`))
    assert.match(read('docs/site/index.html'), /href="codegen\/"/)
    assert.match(read('docs/site/guide/index.html'), /href="\.\.\/codegen\/"/)
  })

  test('llms.txt gives the rules that agents follow', () => {
    const llms = read('docs/site/llms.txt')
    for (const rule of [
      'defineCodec',
      "kind: 'field'",
      'checkout',
      '@millwork-ts/warp-drive',
      'millwork-codegen',
    ])
      assert.ok(llms.includes(rule), `llms.txt names ${rule}`)
  })
})

describe('the API reference', () => {
  before(() => {
    execFileSync('pnpm', ['docs:api'], { cwd: root, stdio: 'inherit' })
  })

  test('every package has a page', () => {
    const index = read('docs/api/index.html')
    for (const name of packages) assert.match(index, new RegExp(`@millwork-ts/${name}\\b`))
  })

  test('pages carry canonical, link-preview and JSON-LD meta', () => {
    const page = read('docs/api/index.html')
    assert.match(page, new RegExp(`<link rel="canonical" href="${base}"`))
    assert.match(
      page,
      /<meta property="og:image" content="https:\/\/ember-workbench.dev\/millwork\/social-card.png"/,
    )
    assert.match(page, /<meta name="twitter:card" content="summary_large_image"/)
    const ld = JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/s.exec(page)[1])
    assert.equal(ld['@type'], 'TechArticle')
    assert.equal(ld.url, base)
  })

  test('pages use the marketing site styles', () => {
    assert.match(read('docs/api/index.html'), /assets\/custom.css/)
    assert.match(read('docs/api/assets/custom.css'), /--brand-lime/)
  })

  test('every page has the shared header, footer and search once', () => {
    const pages = readdirSync(new URL('docs/api/', root), { recursive: true }).filter(file =>
      file.endsWith('.html'),
    )
    assert.ok(pages.length > packages.length)
    for (const file of pages) {
      const page = read(`docs/api/${file}`)
      const up = '../'.repeat(file.split(/[\\/]/).length)
      for (const part of [
        '<header class="wb-header"',
        '<footer class="wb-footer"',
        'data-workbench-search="header"',
        'data-workbench-search="footer"',
        ' data-scribe-palette ',
        ' id="tsd-search-trigger"',
        `href="${up}workbench-footer.css"`,
        `src="${up}site.js"`,
      ])
        assert.equal(page.split(part).length - 1, 1, `${file}: ${part}`)
    }
  })

  test('the sitemap lists absolute API URLs', () => {
    assert.match(read('docs/api/sitemap.xml'), new RegExp(`<loc>${base}`))
  })

  test('llms-full.txt is llms.txt plus the API reference', () => {
    const full = read('docs/api/llms-full.txt')
    assert.ok(full.startsWith(read('docs/site/llms.txt')))
    assert.match(full, /## API reference/)
    assert.match(full, /defineCodec/)
  })

  test('api.json is the TypeDoc model, for tools that read the API rather than the pages', () => {
    const model = JSON.parse(read('docs/api/api.json'))
    assert.equal(model.name, 'Millwork')
    assert.ok(model.children.some(child => child.name === '@millwork-ts/core'))
  })
})
