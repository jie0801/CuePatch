import { test } from 'node:test'
import assert from 'node:assert/strict'
import { align } from '../src/align.ts'
import { openProject, approve, deliver } from '../src/project.ts'
import { readSrt, writeSrt, stamp } from '../src/srt.ts'
import { restore, save } from '../src/session.ts'

const track = (lines: string[]) =>
  lines.map((text, i) => ({ text, from: 3000 * i, to: 3000 * i + 1500 }))
const file = (lines: string[]) => ({ name: 'input.srt', raw: writeSrt(track(lines)) })

test('isolated short phrase extension can be referenced but never automatically reused', () => {
  const revised = (line: string) =>
    align(
      track(['A radio call.', 'Go!', 'The signal fades.']),
      track(['A radio call.', line, 'The signal fades.']),
    )[1]
  assert.deepEqual(revised('Go! This is your last chance.'), { kind: 'edited', old: [1] })
  assert.deepEqual(revised('Goldfish are swimming.'), { kind: 'added', old: [] })
})

test('isolated exact reply can change meaning when its context is replaced', () => {
  const p = openProject([
    file(['Is everything all right?', 'Right.', 'Excellent.']),
    file(['没问题了吗？', '对。', '太好了。']),
    file(['Which way now?', 'Right.', 'Head to the river.']),
  ])
  assert.equal(p.decisions[1].status, 'pending')
  assert.equal(p.matches[1].kind, 'context')
  assert.deepEqual(p.matches[1].old, [1])
})
test('a long ambiguous interval must not silently present the first translation everywhere', () => {
  const cues = track(Array(450).fill('Wait.'))
  const result = align(cues, cues)
  assert.ok(result.every((r) => r.kind === 'manual' && !r.old.length))
})
test('an added occurrence outside the original context is not assigned an arbitrary old cue', () => {
  const result = align(
    track(['Yes.', 'Coming?', 'Yes.', 'Last one.']),
    track(['Coming?', 'Last one.', 'Yes.']),
  )
  assert.deepEqual(result[2], { kind: 'repeat', old: [] })
})
test('every member of a local inversion is held, even if a longest ordered chain could include one', () => {
  const result = align(
    track(['A', 'B', 'C', 'D', 'E', 'F', 'G']),
    track(['A', 'B', 'D', 'E', 'C', 'F', 'G']),
  )
  assert.deepEqual(
    result.map((m) => m.kind),
    ['exact', 'exact', 'moved', 'moved', 'moved', 'exact', 'exact'],
  )
})
test('punctuation, negation, case and number changes remain pending', () => {
  for (const [a, b] of [
    ['Yes?', 'Yes!'],
    ['It is safe.', 'It is not safe.'],
    ['WHO', 'who'],
    ['共 15 项', '共 51 项'],
  ]) {
    const p = openProject([file([a]), file(['译文']), file([b])])
    assert.equal(p.decisions[0].status, 'pending')
    assert.throws(() => deliver(p), /还需确认/)
    p.decisions[0] = { text: '手动改了却没有确认', status: 'auto' }
    assert.throws(() => deliver(p), /异常/)
  }
})
test('BOM, CRLF, dot separator, missing IDs, inline tags and non-Latin multiline text survive export', () => {
  const src =
    '\uFEFF77\r\n01:02:03.045 --> 01:02:07.502\r\n<i>你看</i>\r\n🌊 海浪\r\n\r\n01:02:07,600 --> 01:02:09,000\r\nمرحبا'
  const a = readSrt(src)
  assert.equal(a.length, 2)
  assert.deepEqual(a[0], { from: 3723045, to: 3727502, text: '<i>你看</i>\n🌊 海浪' })
  assert.equal(stamp(a[0].from, ','), '01:02:03,045')
  assert.deepEqual(readSrt(writeSrt(a)), a)
})
test('mistimed tracks, malformed cues and ambiguous timecodes fail loudly', () => {
  const header = '00:00:01,000 --> 00:00:02,000'
  for (const s of [
    '',
    header,
    header + '\nHello\n2\n' + header + '\nHello',
    header.replace('02', '00') + '\nOops',
    header.replace('01,', '65,') + '\nbad',
    header + '\nX\0',
    header + '\nOK\n\nbad',
    header + '\nOne\n\n00:00:00,000 --> 00:00:00,800\nTwo',
  ])
    assert.throws(() => readSrt(s))
  const double = { raw: [header + '\na', header + '\nb'].join('\n\n'), name: 't.srt' }
  assert.throws(() => openProject([double, double, file(['a'])]), /重复/)
  assert.throws(() => openProject([file(['a']), file(['b', 'c']), file(['d'])]), /条数/)
  assert.throws(() => openProject([file(['same']), file(['same']), file(['d'])]), /完全相同/)
})
test('reviewer cannot introduce a blank cue or fake a new entry', () => {
  for (const text of [
    '',
    '  ',
    '\u200b',
    'hello\n \nsub',
    'line\n2\n00:00:00,400 --> 00:00:02,000\nextra',
    'a'.repeat(2001),
  ])
    assert.throws(() => approve(text))
})
test('invalid session does not authorize exported text', () => {
  const p = openProject([file(['One']), file(['一']), file(['Two'])])
  const data = JSON.parse(save(p, 0))
  data.edits = [{ row: 0, text: '', status: 'approved', source: 'Two', from: 0, to: 1500 }]
  assert.throws(() => restore(JSON.stringify(data)))
  data.edits[0].status = 'auto'
  assert.throws(() => restore(JSON.stringify(data)))
  data.edits[0].status = 'pending'
  data.current = -1
  assert.throws(() => restore(JSON.stringify(data)))
})
