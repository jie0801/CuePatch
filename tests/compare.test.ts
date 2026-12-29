import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { changeReport, compareTracks, groups, payload } from '../src/compare.ts'
import type { Comparison } from '../src/compare.ts'
import { readTrack } from '../src/vtt.ts'
import type { Track } from '../src/vtt.ts'

function track(text: string[], offset = 0): Track {
  return {
    format: 'srt',
    cues: text.map((text, i) => ({ text, from: 2000 * i + offset, to: 2000 * i + offset + 1200 })),
  }
}

function validate(before: Track, after: Track, result: Comparison) {
  const rows = [...result.check, ...result.timing, ...result.same]
  assert.deepEqual(
    rows.map((r) => r.next).sort((a, b) => a! - b!),
    after.cues.map((_, i) => i),
  )
  const used = new Set(rows.flatMap((r) => r.old))
  assert.deepEqual(
    result.unused.flatMap((r) => r.old),
    before.cues.flatMap((_, i) => (used.has(i) ? [] : [i])),
  )
  for (const r of [...result.same, ...result.timing]) {
    assert.equal(r.old.length, 1)
    assert.equal(payload(before, r.old[0]), payload(after, r.next!))
  }
}
test('two-source Lighthouse counts a split twice and an unmatched old cue separately', () => {
  const [a, b] = [1, 2].map((n) =>
    readTrack(readFileSync('examples/lighthouse.v' + n + '.en.srt', 'utf8'), 'example'),
  )
  const diff = compareTracks(a, b)
  validate(a, b, diff)
  assert.deepEqual(
    groups.map((g) => diff[g].length),
    [7, 11, 0, 1],
  )
  assert.deepEqual(
    diff.check.map((r) => r.next),
    [2, 4, 6, 7, 9, 10, 13],
  )
  assert.deepEqual(
    diff.check.map((r) => r.kind),
    ['edited', 'added', 'merge', 'repeat', 'split', 'split', 'repeat'],
  )
  assert.equal(diff.check[4].old[0], diff.check[5].old[0])
  assert.equal(diff.check[2].old.length, 2)
  const text = changeReport(a, b, diff)
  for (const i of diff.unused) assert.ok(text.includes(a.cues[i.old[0]].text))
  for (const cue of b.cues) assert.ok(text.includes(cue.text))
})
test('same text, retiming and a missing cue do not cascade into hundreds of edits', () => {
  const a = track(Array.from({ length: 800 }, (_, i) => 'A distinct sentence ' + i + '.'))
  const b = { ...a, cues: a.cues.filter((_, i) => i !== 4) }
  const diff = compareTracks(a, b)
  validate(a, b, diff)
  assert.deepEqual(
    groups.map((g) => diff[g].length),
    [0, 0, 799, 1],
  )
  assert.deepEqual(diff.unused[0].old, [4])
  const report = changeReport(a, b, diff)
  assert.ok(report.includes(a.cues[4].text))
  assert.ok(!report.includes(a.cues[5].text))
  const reverse = compareTracks(b, a)
  validate(b, a, reverse)
  assert.deepEqual(reverse.check, [{ kind: 'added', old: [], next: 4 }])
})
test('identical repeated dialogue uses positions for a diff, without changing reuse rules', () => {
  const rows = Array(12000).fill('Again.')
  const a = track(rows),
    b = track(rows, 70)
  const diff = compareTracks(a, b)
  validate(a, b, diff)
  assert.equal(diff.timing.length, 12000)
  assert.equal(compareTracks(a, a).same.length, 12000)
  // The swapped lines changed order. C kept its timing and wording.
  const c = track(['A', 'B', 'C']),
    d = track(['B', 'A', 'C'])
  assert.deepEqual(
    compareTracks(c, d).check.map((r) => r.kind),
    ['moved', 'moved'],
  )
})
test('same words with WebVTT voice or settings changes stay visible, cue IDs alone do not', () => {
  const vtt = (who: string, settings = '', id = 'speaker') =>
    readTrack(
      'WEBVTT\n\n' + id + '\n00:00.000 --> 00:03.000' + settings + '\n<v ' + who + '>Hello.\n',
      'track',
    )
  const a = vtt('Alex'),
    b = vtt('Sam')
  assert.equal(compareTracks(a, b).check[0].kind, 'markup')
  assert.equal(compareTracks(a, vtt('Alex', ' align:start')).check[0].kind, 'markup')
  assert.equal(compareTracks(a, vtt('Alex', '', 'renumbered')).same.length, 1)
  const report = changeReport(a, b, compareTracks(a, b))
  assert.match(report, /<v Alex>Hello\./)
  assert.match(report, /<v Sam>Hello\./)
  const plain = track(['Hello.'])
  assert.equal(compareTracks(a, plain).check[0].kind, 'markup')
})
test('capped realignment marks uncertain runs and accounts for every input exactly once', () => {
  const a = track(Array(450).fill('Old dialogue'))
  const b = track(Array(450).fill('New dialogue'))
  const diff = compareTracks(a, b)
  validate(a, b, diff)
  assert.ok(diff.check.every((row) => row.kind === 'manual'))
  assert.equal(diff.unused.length, 450)
})

test('only repeats with unchanged words and unambiguous identical times are cleared', () => {
  const a = track(['First long line.', 'Yes.', 'The red fox arrived.', 'Yes.', 'Last long line.'])
  const b = track(['First long line.', 'Yes.', 'The blue fox arrived.', 'Yes.', 'Last long line.'])
  assert.deepEqual(
    compareTracks(a, b).check.map((r) => r.kind),
    ['edited'],
  )
  b.cues[1].to++
  assert.deepEqual(
    compareTracks(a, b).check.map((r) => r.kind),
    ['repeat', 'edited'],
  )
  b.cues[2].from = b.cues[3].from
  b.cues[2].to = b.cues[3].to
  assert.deepEqual(
    compareTracks(a, b).check.map((r) => r.kind),
    ['repeat', 'edited', 'repeat'],
  )
})
