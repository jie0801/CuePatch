import type { Cue } from './srt.ts'

export type Kind =
  'exact' | 'context' | 'moved' | 'repeat' | 'edited' | 'added' | 'merge' | 'split' | 'manual'
export interface Match {
  kind: Kind
  old: number[]
}

function positions(keys: string[]) {
  const locations = new Map<string, number[]>()
  keys.forEach((key, i) => {
    if (!locations.has(key)) locations.set(key, [])
    locations.get(key)!.push(i)
  })
  return locations
}

// A unique string is safe to carry only if it crosses no other unique
// correspondence. Choosing an arbitrary longest subsequence could hide moves.
export function align(old: Cue[], next: Cue[]): Match[] {
  const key = (cue: Cue) => cue.text.normalize('NFC').trim()
  const a = old.map(key),
    b = next.map(key)
  const before = positions(a),
    after = positions(b)
  const pairs = b.flatMap((s, j) => {
    const hits = before.get(s)
    return hits?.length === 1 && after.get(s)!.length === 1 ? [{ i: hits[0], j }] : []
  })
  const crossed = new Set<number>()
  let high = -1,
    low = a.length
  for (const { i, j } of pairs) {
    if (i < high) crossed.add(j)
    high = Math.max(i, high)
  }
  for (let k = pairs.length - 1; k >= 0; --k) {
    const { i, j } = pairs[k]
    if (i > low) crossed.add(j)
    low = Math.min(i, low)
  }
  const rows: Match[] = b.map(() => ({ kind: 'added', old: [] }))
  for (const { i, j } of pairs) rows[j] = { kind: crossed.has(j) ? 'moved' : 'exact', old: [i] }
  const reserved = new Set(pairs.map((p) => p.i))
  const anchors = pairs.filter((p) => !crossed.has(p.j))
  // A unique phrase in an unrelated scene can have a different translation.
  // Keep it as a structural anchor but require review without local evidence.
  const sameSequence = a.length === b.length && a.every((s, i) => s === b[i])
  if (!sameSequence)
    anchors.forEach(({ i, j }, k) => {
      const radius = Array.from(compact(b[j])).length <= 6 ? 1 : 3
      const supported = [anchors[k - 1], anchors[k + 1]].some(
        (pair) => pair && Math.abs(pair.i - i) <= radius && Math.abs(pair.j - j) <= radius,
      )
      if (!supported) rows[j].kind = 'context'
    })
  let ai = 0,
    bj = 0
  let budget = 300_000
  for (const { i, j } of [...anchors, { i: a.length, j: b.length }]) {
    const left: number[] = [],
      right: number[] = []
    for (; ai < i; ++ai) if (!reserved.has(ai)) left.push(ai)
    for (; bj < j; ++bj) if (rows[bj].kind !== 'moved') right.push(bj)
    ai = i + 1
    bj = j + 1
    if (!left.length || !right.length) continue
    // A missing anchor in a long rewrite should cost review time, not unbounded RAM.
    const cost = left.length * right.length
    if (cost > Math.min(100_000, budget)) {
      for (const n of right) rows[n].kind = 'manual'
      continue
    }
    budget -= cost
    fillGap(
      left.map((k) => a[k]),
      right.map((k) => b[k]),
      (j, kind, ...indices) => {
        rows[right[j]] = { kind, old: indices.map((i) => left[i]) }
      },
    )
    // A short utterance can be retained inside a much longer one. Dice alone
    // may miss it. Only suggest a whole phrase in an isolated, bounded gap.
    if (
      left.length === 1 &&
      right.length === 1 &&
      i < a.length &&
      j < b.length &&
      left[0] === i - 1 &&
      right[0] === j - 1 &&
      rows[j - 1].kind === 'added' &&
      rows[j - 2]?.old[0] === i - 2 &&
      rows[j - 2].kind === 'exact' &&
      rows[j].kind === 'exact' &&
      sharesPhrase(a[i - 1], b[j - 1])
    )
      rows[j - 1] = { kind: 'edited', old: [i - 1] }
  }
  // If a repeat lies across a cut, point to the reference search. The first
  // occurrence is not necessarily relevant, especially in long repeated runs.
  b.forEach((s, j) => {
    if (before.has(s) && rows[j].kind === 'added') rows[j].kind = 'repeat'
  })
  return rows
}

const compact = (s: string) => s.toLowerCase().replace(/[\s\p{P}]/gu, '')
function sharesPhrase(a: string, b: string) {
  const [short, long] = [a, b]
    .map((s) =>
      s
        .toLowerCase()
        .replace(/[\s\p{P}]+/gu, ' ')
        .trim(),
    )
    .sort((x, y) => x.length - y.length)
  return short.length >= 2 && (' ' + long + ' ').includes(' ' + short + ' ')
}
function bigrams(s: string): Set<string> {
  const letters = Array.from(s.slice(0, 240))
  const grams = new Set<string>()
  for (let i = 1; i < letters.length; ++i) grams.add(letters[i - 1] + letters[i])
  return grams
}

function similarity(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0
  if (a.size > b.size) return similarity(b, a)
  let common = 0
  for (const g of a) if (b.has(g)) common++
  return (2 * common) / (a.size + b.size)
}

// Maximum-weight non-crossing suggestions in a gap. Skips are free. Edited
// pairs must beat the minimum Dice score and compete with splits and merges.
// These scores order references only; none can authorize an export.
function fillGap(a: string[], b: string[], put: (j: number, kind: Kind, ...old: number[]) => void) {
  const x = a.map(compact),
    y = b.map(compact)
  const gx = x.map(bigrams),
    gy = y.map(bigrams)
  const w = b.length + 1,
    size = (a.length + 1) * w
  const score = new Float64Array(size)
  const direction = new Uint8Array(size)
  const skipA = 1,
    skipB = 2,
    pair = 3,
    split = 4,
    merge = 5
  for (let i = 0; i < a.length; ++i) {
    for (let j = 0; j < b.length; ++j) {
      const k = (i + 1) * w + j + 1
      const up = score[k - w],
        left = score[k - 1]
      let best = Math.max(up, left)
      let op = up >= left ? skipA : skipB
      const sim = x[i] === y[j] && x[i] ? 1 : similarity(gx[i], gy[j])
      const weight = a[i] === b[j] ? 2 : sim >= 0.43 ? sim : 0
      if (score[k - w - 1] + weight > best) {
        best = score[k - w - 1] + weight
        op = pair
      }
      if (j && y[j - 1] && y[j] && x[i] === y[j - 1] + y[j] && score[k - w - 2] + 1.8 > best) {
        best = score[k - w - 2] + 1.8
        op = split
      }
      if (i && x[i - 1] && x[i] && y[j] === x[i - 1] + x[i] && score[k - 2 * w - 1] + 1.8 > best) {
        best = score[k - 2 * w - 1] + 1.8
        op = merge
      }
      score[k] = best
      direction[k] = op
    }
  }
  let i = a.length,
    j = b.length
  while (i && j) {
    switch (direction[i * w + j]) {
      case skipA:
        i--
        break
      case skipB:
        j--
        break
      case pair:
        i--
        j--
        put(j, a[i] === b[j] ? 'repeat' : 'edited', i)
        break
      case split:
        i--
        put(--j, 'split', i)
        put(--j, 'split', i)
        break
      case merge:
        put(--j, 'merge', i - 2, i - 1)
        i -= 2
        break
      default:
        throw new Error('对齐路径异常')
    }
  }
}
