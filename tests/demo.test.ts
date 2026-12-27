import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { openProject, approve, deliver } from '../src/project.ts'
import type { Files } from '../src/project.ts'
import { readSrt } from '../src/srt.ts'
import { save, restore, tally, report } from '../src/session.ts'

const read = (name: string) => readFileSync(new URL('../examples/' + name, import.meta.url), 'utf8')
const inputs = ['lighthouse.v1.en.srt', 'lighthouse.v1.zh.srt', 'lighthouse.v2.en.srt'].map((name) => ({
  name,
  raw: read(name),
})) as Files
const expected = readSrt(read('expected.zh.srt'))

test('optional full review pre-fills exact drafts but requires all approvals after resume', () => {
  const p = openProject(inputs, true)
  assert.deepEqual(tally(p.decisions), { auto: 0, pending: 18, approved: 0 })
  assert.equal(p.decisions[0].text, expected[0].text)
  const { project } = restore(save(p, 0))
  assert.deepEqual(p.decisions, project.decisions)
  assert.throws(() => deliver(project), /还需确认/)
})

test('18-cue hand-labelled example, including two different translations of Listen.', () => {
  const project = openProject(inputs)
  assert.deepEqual(tally(project.decisions), { auto: 11, pending: 7, approved: 0 })
  assert.deepEqual(
    project.matches.map((m) => m.kind),
    [
      'exact',
      'exact',
      'edited',
      'exact',
      'added',
      'exact',
      'merge',
      'repeat',
      'exact',
      'split',
      'split',
      'exact',
      'exact',
      'repeat',
      'exact',
      'exact',
      'exact',
      'exact',
    ],
  )
  assert.deepEqual(
    project.matches.map((m) => m.old.map((i) => i + 1)),
    [
      [1],
      [2],
      [3],
      [4],
      [],
      [6],
      [7, 8],
      [9],
      [10],
      [11],
      [11],
      [12],
      [13],
      [14],
      [15],
      [16],
      [17],
      [18],
    ],
  )
  assert.deepEqual(project.unused, [4])
  project.decisions[2] = approve(expected[2].text)
  project.decisions[4] = { text: '草稿', status: 'pending' }
  const { project: p, current } = restore(save(project, 4))
  assert.equal(current, 4)
  assert.deepEqual(p, project)
  assert.throws(() => deliver(p), /第 5 条/)
  p.decisions.forEach((d, i) => {
    if (d.status === 'pending') p.decisions[i] = approve(expected[i].text)
  })
  assert.deepEqual(readSrt(deliver(p)), expected)
  const audit = JSON.parse(report(p))
  assert.equal(audit.unreferenced[0].number, 5)
  assert.equal(audit.rows[6].references.length, 2)
  assert.equal(audit.summary.approved, 7)
})

test('saved edits reopen exact matches, refuse mismatched and duplicate decisions', () => {
  const p = openProject(inputs)
  p.decisions[0] = { text: '', status: 'pending' }
  p.decisions[1] = approve('新译')
  const serialized = save(p, 2)
  assert.deepEqual(restore(serialized).project.decisions, p.decisions)
  const data = JSON.parse(serialized)
  data.files[2].raw = data.files[2].raw.replace('lighthouse', 'fire')
  assert.throws(() => restore(JSON.stringify(data)), /不符/)
  const duplicate = JSON.parse(serialized)
  duplicate.edits.push(duplicate.edits[0])
  assert.throws(() => restore(JSON.stringify(duplicate)), /不符/)
  assert.throws(() => restore('{}'), /格式/)
  assert.throws(() => restore('nope'), /无法读取/)
})
