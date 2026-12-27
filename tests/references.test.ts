import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { approve, deliver, openProject, selectedRows, unreferenced } from '../src/project.ts'
import { save, restore, report } from '../src/session.ts'
import { maxText, writeSrt } from '../src/srt.ts'

function fixture() {
  const file = (lines: string[]) => ({
    name: 'cue.srt',
    raw: writeSrt(lines.map((text, i) => ({ text, from: i * 3000, to: i * 3000 + 2000 }))),
  })
  return openProject([
    file(['River', 'Water', 'Harbor', 'Boat']),
    file(['河', '水', '港', '船']),
    file(['Unknown.']),
  ])
}
test('a manual range is an explicit draft, survives edits, and accounts for every source in the audit', () => {
  const p = fixture()
  assert.equal(unreferenced(p).length, 4)
  p.decisions[0] = { text: '河水港', status: 'pending', picked: 1, pickedThrough: 3 }
  assert.throws(() => deliver(p), /确认/)
  const restored = restore(save(p, 0)).project
  const d = restored.decisions[0]
  assert.deepEqual(selectedRows(d), [0, 1, 2])
  restored.decisions[0] = approve('河港', d.picked, d.pickedThrough)
  const a = JSON.parse(report(restore(save(restored, 0)).project))
  assert.deepEqual(
    a.rows[0].manualReferences.map((r: { number: number }) => r.number),
    [1, 2, 3],
  )
  assert.equal(a.rows[0].manualReference.number, 1)
  assert.deepEqual(unreferenced(restored), [3])
  assert.match(deliver(restored), /河港/)
})
test('invalid spans and impossible-to-reopen drafts cannot enter a resumed project', () => {
  const p = fixture()
  p.decisions[0] = approve('河水', 1, 2)
  const stored = JSON.parse(save(p, 0))
  for (const patch of [
    { picked: undefined },
    { picked: 2 },
    { picked: 0 },
    { pickedThrough: 4 },
    { pickedThrough: 1 },
    { pickedThrough: 1.1 },
    { pickedThrough: '2' },
  ]) {
    const data = structuredClone(stored)
    Object.assign(data.edits[0], patch)
    assert.throws(() => restore(JSON.stringify(data)), /不符/)
  }
  stored.format = 'cuepatch/2'
  assert.throws(() => restore(JSON.stringify(stored)), /不符/)
  p.decisions[0] = { text: 'x'.repeat(maxText + 1), status: 'pending' }
  assert.throws(() => save(p, 0), /超长/)
})
test('the 0.2 browser save keeps earlier approvals and pending drafts', () => {
  const stashed = readFileSync('docs/evidence/v02/resume.cuepatch.json', 'utf8')
  assert.equal(JSON.parse(stashed).format, 'cuepatch/2')
  const { project, current } = restore(stashed)
  assert.equal(project.decisions[2].status, 'approved')
  assert.equal(project.decisions[current].text, '这是一条草稿')
})
