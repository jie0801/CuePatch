import { diffChars } from 'diff'
import type { Cue } from './srt.ts'
import type { Match } from './align.ts'

export type Evidence = 'same' | 'fragment' | 'similar'
export interface Suggestion {
  old: number[]
  evidence: Evidence
  neighbor: boolean
}
interface Rated extends Suggestion {
  weight: number
}

const clean = (s: string) =>
  s
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}]/gu, '')
const actor = (s: string) =>
  s
    .match(/^\s*(?:<v\s+([^>]{1,32})>|([\p{L}][\p{L} .'-]{0,20})\s*[:：])/iu)
    ?.slice(1)
    .find(Boolean)
    ?.trim()
    .toLowerCase()
const middle = (cue: Cue) => (cue.from + cue.to) / 2
function upperBound(a: ArrayLike<number>, target: number) {
  let lo = 0,
    hi = a.length
  while (lo < hi) {
    const m = (lo + hi) >>> 1
    if (a[m] <= target) lo = m + 1
    else hi = m
  }
  return lo
}
function projectedTimes(old: Cue[], next: Cue[], matches: Match[]) {
  const stamps = next.map(middle)
  const pivots = matches.flatMap((m, row) =>
    m.kind === 'exact' || m.kind === 'context'
      ? [{ at: row, offset: middle(old[m.old[0]]) - stamps[row] }]
      : [],
  )
  if (!pivots.length) return stamps
  let n = 0
  return stamps.map((ms, i) => {
    while (n < pivots.length && pivots[n].at < i) n++
    const a = pivots[Math.max(0, n - 1)],
      b = pivots[Math.min(n, pivots.length - 1)]
    return ms + a.offset + ((b.offset - a.offset) * (i - a.at)) / Math.max(1, b.at - a.at)
  })
}

// One linked posting per UTF-16 offset instead of a Map of substring objects.
// Hash collisions are checked against the original text. Capped walks bound
// the cost of a lookup even if every line repeats the same three letters.
function postings(stream: string) {
  const capacity = 2 ** Math.min(19, Math.ceil(Math.log2(Math.max(256, stream.length))))
  const head = new Uint32Array(capacity),
    chain = new Uint32Array(stream.length)
  const bucket = (s: string, i: number) => {
    const x =
      Math.imul(s.charCodeAt(i), 73856093) ^
      Math.imul(s.charCodeAt(i + 1), 19349663) ^
      Math.imul(s.charCodeAt(i + 2), 83492791)
    return (x ^ (x >>> 16)) & (capacity - 1)
  }
  for (let i = stream.length - 3; i >= 0; i--) {
    const b = bucket(stream, i)
    chain[i] = head[b]
    head[b] = i + 1
  }
  return {
    bytes: head.byteLength + chain.byteLength,
    offsets(q: string, center: number, lo: number, hi: number) {
      const tally = new Map<number, number>()
      const local = stream.slice(lo, hi)
      const step = Math.max(1, Math.ceil((q.length - 2) / 48))
      for (let n = 0; n + 2 < q.length; n += step) {
        const seed = q.slice(n, n + 3)
        let hits = 0
        const occurrences: number[] = []
        for (let ptr = head[bucket(q, n)]; ptr && hits < 100; ptr = chain[ptr - 1], hits++) {
          if (!stream.startsWith(seed, ptr - 1)) continue
          occurrences.push(ptr - 1 - n)
        }
        // A truncated posting list would systematically favor the first
        // minutes. Keep rare seeds globally. For common seeds vote locally.
        const frequent = hits === 100
        if (frequent) {
          occurrences.length = 0
          let pos = local.indexOf(seed)
          while (pos >= 0 && occurrences.length < 96) {
            occurrences.push(lo + pos - n)
            pos = local.indexOf(seed, pos + 1)
          }
        }
        const weight = frequent ? 0.35 : 1 + 3 / Math.sqrt(1 + occurrences.length)
        for (const pos of occurrences) tally.set(pos, (tally.get(pos) ?? 0) + weight)
      }
      return [...tally].sort((a, b) => b[1] - a[1] || Math.abs(a[0] - center) - Math.abs(b[0] - center))
    },
  }
}

// Refine only a few promising diagonals. Count ordered runs, not incidental
// one-letter coincidences, and trim unrelated material at either end.
function refine(stream: string, q: string, offset: number) {
  const margin = Math.min(16, Math.max(3, Math.ceil(q.length * 0.2)))
  const start = Math.max(0, offset - margin)
  const region = stream.slice(start, offset + q.length + margin)
  const parts = diffChars(region, q, { maxEditLength: Math.min(100, 4 * margin + 4) })
  if (!parts) return
  let pos = start,
    left = -1,
    right = 0,
    covered = 0,
    longest = 0
  for (const part of parts) {
    if (part.added) continue
    const len = part.value.length
    if (!part.removed && len >= 2) {
      if (left === -1) left = pos
      right = pos + len
      covered += len
      longest = Math.max(longest, len)
    }
    pos += len
  }
  const score = (2 * covered) / (q.length + right - left)
  if (covered >= q.length * 0.71 && score >= 0.69 && longest >= Math.min(8, Math.ceil(q.length * 0.48)))
    return { left, right, score }
}

export function buildFinder(old: Cue[], next: Cue[], matches: Match[]) {
  const pieces = old.map((c) => clean(c.text))
  const full = new Map<string, number[]>()
  const starts: number[] = []
  let length = 0
  pieces.forEach((s, i) => {
    starts.push(length)
    length += s.length
    if (!s) return
    const ids = full.get(s)
    if (ids) ids.push(i)
    else full.set(s, [i])
  })
  const stream = pieces.join(''),
    seeds = postings(stream)
  const times = projectedTimes(old, next, matches)
  const clock = old.map((c) => c.from)
  const nextKeys = next.map((c) => clean(c.text))
  function suggest(row: number): Suggestion[] {
    const cue = next[row]
    const q = nextKeys[row]
    if (!cue || !q || matches[row].kind === 'exact') return []
    const when = times[row]
    const near = Math.max(0, upperBound(clock, when) - 1)
    const speaker = actor(cue.text)
    const best = new Map<string, Rated>()
    const prev = nextKeys[row - 1],
      after = nextKeys[row + 1]
    function add(a: number, b: number, evidence: Evidence, quality: number) {
      if (a < 0 || b < a || b >= old.length || b - a > 2) return
      const indices = Array.from({ length: b - a + 1 }, (_, i) => i + a)
      if (indices.some((i) => !pieces[i])) return
      const count = Number(!!prev && pieces[a - 1] === prev) + Number(!!after && pieces[b + 1] === after)
      const nearby = Math.abs((old[a].from + old[b].to) / 2 - when)
      const who = actor(old[a].text)
      const voice = speaker && who ? (speaker === who ? 0.04 : -0.08) : 0
      const weight = quality + 0.12 * count + 0.09 / (1 + nearby / 4500) + voice
      const key = a + '/' + b
      const former = best.get(key)
      if (!former || former.weight < weight)
        best.set(key, { old: indices, evidence, weight, neighbor: count > 0 })
    }
    const equal = full.get(q) ?? []
    const focus = upperBound(equal, near)
    for (const i of equal.slice(Math.max(0, focus - 32), focus + 32))
      add(i, i, old[i].text === cue.text ? 'same' : 'fragment', old[i].text === cue.text ? 1.12 : 1.04)
    const east = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(q)
    if (!equal.length && Array.from(q).length >= (east ? 4 : 8)) {
      const seedsAt = seeds.offsets(
        q,
        starts[near],
        starts[Math.max(0, near - 4)],
        starts[near + 7] ?? length,
      )
      // Local rescue for high-frequency grams past the posting walk cap.
      for (let i = Math.max(0, near - 3); i <= Math.min(old.length - 1, near + 3); i++) {
        const end = starts[Math.min(i + 3, old.length)] ?? length
        const local = stream.slice(starts[i], end).indexOf(q)
        if (local >= 0) seedsAt.unshift([starts[i] + local, 1])
      }
      for (const [s] of seedsAt) {
        if (s >= 0 && stream.startsWith(q, s))
          add(upperBound(starts, s) - 1, upperBound(starts, s + q.length - 1) - 1, 'fragment', 0.99)
        if (best.size > 32) break
      }
      if (!best.size && q.length <= 420) {
        const tried: number[] = []
        for (const [s, votes] of seedsAt) {
          if (tried.length >= 7 || votes < 1.3) break
          if (tried.some((t) => Math.abs(s - t) < 4)) continue
          tried.push(s)
          const m = refine(stream, q, s)
          if (m)
            add(
              upperBound(starts, m.left) - 1,
              upperBound(starts, m.right - 1) - 1,
              'similar',
              m.score * 0.9,
            )
        }
      }
    }
    return [...best.values()]
      .sort((a, b) => b.weight - a.weight || a.old[0] - b.old[0])
      .slice(0, 3)
      .map(({ old, evidence, neighbor }) => ({ old, evidence, neighbor }))
  }
  return { suggest, indexBytes: seeds.bytes }
}
