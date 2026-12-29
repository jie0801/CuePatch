// Five independent edits in one course. No human timing is inferred from Git.
// The public Apache-2.0 corpus is fetched only by explicit --fetch.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { strict as assert } from 'node:assert'
import { openProject } from '../src/project.ts'
import { compareTracks } from '../src/compare.ts'
import { repeatGroups } from '../src/repeats.ts'
import { readSrt, writeSrt } from '../src/srt.ts'
import type { Cue } from '../src/srt.ts'

const pairs = [
  [
    '00_welcome-to-the-hugging-face-course.srt',
    '78a357611b2af5bd52030f1aa0af37669236caa2',
    'af0c221e078e8af7002dd16998b9cb5a3b412fd3',
  ],
  [
    '33_the-push-to-hub-api-(pytorch).srt',
    '146bdea331b3f4dc06260cd250ca14caa60a96c9',
    '38425021662f68d6aa8ade516c5252100e16d474',
  ],
  [
    '41_text-embeddings-&-semantic-search.srt',
    'd229ff7e1714ebe4c631226dbf010a636f67a1aa',
    'ac8a0ab64c5f6f347def5180cad9366c13d0135f',
  ],
  [
    '59_data-processing-for-translation.srt',
    '4c247e7e8c22471fc904fda4534faf29669a5bda',
    'f0e56ea47226487cd5f139506f04f2d2d4ca66fd',
  ],
  [
    '62_what-is-the-rouge-metric.srt',
    'e42c6e29abcdf7f6e894f082c317bf60095f9b65',
    'b771e83170bcd6f00e3db9a84233bd72d7961c75',
  ],
]
const cache = 'test-results/hf'
const compareStats = {
  realChanges: 0,
  flagged: 0,
  simulatedRemovals: 0,
  spuriousAfterRemoval: 0,
  naiveAfterRemoval: 0,
}
const grouped: { id: string; groups: number[][]; single: number[]; steps: number }[] = []
await mkdir(cache, { recursive: true })
const timeKey = (cue: Cue) => cue.from + '-' + cue.to
const results: {
  id: string
  source: string
  before: string
  entries: number
  changed: number[]
  missing: number[]
  wrong: number[]
  review: number[]
  unchangedReview: number[]
  targetChanged: number[]
  auto: number
}[] = []
for (const [name, before, after] of pairs) {
  const id = name.slice(0, 2)
  async function get(part: string, ref: string, language: string) {
    const file = `${cache}/${id}-${part}.srt`
    if (process.argv.includes('--fetch')) {
      const response = await fetch(
        `https://raw.githubusercontent.com/huggingface/course/${ref}/subtitles/${language}/${encodeURIComponent(name)}`,
        { signal: AbortSignal.timeout(30000) },
      )
      assert.equal(response.status, 200)
      await writeFile(file, new Uint8Array(await response.arrayBuffer()))
    }
    return { name: part + '.srt', raw: await readFile(file, 'utf8') }
  }
  const old = await get('old', before, 'en'),
    trans = await get('trans', before, 'zh-CN')
  const next = await get('new', after, 'en'),
    updated = await get('target', after, 'zh-CN')
  // This repository explicitly stores a localized line followed by its English original.
  const bilingual = readSrt(trans.raw)
  assert.ok(bilingual.every((c) => c.text.split('\n').length === 2))
  const projected = {
    name: 'translation.srt',
    raw: writeSrt(bilingual.map((c) => ({ ...c, text: c.text.split('\n')[0] }))),
  }
  const p = openProject([old, projected, next])
  const raw = openProject([old, trans, next])
  assert.deepEqual(p.matches, raw.matches)
  const extracted = openProject([old, trans, next], false, { line: 'first' })
  assert.deepEqual(p.decisions, extracted.decisions)
  const updatedText = readSrt(updated.raw)
  const index = new Map(p.old.map((cue, i) => [timeKey(cue), i]))
  const changed: number[] = [],
    missing: number[] = [],
    wrong: number[] = [],
    review: number[] = [],
    unchangedReview: number[] = []
  const targetChanged: number[] = []
  p.next.forEach((cue, i) => {
    const o = index.get(timeKey(cue))
    const held = p.decisions[i].status === 'pending'
    if (held) review.push(i + 1)
    if (o === undefined) {
      missing.push(i + 1)
      return
    }
    const differs = p.old[o].text !== cue.text
    if (differs) changed.push(i + 1)
    else if (held) unchangedReview.push(i + 1)
    if (
      !held &&
      (differs || p.matches[i].old[0] !== o || p.decisions[i].text !== p.translations[o].text)
    )
      wrong.push(i + 1)
    if (updatedText[i]?.text !== bilingual[o].text) targetChanged.push(i + 1)
  })
  // This corpus shares a timeline, so exact changes can be checked independently
  // by timecode. Test a controlled deletion on the newer file separately.
  const left = { format: 'srt' as const, cues: p.old },
    right = { format: 'srt' as const, cues: p.next }
  const diff = compareTracks(left, right)
  compareStats.realChanges += changed.length
  compareStats.flagged += diff.check.length
  assert.deepEqual(
    diff.check.map((row) => row.next! + 1),
    changed,
  )
  assert.equal(diff.timing.length + diff.unused.length, 0)
  const shortened = { ...right, cues: right.cues.filter((_, i) => i !== 4) }
  const removed = compareTracks(right, shortened)
  assert.deepEqual(
    removed.unused.flatMap((row) => row.old),
    [4],
  )
  assert.equal(removed.same.length, shortened.cues.length)
  compareStats.simulatedRemovals++
  compareStats.spuriousAfterRemoval += removed.check.length
  compareStats.naiveAfterRemoval += shortened.cues.filter(
    (cue, i) => cue.text !== right.cues[i].text,
  ).length
  const groups = repeatGroups(extracted).map((g) => g.rows.map((i) => i + 1))
  const covered = groups.flat()
  assert.ok(covered.every((row) => unchangedReview.includes(row)))
  const single = review.filter((i) => !covered.includes(i))
  grouped.push({ id, groups, single, steps: single.length + groups.length })
  results.push({
    id,
    source: 'https://github.com/huggingface/course/commit/' + after,
    before,
    entries: p.next.length,
    changed,
    missing,
    wrong,
    review,
    unchangedReview,
    targetChanged,
    auto: p.next.length - review.length,
  })
}
const sum = (key: 'changed' | 'missing' | 'wrong' | 'review' | 'unchangedReview') =>
  results.reduce((n, r) => n + r[key].length, 0)
const summary = {
  entries: results.reduce((n, r) => n + r.entries, 0),
  auto: results.reduce((n, r) => n + r.auto, 0),
  changed: sum('changed'),
  missing: sum('missing'),
  wrong: sum('wrong'),
  review: sum('review'),
  unchangedReview: sum('unchangedReview'),
}
console.log(
  JSON.stringify(
    { summary, compareStats, results, grouped, steps: grouped.reduce((n, g) => n + g.steps, 0) },
    null,
    2,
  ),
)
assert.equal(summary.wrong, 0)
assert.equal(summary.missing, 0)
assert.equal(summary.entries, 450)
assert.equal(summary.changed, 11)
