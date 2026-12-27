import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import { platform, arch } from 'node:os'
import { writeSrt, readSrt } from '../src/srt.ts'
import { openProject, approve, deliver } from '../src/project.ts'
import type { Files } from '../src/project.ts'
import { save, restore } from '../src/session.ts'
import type { Kind } from '../src/align.ts'

// Ground truth is constructed by applying labelled operations, not inferred
// from the aligner's output. Distinct IDs make accidental carry-overs visible.
type Label = { source: string; answer: string; kind: Kind; refs: number[] }
function corpus(n: number) {
  const before: string[] = [],
    translations: string[] = [],
    after: Label[] = []
  function old(src: string) {
    const i = before.length
    before.push(src)
    translations.push(`旧译第 ${i + 1} 句。`)
    return i
  }
  function revised(source: string, kind: Kind, refs: number[] = []) {
    const answer = kind === 'exact' ? translations[refs[0]] : `人工核对的第 ${after.length + 1} 句。`
    after.push({ source, answer, kind, refs })
  }
  // 20 old and 20 new per block. Each operation is flanked by stable cues.
  for (let block = 0; block < n / 20; block++) {
    const stable = () => {
      const src = `Station ${block}, reading ${before.length} is ready.`
      revised(src, 'exact', [old(src)])
    }
    stable()
    revised(`Station ${block} received 79 messages.`, 'edited', [
      old(`Station ${block} received 78 messages.`),
    ])
    stable()
    revised(`A separate note for station ${block}.`, 'added')
    stable()
    old(`The old map of ${block} was removed.`)
    stable()
    revised('再等一下。', 'repeat', [old('再等一下。')])
    stable()
    const x = `海拔 ${block} 米，`,
      y = `风速 ${block} 米每秒。`
    const i = old(x + y)
    revised(x, 'split', [i])
    revised(y, 'split', [i])
    stable()
    const l = `Light ${block} is on.`,
      r = `Turn to channel ${block}.`
    revised(l + ' ' + r, 'merge', [old(l), old(r)])
    stable()
    const a = `Second visit ${block}.`,
      b = `First visit ${block}.`
    const left = old(b),
      right = old(a)
    revised(a, 'moved', [right])
    revised(b, 'moved', [left])
    for (let n = 0; n < 5; n++) stable()
  }
  assert.equal(before.length, n)
  assert.equal(after.length, n)
  const track = (list: string[], v2 = false) =>
    list.map((text, i) => {
      const from = (v2 ? 4050 : 800) + i * (v2 ? 2377 : 2200)
      return { text, from, to: from + (v2 ? 2050 : 1888) }
    })
  const input: Files = [
    { name: 'before.srt', raw: writeSrt(track(before)) },
    { name: 'approved.srt', raw: writeSrt(track(translations)) },
    {
      name: 'after.srt',
      raw: writeSrt(
        track(
          after.map((a) => a.source),
          true,
        ),
      ),
    },
  ]
  return {
    input,
    after,
    expected: track(
      after.map((a) => a.answer),
      true,
    ),
  }
}

const dataset = corpus(3000)
const round = (num: number) => Number(num.toFixed(2))
function run() {
  const start = performance.now()
  const p = openProject(dataset.input)
  const aligned = performance.now()
  let reused = 0,
    incorrect = 0,
    paired = 0,
    eligible = 0
  const kinds: Partial<Record<Kind, number>> = {}
  dataset.after.forEach(({ kind, refs, answer }, i) => {
    const m = p.matches[i]
    kinds[kind] = (kinds[kind] || 0) + 1
    const correct = m.old.length === refs.length && refs.every((ref, k) => m.old[k] === ref)
    if (correct && kind === m.kind) paired++
    if (kind === 'exact') eligible++
    if (p.decisions[i].status === 'auto') {
      reused++
      if (!correct || kind !== 'exact' || p.decisions[i].text !== answer) incorrect++
    } else p.decisions[i] = approve(answer)
  })
  const file = save(p, 2)
  const { project } = restore(file)
  const result = readSrt(deliver(project))
  const end = performance.now()
  assert.deepEqual(result, dataset.expected)
  assert.equal(incorrect, 0)
  assert.ok(reused / eligible >= 0.95)
  assert.equal(paired, dataset.after.length)
  return {
    open: round(aligned - start),
    total: round(end - start),
    eligible,
    reused,
    incorrect,
    paired,
    kinds,
  }
}
const first = run()
const runs = [first, ...Array.from({ length: 6 }, run)]
const stats = (key: 'open' | 'total') => {
  const values = runs.map((r) => r[key])
  const sorted = [...values].sort((a, b) => a - b)
  return { samples: values, median: sorted[3], max: sorted.at(-1) }
}
const { eligible, reused, incorrect, paired, kinds } = first
console.log(
  JSON.stringify(
    {
      platform: platform() + ' ' + arch(),
      node: process.version,
      cues: dataset.after.length,
      labels: kinds,
      eligible,
      reused,
      incorrect,
      correctKindAndReferences: paired,
      finalMatches: dataset.expected.length,
      openMs: stats('open'),
      endToEndMs: stats('total'),
    },
    null,
    2,
  ),
)
assert.ok(stats('total').median < 2000, 'End-to-end median exceeded 2 seconds')
