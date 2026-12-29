import { align } from './align.ts'
import type { Kind, Match } from './align.ts'
import { indexText, labels } from './presentation.ts'
import { stamp } from './srt.ts'
import type { Track } from './vtt.ts'

export type Group = 'check' | 'timing' | 'same' | 'unused'
export type Difference = {
  kind: Kind | 'markup' | 'unused'
  old: number[]
  next?: number
}
export type Comparison = Record<Group, Difference[]>
export const groups: Group[] = ['check', 'timing', 'same', 'unused']
export const groupNames: Record<Group, string> = {
  check: '需查看',
  timing: '仅调时',
  same: '未变化',
  unused: '旧版未配对',
}

export function rowLabel(row: Difference) {
  if (row.kind === 'markup') return '标记变化'
  if (row.kind === 'unused') return groupNames.unused
  return labels[row.kind]
}

// Compare the visible payload and per-cue settings, never raw bytes, cue IDs
// or document-level styles. Keep WebVTT voice tags visible as plain text.
export function payload(track: Track, i: number) {
  const row = track.document?.rows[i]
  const text = track.cues[i].text
  return row ? row.prefix + text + row.suffix : text
}

export function timing(track: Track, i: number) {
  const { from, to } = track.cues[i]
  const settings = track.document?.rows[i].settings
  return stamp(from) + ' – ' + stamp(to) + (settings ? ' ' + settings : '')
}

// An isolated or repeated line can be unchanged even if its translation
// needs review. A single cue at that exact start in each sorted track
// makes the text/timing comparison unambiguous.
function uniqueStart(track: Track, i: number) {
  const rows = track.cues
  return rows[i - 1]?.from !== rows[i].from && rows[i + 1]?.from !== rows[i].from
}
export function compareTracks(before: Track, after: Track): Comparison {
  const a = before.cues
  const b = after.cues
  // Equal sequences have no ambiguity for a positional diff, even with
  // repeated words. The editor still makes its own translation decisions.
  const identical = a.length === b.length && b.every((cue, i) => cue.text === a[i].text)
  const matches: Match[] = identical ? b.map((_, i) => ({ kind: 'exact', old: [i] })) : align(a, b)
  const result: Comparison = { check: [], timing: [], same: [], unused: [] }
  const used = new Set<number>()
  matches.forEach(({ kind, old }, next) => {
    for (const i of old) used.add(i)
    const i = old[0]
    let group: Group = 'check'
    if (
      (kind === 'repeat' || kind === 'context') &&
      old.length === 1 &&
      a[i].from === b[next].from &&
      a[i].to === b[next].to &&
      uniqueStart(before, i) &&
      uniqueStart(after, next) &&
      a[i].text === b[next].text
    )
      kind = 'exact'
    if (kind === 'exact') {
      const sameMarkup =
        payload(before, i) === payload(after, next) &&
        (before.document?.rows[i].settings ?? '') === (after.document?.rows[next].settings ?? '')
      if (!sameMarkup) {
        result.check.push({ kind: a[i].text === b[next].text ? 'markup' : 'edited', old, next })
        return
      }
      group = a[i].from === b[next].from && a[i].to === b[next].to ? 'same' : 'timing'
    }
    result[group].push({ kind, old, next })
  })
  a.forEach((_, i) => {
    if (!used.has(i)) result.unused.push({ kind: 'unused', old: [i] })
  })
  return result
}

export function changeReport(before: Track, after: Track, result: Comparison) {
  const lines = [
    'CuePatch · 字幕差异',
    groups.map((g) => groupNames[g] + ' ' + result[g].length).join(' · '),
    '未配对的旧句不一定已删除。未变化的正文已省略。',
  ]
  function add(sign: string, track: Track, i: number) {
    lines.push(sign + ' ' + indexText(i) + '  ' + timing(track, i), payload(track, i))
  }
  for (const g of groups) {
    if (g === 'same' || !result[g].length) continue
    lines.push('', '── ' + groupNames[g] + ' ──')
    for (const row of result[g]) {
      lines.push('', rowLabel(row))
      for (const i of row.old) add('−', before, i)
      if (row.next !== undefined) add('+', after, row.next)
    }
  }
  return lines.join('\n') + '\n'
}
