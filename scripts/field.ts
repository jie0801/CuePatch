// Optional test with two unmodified public SRTs. No network calls are made.
// The source film and subtitle files are not bundled. See docs/validation.md.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { openProject, approve, deliver } from '../src/project.ts'
import { readSrt, writeSrt } from '../src/srt.ts'
import { tally } from '../src/session.ts'

const read = (locale: string) => {
  const name = 'sintel_' + locale + '.srt'
  const raw = new TextDecoder('utf8', { fatal: true }).decode(readFileSync('test-results/' + name))
  return { name, raw }
}
const english = read('en'),
  spanish = read('es')
const old = readSrt(english.raw),
  translations = readSrt(spanish.raw)
assert.equal(old.length, 26, 'The optional fixture changed. Check upstream before updating this test.')
assert.equal(translations.length, old.length)
const retimed = old.map((c) => ({ ...c, from: c.from + 3851, to: c.to + 3851 }))
const cut = retimed.flatMap((cue, i) => {
  if (i === 8) return []
  const entry = { source: cue, original: i, changed: i === 5 }
  if (i === 5) entry.source = { ...cue, text: cue.text + ' [revision]' }
  if (i !== 11) return [entry]
  return [
    entry,
    {
      source: { from: cue.to + 20, to: cue.to + 1600, text: 'New intertitle' },
      original: -1,
      changed: true,
    },
  ]
})
for (const [mode, plan] of [
  ['time-shift', retimed.map((source, original) => ({ source, original, changed: false }))],
  ['recut', cut],
] as const) {
  const p = openProject([
    english,
    spanish,
    { name: 'revised.srt', raw: writeSrt(plan.map((r) => r.source)) },
  ])
  const summary = tally(p.decisions)
  if (mode === 'recut') {
    assert.deepEqual(p.matches[5], { kind: 'edited', old: [5] })
    assert.deepEqual(p.unused, [8])
  }
  let correct = 0
  const expected = plan.map(({ original, changed, source }, i) => {
    const answer = changed ? '[human review ' + i + ']' : translations[original].text
    if (p.decisions[i].status === 'auto') {
      assert.ok(!changed)
      assert.equal(p.matches[i].old[0], original)
      assert.equal(p.decisions[i].text, answer)
      correct++
    } else p.decisions[i] = approve(answer)
    return { ...source, text: answer }
  })
  const result = readSrt(deliver(p))
  assert.deepEqual(result, expected)
  assert.ok(correct >= 18)
  console.log(
    JSON.stringify({
      mode,
      old: old.length,
      revised: result.length,
      ...summary,
      verifiedAuto: correct,
      wrongAuto: summary.auto - correct,
      unreferenced: p.unused.map((i) => i + 1),
      verifiedOutputs: result.length,
    }),
  )
}
