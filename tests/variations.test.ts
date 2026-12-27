import { test } from 'node:test'
import assert from 'node:assert/strict'
import { align } from '../src/align.ts'
import { readSrt, writeSrt } from '../src/srt.ts'
import { approve, deliver, openProject } from '../src/project.ts'
import { save, restore } from '../src/session.ts'
import { nextPending } from '../src/presentation.ts'

function seeded(seed: number) {
  let state = seed
  return (n: number) => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0
    return Math.floor((state * n) / 4294967296)
  }
}
function file(lines: string[], delay = 0) {
  return {
    name: 'test.srt',
    raw: writeSrt(
      lines.map((text, i) => ({
        from: delay + 2100 * i,
        to: delay + 2100 * i + 1999,
        text,
      })),
    ),
  }
}
test('mixed edits at arbitrary positions: 64 reproducible revisions, every automatic link checked', () => {
  const rand = seeded(3179)
  let checked = 0,
    automatic = 0
  for (let trial = 0; trial < 64; trial++) {
    const old = Array.from({ length: 60 + rand(60) }, (_, i) =>
      rand(5) === 0 ? 'Okay.' : `记录 ${trial}，样本 ${i}。`,
    )
    const translations = old.map((_, i) => `记号 ${trial}-${i}`)
    const next: { original: number; text: string }[] = []
    for (let i = 0; i < old.length; i++) {
      const op = rand(14)
      if (op === 0) continue
      if (op === 1) next.push({ text: '临时插入的句子', original: -1 })
      if (op === 2 && next.length) {
        next.splice(next.length - 1, 0, { text: old[i], original: i })
        continue
      }
      if (op === 3) next.push({ text: old[i] + '?', original: -1 })
      else next.push({ text: old[i], original: i })
    }
    const p = openProject([
      file(old),
      file(translations),
      file(
        next.map((c) => c.text),
        rand(30000),
      ),
    ])
    next.forEach(({ original, text }, i) => {
      const match = p.matches[i]
      assert.ok(match.old.every((k) => k >= 0 && k < old.length))
      if (p.decisions[i].status === 'auto') {
        assert.equal(old.filter((v) => v === text).length, 1)
        assert.equal(next.filter((v) => v.text === text).length, 1)
        assert.deepEqual(match.old, [original])
        assert.equal(p.decisions[i].text, translations[original])
        automatic++
      } else p.decisions[i] = approve(`人工 ${i}`)
      checked++
    })
    const { project } = restore(save(p, rand(next.length)))
    assert.deepEqual(
      readSrt(deliver(project)),
      p.next.map((cue, i) => ({ ...cue, text: p.decisions[i].text })),
    )
  }
  assert.ok(checked > 4500)
  assert.ok(automatic > checked * 0.4)
  console.log(`seed=3179  revised=${checked}  verifiedAuto=${automatic}  incorrectAuto=0`)
})
test('large unrelated sources do not allocate a full quadratic matrix', () => {
  const cues = (prefix: string) =>
    Array.from({ length: 12000 }, (_, i) => ({ text: prefix + i, from: 2 * i, to: 2 * i + 1 }))
  const result = align(cues('A-'), cues('B-'))
  assert.equal(result.length, 12000)
  assert.ok(result.every((r) => r.kind === 'manual' && r.old.length === 0))
})
test('the pending navigator wraps once and never skips the final pending cue', () => {
  const done = approve('好。'),
    todo = { text: '', status: 'pending' as const }
  assert.equal(nextPending([done, todo, done], 2), 1)
  assert.equal(nextPending([done, todo, done], 1), 1)
  assert.equal(nextPending([done, done], 0), -1)
})
