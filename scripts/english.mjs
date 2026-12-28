// Localize source literals at build time only. A user's subtitle, draft, filename
// or project field can never be picked up by this pass.
import ts from 'typescript'
import { readFile } from 'node:fs/promises'
import { resolve, sep } from 'node:path'

export function englishEditor(messages) {
  const root = resolve('src') + sep
  const used = new Set()
  return {
    name: 'english-editor',
    setup(build) {
      build.onLoad({ filter: /\.tsx?$/ }, async ({ path }) => {
        if (!path.startsWith(root)) return
        const source = await readFile(path, 'utf8')
        const tree = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true)
        const edits = []
        const replace = (start, end, text) => edits.push({ start, end, text })
        function translate(key) {
          if (!/\p{Script=Han}/u.test(key)) return
          const text = messages[key]
          const slots = (s) => (s.match(/\{\d+\}/g) ?? []).join(' ')
          if (!text || slots(text) !== slots(key)) throw Error('Check translation for ' + key)
          used.add(key)
          return text
        }
        function visit(node) {
          if (ts.isTemplateExpression(node)) {
            const key =
              node.head.text + node.templateSpans.map((s, i) => '{' + i + '}' + s.literal.text).join('')
            const text = translate(key)
            if (text) {
              // Leave every expression in place, including nested templates.
              const parts = text.split(/\{\d+\}/g)
              const chunks = [node.head, ...node.templateSpans.map((s) => s.literal)]
              chunks.forEach((chunk, i) => {
                const escaped = JSON.stringify(parts[i])
                  .slice(1, -1)
                  .replace(/[`$]/g, (c) => '\\' + c)
                replace(chunk.getStart(tree) + 1, chunk.end - (i === chunks.length - 1 ? 1 : 2), escaped)
              })
            }
          } else if (ts.isJsxText(node)) {
            const key = node.text.trim()
            const text = translate(key)
            if (text) {
              const start = node.pos + node.text.indexOf(key)
              replace(start, start + key.length, '{' + JSON.stringify(text) + '}')
            }
          } else if (ts.isStringLiteralLike(node)) {
            const text = translate(node.text)
            if (text) {
              const literal = JSON.stringify(text)
              replace(
                node.getStart(tree),
                node.end,
                ts.isJsxAttribute(node.parent) ? '{' + literal + '}' : literal,
              )
            }
          }
          ts.forEachChild(node, visit)
        }
        visit(tree)
        let contents = source
        for (const e of edits.sort((a, b) => b.start - a.start))
          contents = contents.slice(0, e.start) + e.text + contents.slice(e.end)
        return { contents, loader: path.endsWith('.tsx') ? 'tsx' : 'ts' }
      })
      build.onEnd((result) => {
        if (result.errors.length) return
        const stale = Object.keys(messages).filter((k) => !used.has(k))
        if (stale.length) throw Error('Unused translations: ' + stale.join(', '))
      })
    },
  }
}
