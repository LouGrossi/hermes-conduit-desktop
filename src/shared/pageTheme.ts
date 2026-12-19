/**
 * The look a page Hermes drew is told, after the phone's HTMLPreviewBlock
 * prelude: light or dark, and a few of Conduit's colors as CSS variables
 * (`--foreground`, `--muted-foreground`, `--accent`, `--border`, `--card`),
 * on a transparent background in a message. A page can follow
 * `prefers-color-scheme`, or use the variables to match Conduit.
 *
 * GenUI boards read Hermes Desktop's names for the same colors (`--ui-accent`
 * and the rest, hermes-genui#105), so those are given too, pointing at ours:
 * a board drawn here takes Conduit's colors rather than its fallbacks.
 *
 * The chat asks for a page with its look in the address's query; the main
 * process adds the prelude when it serves the page, so a theme or accent
 * change draws the page again, as on the phone.
 */

export type PageTheme = {
  light: boolean
  foreground: string
  mutedForeground: string
  accent: string
  border: string
  card: string
  /** Behind a page shown on its own (full screen, a viewer); a page in a message is transparent. */
  background: string
}

const COLORS = ['foreground', 'mutedForeground', 'accent', 'border', 'card', 'background'] as const

/** The variables a page is given, by the theme's color each holds. */
const VARIABLES: [string, (typeof COLORS)[number]][] = [
  ['--foreground', 'foreground'],
  ['--muted-foreground', 'mutedForeground'],
  ['--accent', 'accent'],
  ['--border', 'border'],
  ['--card', 'card']
]

/** Hermes Desktop's names (read by GenUI's boards) for the same colors. */
const HERMES_NAMES: Record<string, string> = {
  '--muted-foreground': '--ui-text-tertiary',
  '--accent': '--ui-accent',
  '--border': '--ui-stroke-tertiary',
  '--card': '--ui-bg-card'
}

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI Variable','Segoe UI',system-ui,sans-serif"

