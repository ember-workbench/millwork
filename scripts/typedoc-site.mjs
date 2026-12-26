// TypeDoc plugin for the API reference at ember-workbench.dev/millwork/api/:
//
// - Each page gets the link-preview card and the JSON-LD of the marketing site. TypeDoc has no
//   option for them. TypeDoc writes the canonical link and the sitemap from hostedBaseUrl.
// - Each page gets the shared Workbench header, footer and search, from the kit in
//   scripts/workbench-footer/. The bar of TypeDoc stays below the header, with its symbol search.
// - The plugin removes members that a class gets from the standard library. `ShapeArray`
//   extends `Array`, so its page would show each method of `Array`. The lib.d.ts comments of
//   those methods also hold links that TypeDoc cannot resolve.
import { readFileSync } from 'node:fs'
import { Converter, JSX, ReflectionKind } from 'typedoc'
import { renderFooter, renderHeader } from './workbench-footer/footer.mjs'

const SITE = 'https://ember-workbench.dev/millwork/'
const CARD = `${SITE}social-card.png`

const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
const config = read('../workbench-footer.json')
const family = read('./workbench-footer/family.json')
// The reference is not a page of the kit, so its links are absolute, as in an Ember guide.
const shared = { up: SITE, page: null }
const DARK_FIRST = `localStorage.getItem('tsd-theme') ?? localStorage.setItem('tsd-theme', 'dark')`
const raw = html => JSX.createElement(JSX.Raw, { html })

/** The path from a page of the reference to the root of the site: api/index.html gives `../`. */
const upFrom = url => '../'.repeat(url.split('/').length)

const fromStdLib = reflection =>
  reflection.sources?.length > 0 &&
  reflection.sources.every(source => /node_modules\/typescript\/lib\//.test(source.fullFileName))

export function load(app) {
  app.converter.on(Converter.EVENT_RESOLVE_BEGIN, context => {
    for (const reflection of context.project.getReflectionsByKind(ReflectionKind.ClassMember))
      if (reflection.inheritedFrom && fromStdLib(reflection))
        context.project.removeReflection(reflection)
  })

  // The Scribe palette is the fallback of the search, as on the other pages (docs/site/site.js).
  app.renderer.hooks.on('body.begin', context =>
    raw(
      `${renderHeader(config, family, shared)}<div data-scribe-palette data-index="${upFrom(context.page.url)}search-index.json" data-label="Search the guide" hidden></div>`,
    ),
  )
  app.renderer.hooks.on('body.end', () => raw(renderFooter(config, family, shared)))

  app.renderer.hooks.on('head.end', context => {
    const up = upFrom(context.page.url)
    const base = app.options.getValue('hostedBaseUrl')
    const url = new URL(context.page.url.replace(/(^|\/)index\.html$/, '$1'), base).href
    const title = context.page.model.isProject?.()
      ? 'Millwork API reference'
      : `${context.page.model.name} · Millwork API`
    const description = context.page.model.comment?.summary
      .map(part => part.text)
      .join('')
      .split('\n\n')[0]
    const ld = {
      '@context': 'https://schema.org',
      '@type': 'TechArticle',
      headline: title,
      url,
      isPartOf: { '@type': 'WebSite', name: 'Millwork', url: SITE },
      about: {
        '@type': 'SoftwareSourceCode',
        name: 'Millwork',
        codeRepository: 'https://github.com/ember-workbench/millwork',
        programmingLanguage: 'TypeScript',
      },
      author: { '@type': 'Person', name: 'Joe Gaudet', url: 'https://joegaudet.com/' },
    }
    return JSX.createElement(
      JSX.Fragment,
      null,
      JSX.createElement('meta', { property: 'og:type', content: 'article' }),
      JSX.createElement('meta', { property: 'og:site_name', content: 'Millwork' }),
      JSX.createElement('meta', { property: 'og:title', content: title }),
      description &&
        JSX.createElement('meta', { property: 'og:description', content: description }),
      JSX.createElement('meta', { property: 'og:url', content: url }),
      JSX.createElement('meta', { property: 'og:image', content: CARD }),
      JSX.createElement('meta', { property: 'og:image:width', content: '1200' }),
      JSX.createElement('meta', { property: 'og:image:height', content: '630' }),
      JSX.createElement('meta', { name: 'twitter:card', content: 'summary_large_image' }),
      // The site is dark, so the reference starts dark. The theme in the settings of TypeDoc still
      // works: this script does not change a theme that the reader selected.
      JSX.createElement('script', null, raw(DARK_FIRST)),
      JSX.createElement('link', { rel: 'stylesheet', href: `${up}workbench-footer.css` }),
      JSX.createElement('script', {
        type: 'module',
        src: `${up}vendor/scribe-palette/palette.js`,
      }),
      JSX.createElement('script', { src: `${up}site.js`, defer: true }),
      JSX.createElement('link', {
        rel: 'alternate',
        type: 'text/plain',
        href: `${SITE}llms.txt`,
        title: 'llms.txt',
      }),
      JSX.createElement(
        'script',
        { type: 'application/ld+json' },
        JSX.createElement(JSX.Raw, { html: JSON.stringify(ld).replaceAll('<', '\\u003c') }),
      ),
    )
  })
}
