import type { Decision, Project } from './project.ts'
import type { Cue } from './srt.ts'
import { selectedRows } from './reference-range.ts'

export const titles = {
  overlap: '时间重叠',
  minMs: '时长过短',
  maxCps: '阅读过快',
  maxLines: '行数过多',
  maxWidth: '单行过长',
  numbers: '数字变化',
  glossary: '术语待核',
  unchanged: '改词沿用旧译',
} as const
export type Rule = keyof typeof titles
export type Exceptions = Partial<Record<Rule, string>>
export interface Quality {
  overlap: boolean
  minMs: number
  maxCps: number
  maxLines: number
  maxWidth: number
  numbers: boolean
  unchanged: boolean
  glossary: string
}
export interface Issue {
  row: number
  rule: Rule
  message: string
  note?: string
  neighbor?: number
}
export const defaultQuality: Readonly<Quality> = Object.freeze({
  overlap: true,
  minMs: 800,
  maxCps: 15,
  maxLines: 2,
  maxWidth: 0,
  numbers: true,
  unchanged: true,
  glossary: '',
})
export const ranges = { minMs: 10000, maxCps: 100, maxLines: 20, maxWidth: 200 } as const
export const rules = Object.keys(titles) as Rule[]
const fold = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()

interface Term {
  raw: string
  key: string
  renderings: string[]
  choices: string[]
}
function parseGlossary(text: string) {
  if (typeof text !== 'string' || text.length > 16000 || text.includes('\0'))
    throw new Error('术语表超过 16,000 字符或含无效字符')
  const entries: Term[] = []
  const keys = new Set<string>()
  text.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) return
    const parts = line.split('=')
    const source = parts[0].trim(),
      key = fold(source)
    const answers = (parts[1] || '').split('|').map((t) => t.trim())
    const fail = (m: string) => {
      throw new Error(`术语表第 ${i + 1} 行${m}`)
    }
    if (
      parts.length !== 2 ||
      !key ||
      source.length > 80 ||
      answers.length > 6 ||
      answers.some((t) => !fold(t) || t.length > 80)
    )
      fail('应为「原词 = 译法 | 备选」，每个词最多 80 字符，每行最多 6 个译法')
    if (keys.has(key)) fail('的原词重复，请合并译法')
    if (entries.length >= 100) fail('超过 100 条上限')
    keys.add(key)
    entries.push({ raw: source, key, renderings: answers, choices: answers.map(fold) })
  })
  return entries
}
export function validateQuality(value: unknown): Quality {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('质检设置不存在')
  const q = value as Quality
  for (const key of Object.keys(ranges) as (keyof typeof ranges)[]) {
    if (!Number.isInteger(q[key]) || q[key] < 0 || q[key] > ranges[key])
      throw new Error(`${titles[key]}的阈值应为 0 到 ${ranges[key]} 的整数`)
  }
  if ([q.numbers, q.overlap, q.unchanged].some((v) => typeof v !== 'boolean'))
    throw new Error('质检开关无效')
  parseGlossary(q.glossary)
  return {
    overlap: q.overlap,
    minMs: q.minMs,
    maxCps: q.maxCps,
    maxLines: q.maxLines,
    maxWidth: q.maxWidth,
    numbers: q.numbers,
    unchanged: q.unchanged,
    glossary: q.glossary,
  }
}
const segmenter =
  typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter('und', { granularity: 'grapheme' })
    : undefined
