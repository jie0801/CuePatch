// Real revisions, source only. The reference is a proxy, never a gold translation.
import assert from 'node:assert/strict'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { align } from '../src/align.ts'
import { buildFinder } from '../src/suggestions.ts'
import type { Suggestion } from '../src/suggestions.ts'
import { readSrt } from '../src/srt.ts'
import type { Cue } from '../src/srt.ts'

const list: { before: string; after: string; sources: string[] } = JSON.parse(
  await readFile('scripts/recut-files.json', 'utf8'),
)
const folder = 'test-results/recut'
const fetchSource = process.argv.includes('--fetch')
const holdout = process.argv.includes('--holdout')
const label = process.argv.includes('--sample')
const examples: object[] = []
if (fetchSource) await mkdir(folder, { recursive: true })

async function getFile(name: string, rev: 'before' | 'after') {
  const local = `${folder}/${name.slice(0, 2)}-${rev}.srt`
  if (fetchSource) {
    const url = `https://raw.githubusercontent.com/huggingface/course/${list[rev]}/subtitles/en/${encodeURIComponent(name)}`
    const response = await fetch(url, { signal: AbortSignal.timeout(30000) })
    assert.equal(response.status, 200)
    await writeFile(local, new Uint8Array(await response.arrayBuffer()))
  }
  return readFile(local, 'utf8')
}
// Deliberately independent from the application. UTF-16 positions are used
// only to look up row ownership, the short-string cutoff counts code points.
function makeOracle(old: Cue[]) {
  const clean = (str: string) =>
    str
      .normalize('NFC')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\p{M}]/gu, '')
  const owners: number[] = []
  const whole = old
    .map((c, i) => {
      const plain = clean(c.text)
      for (let j = 0; j < plain.length; j++) owners.push(i)
      return plain
    })
    .join('')
  return (cue: Cue): number[] | undefined => {
    const q = clean(cue.text)
    if (Array.from(q).length < 12) return
    const start = whole.indexOf(q)
    if (start === -1 || whole.indexOf(q, start + 1) >= 0) return
    const from = owners[start],
      to = owners[start + q.length - 1]
    return Array.from({ length: to - from + 1 }, (_, k) => from + k)
  }
}
function nearest(old: Cue[], c: Cue) {
  const dist = (i: number) => Math.abs(old[i].from + old[i].to - c.from - c.to)
  return old.reduce((a, _, i) => (dist(i) < dist(a) ? i : a), 0)
}
function sample(unscored: number[]) {
  const count = Math.min(4, unscored.length)
  return Array.from(
    { length: count },
    (_, i) => unscored[Math.floor(((i + 0.5) * unscored.length) / count)],
  )
}
function metrics() {
  return { rows: 0, workbench: 0, midpoint: 0, first: 0, top3: 0, abstain: 0 }
}
type Summary = ReturnType<typeof metrics>
function add(
  sum: Summary,
  expected: number[],
  previous: number[],
  time: number,
  candidates: Suggestion[],
) {
  const hit = (v: number[]) => v.length === expected.length && v.every((i, k) => i === expected[k])
  sum.rows++
  sum.workbench += Number(hit(previous))
  sum.midpoint += Number(hit([time]))
  sum.first += Number(!!candidates.length && hit(candidates[0].old))
  sum.top3 += Number(candidates.some((c) => hit(c.old)))
  sum.abstain += Number(!candidates.length)
}
const total = metrics(),
  crossing = metrics()
let pending = 0,
  revised = 0
const excluded: string[] = []
const files: object[] = []
const annotations: Record<string, Record<number, number[] | null>> = JSON.parse(
  await readFile('scripts/recut-review.json', 'utf8'),
)
const difficult = { positive: metrics(), none: 0, spurious: 0, ambiguous: 0, details: [] as object[] }
for (const name of list.sources) {
  const id = name.slice(0, 2)
  if (Number(id) >= 6 !== holdout) continue
  const raw = await getFile(name, 'before')
  const after = await getFile(name, 'after')
  if (id === '02') {
    assert.throws(() => readSrt(raw))
    excluded.push(id)
    continue
  }
  const old = readSrt(raw),
    next = readSrt(after)
  const spans = makeOracle(old)
  const baseline = align(old, next)
  const finder = label ? null : buildFinder(old, next, baseline)
  const missing: number[] = []
  const file = metrics()
  let review = 0
  next.forEach((c, i) => {
    if (baseline[i].kind === 'exact') return
    review++
    const expected = spans(c)
    if (!expected) {
      missing.push(i)
      return
    }
    if (label) return
    const time = nearest(old, c)
    const candidates = finder!.suggest(i)
    for (const sum of [file, total, ...(expected.length > 1 ? [crossing] : [])])
      add(sum, expected, baseline[i].old, time, candidates)
  })
  if (label)
    for (const i of sample(missing)) {
      const n = nearest(old, next[i])
      const context = old.flatMap((c, k) =>
        Math.abs(k - n) <= 2 ? [`${k + 1} (${c.from}-${c.to}) ${c.text.replaceAll('\n', ' ')}`] : [],
      )
      examples.push({ id, row: i + 1, new: next[i], context })
    }
  if (holdout && !label) {
    const selected = sample(missing)
    assert.deepEqual(
      selected.map((i) => i + 1),
      Object.keys(annotations[id]).map(Number),
    )
    for (const i of selected) {
      const reference = annotations[id][i + 1]
      const guesses = finder!.suggest(i)
      const time = nearest(old, next[i])
      const previous = baseline[i].old
      if (!reference) difficult.ambiguous++
      else if (!reference.length) {
        difficult.none++
        difficult.spurious += Number(guesses.length > 0)
      } else {
        add(
          difficult.positive,
          reference.map((n) => n - 1),
          previous,
          time,
          guesses,
        )
      }
      difficult.details.push({
        id,
        row: i + 1,
        reference,
        previous: previous.map((n) => n + 1),
        midpoint: time + 1,
        guesses: guesses.map((c) => c.old.map((n) => n + 1)),
      })
    }
  }
  pending += review
  revised += next.length
  files.push({ id, old: old.length, revised: next.length, pending: review, proxy: file })
}
const result = {
  set: holdout ? 'holdout' : 'development',
  excluded,
  revised,
  pending,
  proxy: total,
  crossing,
  difficult: holdout ? difficult : undefined,
  files,
}
console.log(JSON.stringify(label ? examples : result, null, 2))
if (holdout && !label) {
  assert.equal(total.rows, 469)
  assert.ok(total.top3 / total.rows >= 0.9)
  assert.ok((total.top3 - Math.max(total.workbench, total.midpoint)) / total.rows >= 0.15)
  assert.equal(difficult.positive.rows, 23)
  assert.equal(difficult.spurious, 0)
}
