// TypeDoc plugin for the API reference at ember-workbench.dev/millwork/api/:
//
// - Each page gets the link-preview card and the JSON-LD of the marketing site. TypeDoc has no
//   option for them. TypeDoc writes the canonical link and the sitemap from hostedBaseUrl.
// - The plugin removes members that a class gets from the standard library. `ShapeArray`
//   extends `Array`, so its page would show each method of `Array`. The lib.d.ts comments of
//   those methods also hold links that TypeDoc cannot resolve.
import { Converter, JSX, ReflectionKind } from 'typedoc'

const SITE = 'https://ember-workbench.dev/millwork/'
const CARD = `${SITE}social-card.png`

const fromStdLib = reflection =>
  reflection.sources?.length > 0 &&
  reflection.sources.every(source => /node_modules\/typescript\/lib\//.test(source.fullFileName))

export function load(app) {
  app.converter.on(Converter.EVENT_RESOLVE_BEGIN, context => {
    for (const reflection of context.project.getReflectionsByKind(ReflectionKind.ClassMember))
      if (reflection.inheritedFrom && fromStdLib(reflection))
        context.project.removeReflection(reflection)
  })

  app.renderer.hooks.on('head.end', context => {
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
