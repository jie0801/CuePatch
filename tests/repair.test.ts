import { test } from 'node:test'
import assert from 'node:assert/strict'
import { calibrate, defaults, selectedLines, driftRange } from '../src/repair.ts'
import { openProject, deliver, approve } from '../src/project.ts'
import { report, save, restore } from '../src/session.ts'
import { writeSrt, readSrt } from '../src/srt.ts'
import type { Cue } from '../src/srt.ts'
import { repeatGroups } from '../src/repeats.ts'
import { readFileSync } from 'node:fs'
const track = (n = 20) =>
  Array.from({ length: n }, (_, i) => ({
    from: i * 4000 + 500,
    to: i * 4000 + 2900,
    text: 'Sentence ' + i,
  }))
const shifted = (cue: Cue, i: number, s = 1, o = 1750) => ({
  from: Math.round(cue.from * s) + o,
  to: Math.round(cue.to * s) + o,
  text: '译文 ' + i,
})
const file = (cues: Cue[]) => ({ name: 'test.srt', raw: writeSrt(cues) })
test('default import rejects shifted tracks; opt-in calibration restores all pairs without approving any', () => {
  const a = track(),
    b = a.map((c, i) => shifted(c, i))
  assert.deepEqual(driftRange(a, b), { min: -1750, median: -1750, max: -1750 })
  assert.throws(() => openProject([file(a), file(b), file(a)]), /不一致/)
  const p = openProject([file(a), file(b), file(a)], false, {
    line: 'both',
    calibration: defaults(a, b),
  })
  assert.ok(p.decisions.every((d, i) => d.status === 'pending' && d.text === b[i].text))
  assert.equal(p.mapping?.offset, -1750)
  assert.deepEqual(p, restore(save(p, 5)).project)
  assert.throws(() => deliver(p), /还需确认/)
  p.decisions = p.decisions.map((d) => approve(d.text))
  const result = readSrt(deliver(restore(save(p, 5)).project))
  assert.deepEqual(
    result,
    a.map((cue, i) => ({ ...cue, text: b[i].text })),
  )
})
test('drift and rounding: 50 independent slopes on 4,000 cues with bounded jitter', () => {
  let total = 0
  for (let run = 0; run < 50; run++) {
    const a = track(80)
    const b = a.map((c, i) => shifted(c, i, 0.951 + run * 0.002, 1200 + ((i * 7 + run) % 11)))
    const r = calibrate(a, b, defaults(a, b))
    assert.ok(r.mapping.every((old, i) => old === i))
    assert.ok(r.residual <= 40)
    total += r.mapping.length
  }
  assert.equal(total, 4000)
})
test('a deleted translation, extra cue and manual anchor pairs are recorded and cannot shift subsequent cues', () => {
  const a = track(20),
    b = a.map((c, i) => shifted(c, i, 1.02, 1450))
  b.splice(7, 1)
  b.unshift({ from: 0, to: 800, text: '额外片头' })
  const settings = { ...defaults(a, b), mode: 'linear' as const, start: { source: 1, translation: 2 } }
  const p = openProject([file(a), file(b), file(a)], false, { line: 'both', calibration: settings })
  assert.deepEqual(p.mapping?.unmatched, [7])
  assert.deepEqual(p.mapping?.extra, [0])
  assert.equal(p.decisions[7].text, '')
  assert.equal(p.decisions[8].text, '译文 8')
  assert.equal(p.decisions[6].text, '译文 6')
  const audit = JSON.parse(report(p))
  assert.equal(audit.rows[0].references[0].originalTranslationNumber, 2)
  assert.equal(audit.rows[7].references[0].originalTranslationNumber, null)
  assert.deepEqual(audit.calibration.missing, [8])
  assert.equal(audit.calibration.unassigned[0].number, 1)
})
test('unsupported, ambiguous, extreme and non-monotonic timing fits must fail', () => {
  const a = track(10),
    b = a.map((c, i) => shifted(c, i))
  const bad = b.map((c) => ({ ...c }))
  bad[1] = { ...bad[0] }
  assert.throws(() => calibrate(a, bad, defaults(a, bad)), /多个匹配/)
  assert.throws(
    () => calibrate(a, b, { ...defaults(a, b), mode: 'linear', end: { source: 1, translation: 2 } }),
    /前后有序/,
  )
  assert.throws(
    () => calibrate(a, b, { ...defaults(a, b), mode: 'linear', end: { source: 10, translation: 7 } }),
    /速度变化/,
  )
  assert.throws(() => calibrate(a, b, { ...defaults(a, b), tolerance: 500 }), /容差/)
  assert.throws(
    () => calibrate(a, b, { ...defaults(a, b), start: { source: 99, translation: 1 } }),
    /超出/,
  )
  assert.throws(() => calibrate(a, b.slice(0, 4), { ...defaults(a, b), mode: 'offset' }), /80%/)
  assert.throws(
    () =>
      calibrate(
        a,
        b.map((c) => ({ ...c, to: c.to + 300 })),
        defaults(a, b),
      ),
    /锚点/,
  )
})
test('two-line translation extraction is explicit, reversible in the project, and rejects mixed layouts', () => {
  const a = track(),
    b = a.map((c, i) => ({ ...c, text: '译文' + i + '\n' + c.text }))
  assert.throws(() => selectedLines([...a, ...b], 'first'), /两行/)
  assert.equal(selectedLines(b, 'second')[1].text, a[1].text)
  const p = openProject([file(a), file(b), file(a)], false, { line: 'first' })
  assert.equal(p.decisions[1].text, '译文1')
  const r = restore(save(p, 0)).project
  assert.equal(r.files[1].raw, file(b).raw)
  assert.equal(readSrt(deliver(r))[1].text, '译文1')
  assert.throws(() => openProject(p.files, false, { line: 'second' }), /完全相同/)
})
test('grouping requires consistent translations, identical timings, repeated source positions and explicit review', () => {
  const source = track(5)
  source[1].text = source[3].text = 'Listen.'
  const translation = source.map((c, i) => ({ ...c, text: '译文' + i }))
  translation[1].text = translation[3].text = '听。'
  const inputs = [file(source), file(translation), file(source)] as const
  const p = openProject([...inputs])
  assert.deepEqual(
    repeatGroups(p).map((g) => g.rows),
    [[1, 3]],
  )
  assert.throws(() => deliver(p), /还需确认/)
  assert.deepEqual(repeatGroups(openProject([...inputs], true)), [])
  p.decisions[3].text = '草稿'
  assert.deepEqual(repeatGroups(p), [])
  const changedTime = source.map((c) => ({ ...c, to: c.to + 1 }))
  assert.deepEqual(repeatGroups(openProject([file(source), file(translation), file(changedTime)])), [])
  translation[1].text = '你听。'
  assert.deepEqual(repeatGroups(openProject([file(source), file(translation), file(source)])), [])
})
test('0.1 progress remains readable with its approved line and draft', () => {
  const prev = readFileSync(new URL('../docs/evidence/resume.cuepatch.json', import.meta.url), 'utf8')
  const { project: p, current } = restore(prev)
  assert.equal(current, 4)
  assert.equal(p.decisions[2].status, 'approved')
  assert.equal(p.decisions[4].text, '这是一条草稿')
})
