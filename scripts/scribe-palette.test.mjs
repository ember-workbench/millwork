// The Scribe palette of the site: the search index, and the palette on each page.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { SITE, indexOf, pagesOf } from './scribe-palette/index.mjs'

test('the search index has the headings of the guide and the codegen page', () => {
  const titles = indexOf().map(entry => `${entry.url.split('#')[0]} ${entry.title}`)
  for (const heading of [
    'guide/ The codec contract',
    'guide/ Equality',
    'codegen/ OpenAPI',
    'codegen/ GraphQL',
  ])
    assert.ok(titles.includes(heading), `no entry for "${heading}"`)
})

test('the page URLs are the folder URLs, not index.html', () => {
  assert.deepEqual(
    pagesOf().map(page => page.url),
    ['codegen/', 'guide/', './'],
  )
})

test('each page loads the palette and has one target', () => {
  for (const file of ['palette.js', 'palette.css'])
    assert.ok(existsSync(join(SITE, 'vendor/scribe-palette', file)), `no vendor/${file}`)
  for (const { url, html } of pagesOf()) {
    assert.equal(html.match(/data-scribe-palette\b/g)?.length, 1, url)
    assert.match(html, /data-label="Search the guide"/, url)
    assert.match(html, /href="(\.\.\/)?vendor\/scribe-palette\/palette\.css"/, url)
    assert.match(
      html,
      /<script type="module" src="(\.\.\/)?vendor\/scribe-palette\/palette\.js">/,
      url,
    )
  }
})

test('no title of the search index has the "#" of a section link', () => {
  for (const entry of indexOf()) assert.doesNotMatch(entry.title, /#$/, entry.url)
})
