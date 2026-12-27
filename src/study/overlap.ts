import { readSrt } from '../srt.ts'
import type { Pair } from './protocol.ts'

// Three normalized adjacent cues are one window. Intern complete strings
// for exact comparisons, avoiding hashes and false matches on shared words.
// Only offsets leave this transient index, never the original text.
export function overlapProblem(pairs: Pair[]) {
  const codes = new Map<string, number>()
  type Index = { label: string; size: number; windows: Map<string, number> }
  const clips: Index[] = []
  for (const [i, pair] of pairs.entries())
    for (const side of ['A', 'B'] as const) {
      const label = `项目 ${i + 1}${side}`
      const tokens = readSrt(pair[side][2]).map(({ text }) => {
        const key = text
          .normalize('NFKC')
          .toLowerCase()
          .replace(/[\s\p{P}\p{Cf}]/gu, '')
        if (!key) return 0
        if (!codes.has(key)) codes.set(key, codes.size + 1)
        return codes.get(key)!
      })
      const windows = new Map<string, number>()
      for (let j = 0; j + 2 < tokens.length; j++) {
        const a = tokens[j],
          b = tokens[j + 1],
          c = tokens[j + 2]
        if (!a || !b || !c || (a === b && b === c)) continue
        const key = a + '/' + b + '/' + c
        if (!windows.has(key)) windows.set(key, j)
      }
      for (const earlier of clips) {
        const shorter = Math.min(earlier.size, tokens.length)
        const minimum = Math.max(3, Math.ceil(shorter / 4))
        const one = new Set<number>(),
          two = new Set<number>()
        let first = ''
        for (const [key, here] of windows) {
          const there = earlier.windows.get(key)
          if (there === undefined) continue
          if (!first)
            first = `${earlier.label} 第 ${there + 1} 条与${label} 第 ${here + 1} 条起有连续重复`
          for (let k = 0; k < 3; k++) {
            one.add(there + k)
            two.add(here + k)
          }
          if (Math.min(one.size, two.size) >= minimum)
            return first + `，共同片段覆盖短稿至少 ${minimum} 条。请更换素材，避免记忆影响计时。`
        }
      }
      clips.push({ label, size: tokens.length, windows })
    }
  return ''
}
