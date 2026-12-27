import { test } from 'node:test'
import assert from 'node:assert/strict'
import { approve, deliver, openProject } from '../src/project.ts'
import { readSrt, writeSrt } from '../src/srt.ts'

const track = (lines: string[], offset = 0) => ({
  name: 'file.srt',
  raw: writeSrt(
    lines.map((text, i) => ({ text, from: offset + i * 2000, to: offset + i * 2000 + 1500 })),
  ),
})
test('three SRTs → review → deliver on the new timeline', () => {
  const old = track(['We are live.', 'Cut this.', 'We need 5 lights.', 'Wrap.'])
  const translation = track(['开播了。', '删掉这句。', '要五盏灯。', '收工。'])
  const next = track(['We are live.', 'We need 3 lights.', 'Thank you.', 'Wrap.'], 7123)
  const p = openProject([old, translation, next])
  assert.deepEqual(
    p.decisions.map((d) => d.status),
    ['auto', 'pending', 'pending', 'pending'],
  )
  assert.equal(p.matches[3].kind, 'context') // isolated short closing line
  assert.throws(() => deliver(p), /还需确认/)
  p.decisions[1] = approve('要三盏灯。')
  p.decisions[2] = approve('谢谢。')
  p.decisions[3] = approve(p.translations[p.matches[3].old[0]].text)
  const result = readSrt(deliver(p))
  assert.deepEqual(
    result.map((c) => c.text),
    ['开播了。', '要三盏灯。', '谢谢。', '收工。'],
  )
  assert.deepEqual(
    result.map(({ from, to }) => [from, to]),
    [
      [7123, 8623],
      [9123, 10623],
      [11123, 12623],
      [13123, 14623],
    ],
  )
})
test('old track must line up exactly', () => {
  assert.throws(() => openProject([track(['Hi']), track(['好'], 10), track(['Hi'])]), /不一致/)
})