/** A color as getComputedStyle gives a variable: a hex or an rgb()/rgba(), nothing that could close the style. */
export function pageColor(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const color = value.trim()
  if (/^#[0-9a-f]{3,8}$/i.test(color)) return color
  if (/^rgba?\(\s*[0-9.%\s,/]+\)$/i.test(color)) return color
  return null
}

/** The page's address with the look it's drawn in, `inline` for a page in a message. */
export function themedPageUrl(url: string, theme: PageTheme | null, inline: boolean): string {
  if (!theme) return url
  const query = new URLSearchParams({ scheme: theme.light ? 'light' : 'dark', inline: inline ? '1' : '0' })
  for (const name of COLORS) {
    const color = pageColor(theme[name])
    if (color) query.set(name, color)
  }
  const hash = url.indexOf('#')
  const base = (hash < 0 ? url : url.slice(0, hash)).split('?')[0]!
  return `${base}?${query}${hash < 0 ? '' : url.slice(hash)}`
}

/** The style the page's own goes after, from a themed address's query; empty when the address has no look. */
export function pagePrelude(query: URLSearchParams): string {
  const scheme = query.get('scheme')
  if (scheme !== 'light' && scheme !== 'dark') return ''
  const color = (name: (typeof COLORS)[number]) => pageColor(query.get(name))
  const variables = [`color-scheme:${scheme}`]
  for (const [name, key] of VARIABLES) {
    const value = color(key)
    if (!value) continue
    variables.push(`${name}:${value}`)
    if (HERMES_NAMES[name]) variables.push(`${HERMES_NAMES[name]}:var(${name})`)
  }
  const background = query.get('inline') === '1' ? 'transparent' : (color('background') ?? (scheme === 'light' ? '#ffffff' : '#000000'))
  const text = color('foreground') ? 'color:var(--foreground);' : ''
  return (
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    `<style>:root{${variables.join(';')}}html,body{margin:0;padding:0;background:${background};${text}font-family:${FONT}}</style>`
  )
}

/** The prelude placed as the phone places it: inside `<head>`, else `<html>`, else after the doctype, else first, so the page's own styles win. */
export function withPrelude(html: string, prelude: string): string {
  if (!prelude) return html
  const tags = scanTags(html)
  const at = tags.head ?? tags.html ?? doctypeEnd(html) ?? 0
  return html.slice(0, at) + prelude + html.slice(at)
}

/** Elements whose content is text up to their own closing tag. */
const RAW_TEXT = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes', 'noscript'])
const SPACE = /[\t\n\f\r ]/

/**
 * Where the first `<head>` and `<html>` tags end, as the HTML parser finds them: outside comments, raw
 * text (a script's or a style's source, a title's or a textarea's text) and quoted attribute values. A
 * `<head>` written inside one of those is text, and a prelude put there would land in the page's own
 * script or show as text (phone issue 4902, `Conduit/Views/Components/HTMLTagScan.swift`).
 */
export function scanTags(html: string): { head: number | null; html: number | null } {
  const found: { head: number | null; html: number | null } = { head: null, html: null }
  const count = html.length
  let at = 0
  while (at < count) {
    at = html.indexOf('<', at)
    if (at < 0) break
    if (html.startsWith('<!--', at)) {
      const end = commentEnd(html, at)
      if (end === null) break
      at = end
      continue
    }
    if (html[at + 1] === '!' || html[at + 1] === '?') {
      const close = html.indexOf('>', at + 2)
      if (close < 0) break
      at = close + 1
      continue
    }
    let cursor = at + 1
    const closing = html[cursor] === '/'
    if (closing) cursor++
    if (!/[a-z]/i.test(html[cursor] ?? '')) {
      at++
      continue
    }
    const nameStart = cursor
    while (cursor < count && !SPACE.test(html[cursor]) && html[cursor] !== '/' && html[cursor] !== '>') cursor++
    const name = html.slice(nameStart, cursor).toLowerCase()
    // The tag runs to the first `>` outside a quoted value; a quote opens a value only right after its `=`.
    let quote: string | null = null
    let previous = ''
    while (cursor < count) {
      const char = html[cursor]
      if (quote) {
        if (char === quote) quote = null
      } else if (char === '>') {
        break
      } else if ((char === '"' || char === "'") && previous === '=') {
        quote = char
      }
      if (!SPACE.test(char)) previous = char
      cursor++
    }
    if (cursor >= count) break
    const end = cursor + 1
    if (!closing && name === 'head' && found.head === null) found.head = end
    if (!closing && name === 'html' && found.html === null) found.html = end
    if (found.head !== null) break
    if (!closing && RAW_TEXT.has(name)) {
      // Text up to its own closing tag (`</script>`, not `</scripts`); one never closed runs to the end.
      const close = new RegExp(`</${name}(?=[\\t\\n\\f\\r />]|$)`, 'gi')
      close.lastIndex = end
      const match = close.exec(html)
      if (!match) break
      at = match.index
      continue
    }
    at = end
  }
  return found
}

/** Where a comment opened at `start` ends, as the parser closes it: `<!-->` and `<!--->` at once, else at the first `-->` or `--!>`. */
function commentEnd(html: string, start: number): number | null {
  const at = start + 4
  if (html[at] === '>') return at + 1
  if (html.startsWith('->', at)) return at + 2
  const close = /--!?>/g
  close.lastIndex = at
  const match = close.exec(html)
  return match ? match.index + match[0].length : null
}

/**
 * Only a byte order mark, HTML whitespace and comments may precede the doctype; one after them still
 * leads, and a prelude put before it would turn a standards-mode page into a quirks-mode one (phone issue 4903).
 */
function doctypeEnd(html: string): number | null {
  const match = /^\uFEFF?(?:[\t\n\f\r ]|<!--(?!-?>)(?:(?!--!?>)[\s\S])*--!?>)*<!doctype[^>]*>/i.exec(html)
  return match ? match[0].length : null
}
