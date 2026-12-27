import type { Cue } from './srt.ts'
import { textError } from './srt.ts'

export type Extract = 'both' | 'first' | 'second'
export interface Anchor {
  source: number
  translation: number
} // one-based old track positions
export interface Calibration {
  mode: 'same' | 'offset' | 'linear'
  start: Anchor
  end: Anchor
  tolerance: number
}
export interface Options {
  line: Extract
  calibration?: Calibration
}
export interface Mapping {
  scale: number
  offset: number
  residual: number
  mapping: (number | null)[] // old index → translation index
  unmatched: number[]
  extra: number[]
}
export function selectedLines(cues: Cue[], line: Extract): Cue[] {
  if (line === 'both') return cues
  if (line !== 'first' && line !== 'second') throw new Error('取行设置无效')
  return cues.map((cue, i) => {
    const lines = cue.text.split('\n')
    if (lines.length !== 2) throw new Error(`旧译第 ${i + 1} 条并非两行，请选择保留全部行`)
    const text = lines[line === 'first' ? 0 : 1].trim()
    if (textError(text)) throw new Error(`旧译第 ${i + 1} 条所选行无效`)
    return { ...cue, text }
  })
}
export function sameClock(a: Cue[], b: Cue[]) {
  return a.length === b.length && a.every((c, i) => c.from === b[i].from && c.to === b[i].to)
}
export function driftRange(a: Cue[], b: Cue[]) {
  if (a.length !== b.length) return null
  const diffs = a.map(({ from }, i) => from - b[i].from).sort((x, y) => x - y)
  return { min: diffs[0], median: diffs[Math.floor(diffs.length / 2)], max: diffs.at(-1)! }
}
export function defaults(a: Cue[], b: Cue[]): Calibration {
  const stats = driftRange(a, b)
  const mode = !stats ? 'same' : stats.max - stats.min <= 20 ? 'offset' : 'linear'
  return {
    mode,
    start: { source: 1, translation: 1 },
    end: { source: a.length, translation: b.length },
    tolerance: 40,
  }
}
function anchor(a: Cue[], b: Cue[], pair: Anchor) {
  if (
    !pair ||
    !Number.isSafeInteger(pair.source) ||
    !Number.isSafeInteger(pair.translation) ||
    !a[pair.source - 1] ||
    !b[pair.translation - 1]
  )
    throw new Error('锚点条号超出范围')
  return { a: a[pair.source - 1].from, b: b[pair.translation - 1].from }
}
export function calibrate(a: Cue[], b: Cue[], cfg: Calibration): Mapping {
  if (
    !cfg ||
    !['same', 'offset', 'linear'].includes(cfg.mode) ||
    !Number.isInteger(cfg.tolerance) ||
    cfg.tolerance < 0 ||
    cfg.tolerance > 100
  )
    throw new Error('请选择校准方式，容差须为 0 到 100 毫秒的整数')
  if (a.length < 2 || b.length < 2) throw new Error('可用字幕不足两条，无法验证校准结果')
  let scale = 1,
    offset = 0
  const anchors: Anchor[] = []
  if (cfg.mode !== 'same') {
    const start = anchor(a, b, cfg.start)
    anchors.push(cfg.start)
    if (cfg.mode === 'linear') {
      const end = anchor(a, b, cfg.end)
      if (end.a - start.a < 5000 || end.b - start.b < 5000)
        throw new Error('两个锚点需前后有序，并相距至少 5 秒')
      scale = (end.a - start.a) / (end.b - start.b)
      if (scale < 0.94 || scale > 1.06) throw new Error('两处锚点推算的速度变化超过 6%，请检查选句')
      anchors.push(cfg.end)
    }
    offset = start.a - scale * start.b
  }
  const aligned = b.map((t) => ({ from: t.from * scale + offset, to: t.to * scale + offset }))
  // Sorted interval sweep. Limit the local scan on colliding starts to
  // avoid quadratic work. One-to-many and reversed mappings are rejected.
  let left = 0,
    previous = -1,
    residual = 0
  const mapping: (number | null)[] = [],
    unmatched: number[] = []
  const used = new Set<number>()
  const tol = cfg.tolerance + 0.00001
  a.forEach((s, i) => {
    while (left < aligned.length && aligned[left].from < s.from - tol) left++
    let found: number | null = null
    for (let k = left; k < aligned.length && aligned[k].from <= s.from + tol; k++) {
      if (k - left >= 128) throw new Error('时间区间过密，请先在原工具中拆分重叠轨道')
      if (Math.abs(s.to - aligned[k].to) > tol) continue
      if (found !== null || k <= previous)
        throw new Error(`第 ${i + 1} 条有多个匹配或顺序冲突，请缩小容差`)
      found = k
    }
    mapping.push(found)
    if (found === null) {
      unmatched.push(i)
      return
    }
    const t = aligned[found]
    previous = found
    used.add(found)
    residual = Math.max(residual, Math.abs(s.from - t.from), Math.abs(s.to - t.to))
  })
  for (const pair of anchors)
    if (mapping[pair.source - 1] !== pair.translation - 1)
      throw new Error('锚点的起止时间不能同时对齐，请检查条号或容差')
  if (used.size < 2 || used.size / Math.max(a.length, b.length) < 0.8)
    throw new Error(`仅 ${used.size} 对起止时间吻合。覆盖不足 80%，请重新选择锚点或先校时。`)
  const extra = b.flatMap((_, i) => (used.has(i) ? [] : [i]))
  return { scale, offset, residual, mapping, unmatched, extra }
}
