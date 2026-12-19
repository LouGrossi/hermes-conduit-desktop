export type DocumentFormat = 'heading' | 'bold' | 'italic' | 'link' | 'list' | 'table'
type Edit = { text: string; start: number; end: number }

/** Format only the explicit selection. Keep everything else in the document byte-for-byte unchanged. */
export function formatDocument(text: string, start: number, end: number, format: DocumentFormat): Edit {
  const left = Math.max(0, Math.min(start, end, text.length))
  const right = Math.max(left, Math.min(Math.max(start, end), text.length))
  const selected = text.slice(left, right)
  const replace = (from: number, to: number, value: string, selectionStart: number, selectionEnd: number): Edit =>
    ({ text: text.slice(0, from) + value + text.slice(to), start: from + selectionStart, end: from + selectionEnd })

  if (format === 'bold' || format === 'italic') {
    const mark = format === 'bold' ? '**' : '*'
    // Two stars mean bold. Only an odd paired run includes italic.
    let pairs = 0
    while (text[left - pairs - 1] === '*' && text[right + pairs] === '*') pairs++
    if (selected && (format === 'bold' ? pairs >= 2 : pairs % 2 === 1))
      return replace(left - mark.length, right + mark.length, selected, 0, selected.length)
    // Part of a phrase already in this mark: that part leaves it, the rest keeps it (desktop#2096).
    const span = selected ? markedSpan(text, left, right, format) : null
    if (span) {
      const before = text.slice(span.open, left)
      const after = text.slice(right, span.close)
      const kept = before.trimEnd()
      const space = before.slice(kept.length)
      const rest = after.trimStart()
      const lead = after.slice(0, after.length - rest.length)
      // A closing mark goes before the blank and an opening one after it, so both still count.
      const head = (kept ? mark + kept + mark : '') + space
      const value = head + selected + lead + (rest ? mark + rest + mark : '')
      return replace(span.open - mark.length, span.close + mark.length, value, head.length, head.length + selected.length)
    }
    const words = selected || 'text'
    return replace(left, right, mark + words + mark, mark.length, mark.length + words.length)
  }
  if (format === 'link') {
    const label = (selected || 'Link text').replace(/[\[\]\\]/g, '\\$&').replace(/[\r\n]+/g, ' ')
    const value = '[' + label + '](https://)'
    return replace(left, right, value, value.length - 9, value.length - 1)
  }
  // Selecting through a newline excludes the line that starts at the selection end.
  const last = right > left ? right - 1 : right
  if (format === 'table') {
    // Never replace highlighted prose with a table. Start an independent block after the selected line(s).
    const after = text.indexOf('\n', last)
    const at = after < 0 ? text.length : after
    const prefix = at === 0 ? '' : '\n\n'
    const table = '| Column 1 | Column 2 |\n| --- | --- |\n|  |  |'
    // A blank line already after the selection stays the table's only one (LF or CRLF).
    const blank = text[at + 1] === '\n' || (text[at + 1] === '\r' && text[at + 2] === '\n')
    const value = prefix + table + (at < text.length && !blank ? '\n' : '')
    return replace(at, at, value, prefix.length + 2, prefix.length + 10)
  }
  const from = left === 0 ? 0 : text.lastIndexOf('\n', left - 1) + 1
  const to = text.indexOf('\n', last)
  const limit = to < 0 ? text.length : to
  const lines = text.slice(from, limit)
  const marker = format === 'heading' ? '## ' : '- '
  const value = (lines || (format === 'heading' ? 'Heading' : 'Item')).split('\n').map(line => {
    if (!line) return line
    if (format === 'heading' && /^#{1,6} /.test(line)) return line.replace(/^#{1,6} /, marker)
    return line.startsWith(marker) ? line : marker + line
  }).join('\n')
  return replace(from, limit, value, marker.length, value.length)
}

/** The phrase in `format` around a one-line selection that sits inside it, not at its marks: from the end
 *  of its opening run to the start of its closing one. Star runs read as the editor's buttons write them:
 *  two stars toggle bold, an odd run toggles italic. */
function markedSpan(text: string, left: number, right: number, format: 'bold' | 'italic'): { open: number; close: number } | null {
  if (text.slice(left, right).includes('\n')) return null
  const toggles = (run: number) => format === 'bold' ? Math.floor(run / 2) % 2 === 1 : run % 2 === 1
  const lineStart = left === 0 ? 0 : text.lastIndexOf('\n', left - 1) + 1
  let on = false
  let open = -1
  for (let i = lineStart; i < left;) {
    // An escaped star is a literal one
    if (text[i] === '\\') { i += 2; continue }
    if (text[i] !== '*') { i++; continue }
    let run = 0
    while (text[i + run] === '*') run++
    if (i + run > left) return null
    if (toggles(run)) { on = !on; open = i + run }
    i += run
  }
  if (!on) return null
  const lineEnd = text.indexOf('\n', right) < 0 ? text.length : text.indexOf('\n', right)
  for (let i = right; i < lineEnd;) {
    if (text[i] === '\\') { i += 2; continue }
    if (text[i] !== '*') { i++; continue }
    let run = 0
    while (text[i + run] === '*') run++
    // Its mark is the run's first stars, the ones that close the phrase
    if (toggles(run)) {
      // Only a phrase with no other marks in it: one that holds another (an italic inside the bold) or ends
      // inside the selection is wrapped as before, since splitting it would cross those marks. An escaped
      // star is no mark.
      return /\*/.test(text.slice(open, i).replace(/\\./g, '')) ? null : { open, close: i }
    }
    i += run
  }
  return null
}

