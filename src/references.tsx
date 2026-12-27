import { useMemo, useState } from 'preact/hooks'
import { buildFinder } from './suggestions.ts'
import type { Suggestion } from './suggestions.ts'
import type { Match } from './align.ts'
import { selectedRows } from './project.ts'
import type { Project } from './project.ts'
import { textError, stamp } from './srt.ts'
import { indexText } from './presentation.ts'

const same = (a: number[], b: number[]) => a.length === b.length && a.every((i, k) => i === b[k])
interface Candidate {
  old: number[]
  hint?: Suggestion
  manual?: boolean
}
export function referenceLabel(rows: number[]) {
  if (!rows.length) return ''
  return rows.length === 1 ? indexText(rows[0]) : indexText(rows[0]) + '–' + indexText(rows.at(-1)!)
}
function explain(h: Suggestion) {
  const reason =
    h.evidence === 'same' ? '原文相同' : h.evidence === 'fragment' ? '原文片段相同' : '部分文字相似'
  const nearby = h.neighbor ? '，相邻原文一致' : ''
  return (
    reason +
    nearby +
    (h.evidence === 'same' ? '。请核对说话人和语境。' : '。请核对改词，只保留当前句对应的译文。')
  )
}
// Preview belongs to the current match, never to the saved decision. Only
// explicitly bringing in the draft persists a source choice.
export function useReferences(p: Project, row: number) {
  const m = p.matches[row]
  const d = p.decisions[row]
  const finder = useMemo(() => {
    let index: ReturnType<typeof buildFinder> | undefined
    return (row: number) => {
      if (p.matches[row].kind === 'exact') return []
      index ??= buildFinder(p.old, p.next, p.matches)
      return index.suggest(row)
    }
  }, [p.old, p.next, p.matches])
  const ranked = useMemo(() => finder(row), [finder, row])
  const choices: Candidate[] = ranked.map((hint) => ({ old: hint.old, hint }))
  if (m.old.length && !choices.some((c) => same(c.old, m.old))) choices.push({ old: m.old })
  const selected = selectedRows(d)
  if (selected.length && !choices.some((c) => same(c.old, selected)))
    choices.push({ old: selected, manual: true })
  const [preview, choose] = useState<{ match: Match; key: string }>()
  const focus = preview?.match === m ? choices.find((c) => c.old.join() === preview.key) : undefined
  const current = focus ?? choices.find((c) => same(c.old, selected)) ?? choices[0]
  const rows = current?.old ?? []
  const hint = current?.hint
  const alternate = !!rows.length && !same(rows, m.old)
  const title = rows
    .map((i) => indexText(i) + ' · ' + stamp(p.old[i].from) + ' – ' + stamp(p.old[i].to))
    .join('\n')
  const oldText = rows.map((i) => p.old[i].text).join('\n')
  const oldTranslation = rows.map((i) => p.translations[i].text).join('\n')
  const missing = rows.some((i) => !p.translations[i].text)
  const issue = missing
    ? '参考范围内有缺译，请在「查找旧译」中逐条查看。'
    : rows.length && textError(oldTranslation)
      ? '合并旧译无法直接带入，请按当前句摘取需要的内容。'
      : ''
  const reason =
    hint && (alternate || choices.length > 1 || (m.kind === 'edited' && hint.evidence === 'fragment'))
      ? explain(hint)
      : current?.manual
        ? '已选旧句，请核对原文与译意。'
        : ''
  const tabs = choices.length > 1 && (
    <div class="ref-switch" role="group" aria-label="切换旧句参考">
      {choices.map((c) => (
        <button
          key={c.old.join()}
          type="button"
          class="short"
          aria-pressed={c === current}
          onClick={() => choose({ match: m, key: c.old.join() })}
          title={c.old.map((i) => p.old[i].text).join('\n')}
        >
          <span>{c.manual ? '手选' : c.hint ? '候选 ' + (choices.indexOf(c) + 1) : '原关联'}</span>
          <span class="mono">{referenceLabel(c.old)}</span>
        </button>
      ))}
    </div>
  )
  return {
    rows,
    title,
    tabs,
    reason,
    alternate,
    issue,
    oldText,
    oldTranslation,
    picked: alternate ? rows[0] + 1 : undefined,
    through: alternate && rows.length > 1 ? rows.at(-1)! + 1 : undefined,
  }
}