export function visibleText(s: string) {
  return s
    .replace(
      /<\/?(?:b|u|i|s|font|v|c|lang|ruby|rt)(?:[. \t][^<>\n]*)?>|<(?:\d{2,}:)?\d\d:\d\d\.\d{3}>/gi,
      '',
    )
    .replace(/&(?:amp|lt|gt|nbsp|lrm|rlm);/gi, (s) =>
      s.toLowerCase() === '&nbsp;'
        ? ' '
        : s.toLowerCase() === '&amp;'
          ? '&'
          : s.toLowerCase() === '&lt;'
            ? '<'
            : s.toLowerCase() === '&gt;'
              ? '>'
              : '',
    )
    .replace(/[\u200B\u200E\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/g, '')
}
function width(s: string) {
  const compact = s.replace(/\s/gu, '')
  if (/^[\x00-\x7f\u3000-\u303f\u3400-\u9fff\uff01-\uff60]*$/.test(compact)) return compact.length
  if (!segmenter) return Array.from(compact).length
  let n = 0
  for (const piece of segmenter.segment(s)) if (piece.segment.trim()) n++
  return n
}
export function textMetrics(s: string) {
  const lines = visibleText(s).split('\n')
  const widths = lines.map(width)
  return { lines: lines.length, chars: widths.reduce((a, b) => a + b, 0), longest: Math.max(...widths) }
}

function numeric(s: string) {
  // Keep signs, percentages, decimal points and leading zeroes. Treat only
  // well formed comma groups of three as thousands. Do not guess words or units.
  const canonical = s
    .normalize('NFKC')
    .replaceAll('−', '-')
    .replace(/(\d)\s+%/g, '$1%')
  const list =
    canonical.match(
      /\d+(?::\d{2}){1,2}(?!\d)|(?:(?<!\d)[+-])?(?:\d{1,3}(?:,\d{3})+(?!\d)|\d+)(?:\.\d+)?%?/g,
    ) ?? []
  return list.map((n) => n.replaceAll(',', '')).sort()
}
function mentions(hay: string, key: string) {
  // Avoid partial Latin and digit words, but allow embedded CJK terms.
  const ascii = (c: string | undefined) => !!c && /[a-z0-9_]/.test(c)
  const left = ascii(key[0]),
    right = ascii(key.at(-1))
  for (let i = hay.indexOf(key); i >= 0; i = hay.indexOf(key, i + 1)) {
    if ((!left || !ascii(hay[i - 1])) && (!right || !ascii(hay[i + key.length]))) return true
  }
  return false
}
const clip = (s: string) => (s.length > 70 ? s.slice(0, 69) + '…' : s)
function inspect(p: Project, row: number, prior: number, terms: Term[]) {
  const issues: Issue[] = []
  const cue = p.next[row],
    choice = p.decisions[row],
    q = p.quality
  const duration = cue.to - cue.from
  const add = (rule: Rule, message: string) => {
    const note = choice.exceptions?.[rule]
    issues.push({ row, rule, message, ...(note ? { note } : {}) })
  }
  if (q.overlap && prior >= 0 && cue.from < p.next[prior].to) {
    const ms = Math.min(cue.to, p.next[prior].to) - cue.from
    add('overlap', `与第 ${prior + 1} 条重叠 ${ms} 毫秒，请核对新版时间轴`)
  }
  if (duration < q.minMs) add('minMs', `仅 ${duration} 毫秒，建议至少 ${q.minMs} 毫秒`)
  if (!choice.text.trim()) return issues
  const { chars, lines, longest } = textMetrics(choice.text)
  if (q.maxCps && chars * 1000 > duration * q.maxCps)
    add('maxCps', `${((chars * 1000) / duration).toFixed(1)} 字/秒，超过 ${q.maxCps} 字/秒`)
  if (q.maxLines && lines > q.maxLines) add('maxLines', `共 ${lines} 行，超过 ${q.maxLines} 行`)
  if (q.maxWidth && longest > q.maxWidth)
    add('maxWidth', `最长一行 ${longest} 字，超过 ${q.maxWidth} 字`)
  const source = visibleText(cue.text),
    target = visibleText(choice.text)
  if (q.numbers) {
    const a = numeric(source).join('、'),
      b = numeric(target).join('、')
    if (a !== b)
      add('numbers', `原文 ${clip(a) || '无数字'}，译文 ${clip(b) || '无数字'}。请核对写法与单位`)
  }
  if (terms.length) {
    const a = fold(source),
      b = fold(target)
    const missing = terms.filter((t) => mentions(a, t.key) && !t.choices.some((c) => mentions(b, c)))
    if (missing.length)
      add(
        'glossary',
        missing
          .slice(0, 3)
          .map((t) => `${t.raw} → ${t.renderings.join(' / ')}`)
          .join('，') + (missing.length > 3 ? ` 等 ${missing.length} 项` : ''),
      )
  }
  if (q.unchanged) {
    const match = p.matches[row]
    const ids = choice.picked ? selectedRows(choice) : match.old
    if (
      ids.length &&
      ids.every((i) => p.translations[i].text) &&
      fold(visibleText(ids.map((i) => p.translations[i].text).join(' '))) === fold(target) &&
      fold(visibleText(ids.map((i) => p.old[i].text).join(' '))) !== fold(source)
    )
      add('unchanged', '新版原文有变化，译文仍与旧译相同。请核对增删、语气及数字')
  }
  return issues
}
// The latest finishing prior cue, not just the adjacent cue, may overlap.
// One representative per row keeps nested subtitles linear in size.
function earlierEnds(next: Cue[]) {
  const out = new Int32Array(next.length)
  let longest = -1
  next.forEach((c, i) => {
    out[i] = longest
    if (longest < 0 || c.to > next[longest].to) longest = i
  })
  return out
}
export function inspectProject(p: Project): Issue[] {
  return createInspector()(p)
}
// The editing UI keeps cue arrays, settings and individual decisions immutable.
// Reuse work only for that immutable lineage. File import, audit and tests can
// always call inspectProject for a clean, uncached assessment.
export function createInspector() {
  let last: Project | undefined,
    terms: Term[] = [],
    ends = new Int32Array(0)
  let rows: Issue[][] = [],
    result: Issue[] = []
  return (p: Project) => {
    if (p === last) return result
    const reset =
      !last ||
      p.quality !== last.quality ||
      p.old !== last.old ||
      p.next !== last.next ||
      p.translations !== last.translations ||
      p.matches !== last.matches
    if (reset) {
      terms = parseGlossary(p.quality.glossary)
      ends = earlierEnds(p.next)
      rows = []
    }
    const items: Issue[] = []
    for (let i = 0; i < p.next.length; i++) {
      if (reset || last!.decisions[i] !== p.decisions[i]) rows[i] = inspect(p, i, ends[i], terms)
      // The numeric context can change even for an otherwise unedited row.
      for (const item of rows[i]) items.push(item.rule === 'numbers' ? { ...item } : item)
    }
    last = p
    result = linkNumbers(p, items)
    return result
  }
}
function linkNumbers(p: Project, items: Issue[]) {
  // Echo a possible transfer to the next/previous line. Never discard a
  // warning: swapped prices and natural translation reordering look alike.
  const digits = items.filter((item) => item.rule === 'numbers')
  for (let k = 1; k < digits.length; k++) {
    const a = digits[k - 1],
      b = digits[k]
    if (a.neighbor !== undefined || b.row !== a.row + 1 || p.next[b.row].from - p.next[a.row].to > 1000)
      continue
    const sum = (x: string, y: string) =>
      numeric(visibleText(x))
        .concat(numeric(visibleText(y)))
        .sort()
        .join('/')
    if (
      sum(p.next[a.row].text, p.next[b.row].text) ===
      sum(p.decisions[a.row].text, p.decisions[b.row].text)
    ) {
      a.neighbor = b.row
      b.neighbor = a.row
    }
  }
  return items
}
export function exceptionDecision(d: Decision, rule: Rule, note?: string): Decision {
  if (
    note !== undefined &&
    (typeof note !== 'string' || !note.trim() || note.length > 180 || /[\0\r\n]/.test(note))
  )
    throw new Error('请填写 1 至 180 字的单行原因')
  const exceptions = { ...d.exceptions }
  if (note !== undefined) exceptions[rule] = note.trim()
  else delete exceptions[rule]
  const updated = { ...d }
  if (Object.keys(exceptions).length) updated.exceptions = exceptions
  else delete updated.exceptions
  return updated
}
// A numerical exception may rely on either immediate neighbor. Editing one
// invalidates the dependent note, atomically with the triggering operation.
export function adjacentRevocations(
  p: Project,
  changes: { i: number; before: Decision; after: Decision }[],
) {
  const affected = new Set<number>()
  const edited = new Set<number>()
  for (const step of changes) {
    edited.add(step.i)
    if (step.before.text !== step.after.text) {
      affected.add(step.i - 1)
      affected.add(step.i + 1)
    }
  }
  return [...affected].flatMap((i) => {
    const before = p.decisions[i]
    if (edited.has(i) || !before?.exceptions?.numbers) return []
    return [{ i, before, after: exceptionDecision(before, 'numbers'), typing: false }]
  })
}
export function reconfigure(p: Project, settings: Quality) {
  const quality = validateQuality(settings)
  const changed = rules.filter((k) => p.quality[k] !== quality[k])
  const decisions = p.decisions.map((d) => {
    if (!d.exceptions) return d
    for (const k of changed) if (d.exceptions?.[k]) d = exceptionDecision(d, k)
    return d
  })
  return { quality, decisions, changed }
}

export function qualityReport(p: Project, items = inspectProject(p)) {
  const open = items.filter((item) => !item.note)
  return {
    settings: p.quality,
    counts: {
      total: items.length,
      open: open.length,
      accepted: items.length - open.length,
      affectedRows: new Set(open.map((i) => i.row)).size,
    },
    items: items.map(({ row, rule, neighbor, ...rest }) => ({
      number: row + 1,
      startMs: p.next[row].from,
      endMs: p.next[row].to,
      rule,
      title: titles[rule],
      neighborNumber: neighbor === undefined ? undefined : neighbor + 1,
      ...rest,
    })),
  }
}
