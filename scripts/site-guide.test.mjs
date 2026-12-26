// The guide pages (docs/site/guide/ and docs/site/codegen/) follow BRAND.md section 12: each h2
// and h3 has an anchor link to its own id, and each code sample has a copy button.
// Run with `node --test scripts/*.test.mjs`.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'

for (const page of ['guide/index.html', 'codegen/index.html']) {
  const html = readFileSync(new URL(`../docs/site/${page}`, import.meta.url), 'utf8')

  test(`each h2 and h3 of ${page} has an anchor link to its section`, () => {
    const { document } = new JSDOM(html).window
    const headings = [...document.querySelectorAll('main h2, main h3')]
    assert.ok(headings.length > 0)
    const problems = headings.flatMap(h => {
      const id = h.id || h.closest('section')?.id
      const href = h.querySelector('a.anchor')?.getAttribute('href')
      if (!href) return [`no anchor link: ${h.textContent.trim()}`]
      if (href !== `#${id}` || !document.getElementById(id))
        return [`bad anchor ${href}: ${h.textContent.trim()}`]
      return []
    })
    assert.deepEqual(problems, [])
  })

  test(`each code sample of ${page} has a copy button`, () => {
    // The inline scripts run. The module and CDN scripts do not load.
    const { document } = new JSDOM(html, { runScripts: 'dangerously' }).window
    const blocks = [...document.querySelectorAll('main pre')]
    assert.ok(blocks.length > 0)
    const missing = blocks.filter(pre => !pre.querySelector('button.copy'))
    assert.equal(missing.length, 0)
  })
}
