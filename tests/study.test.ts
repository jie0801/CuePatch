import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readSrt, writeSrt } from '../src/srt.ts'
import {
  assign,
  describe,
  digest,
  grade,
  genres,
  makeBlind,
  makePacket,
  normalizedOutput,
  TaskClock,
  validatePacket,
} from '../src/study/protocol.ts'
import type { Bundle, Run, Review } from '../src/study/protocol.ts'
import { analyze, median } from '../src/study/analyze.ts'
import { practice } from '../src/study/practice.ts'
import { fmtSaving } from '../src/study/io.ts'

function clips(id: number, length = 10): Bundle {
  const track = (side: number) =>
    writeSrt(
      Array.from({ length }, (_, i) => ({
        from: i * 2000,
        to: i * 2000 + 1750,
        text:
          side === 1
            ? `稿件${id} 第 ${i} 句`
            : `Project ${id} line ${i}${side === 2 && i === 5 ? ' changed' : ''}`,
      })),
    )
  return [track(0), track(1), track(2)]
}
async function setup(length = 10, nonce?: string) {
  const input = Array.from({ length: 5 }, (_, i) => ({
    genre: genres[i % 3],
    A: clips(2 * i, length),
    B: clips(2 * i + 1, length),
  }))
  const { plan } = await makePacket(input, 3, false, nonce)
  const runs: Run[] = [],
    grades: Review[] = []
  for (let person = 1; person <= 3; person++)
    for (let project = 1; project <= 5; project++)
      for (const round of [1, 2] as const) {
        const a = assign(plan, person, project, round)
        const meta = plan.projects[project - 1][a.clip]
        const key = (runs.length + 1).toString(16).padStart(32, '0'),
          output = await digest('synthetic-test-only' + key)
        const activeMs = a.method === 'usual' ? 100000 : [95000, 75000, 62000][person - 1]
        runs.push({
          ...a,
          key,
          output,
          type: 'timing',
          study: plan.id,
          activeMs,
          elapsedMs: activeMs,
          pauses: 0,
          driftMs: 0,
          attempts: 1,
          lookups: null,
          corrected: null,
        })
        grades.push({
          type: 'review',
          key,
          reviewer: 9,
          inspected: meta.count,
          output,
          track: meta.track,
          issues: [],
        })
      }
  return { plan, runs, grades }
}
test('a 19-cue trial classifies the exact 25% boundary and either side at one millisecond resolution', async () => {
  const { plan, runs, grades } = await setup(19)
  for (const ms of [75001, 75000, 74999]) {
    for (const r of runs) if (r.method === 'cuepatch') r.elapsedMs = r.activeMs = ms
    const s = await analyze(plan, runs, grades)
    assert.equal(s.verdict, ms <= 75000 ? '样本达到描述性门槛' : '样本未达到门槛')
    if (ms === 75000) assert.equal(s.saving, 0.25)
    if (ms === 75001) assert.equal(fmtSaving(s.saving), '<25.0%')
    assert.equal(s.sensitivity.warning, '')
  }
})
test('a simulated first-round penalty is visible even when the original headline threshold is met', async () => {
  const { plan, runs, grades } = await setup(19, '0'.repeat(32))
  for (const r of runs) r.activeMs = r.elapsedMs = r.round === 1 ? 100000 : 60000
  const result = await analyze(plan, runs, grades)
  assert.equal(result.verdict, '样本达到描述性门槛')
  assert.equal(result.saving, 0.4)
  assert.equal(result.sensitivity.people, 3)
  assert.equal(result.sensitivity.balancedSaving, 0)
  assert.equal(result.sensitivity.thresholdSplit, true)
  assert.equal(result.sensitivity.reversal, true)
  assert.match(result.sensitivity.warning, /方向相反/)
  assert.equal((await analyze(plan, [], [])).sensitivity.balancedSaving, null)
})
test('both first clip and tool rotate within people and projects; legacy task numbers stay reproducible', async () => {
  const { plan } = await setup(10, '0'.repeat(32))
  const code = (person: number, project: number) => {
    const a = assign(plan, person, project, 1),
      b = assign(plan, person, project, 2)
    assert.notEqual(a.clip, b.clip)
    assert.notEqual(a.method, b.method)
    return a.method + a.clip
  }
  for (let seed = 0; seed < 4; seed++) {
    plan.nonce = seed.toString(16).padStart(2, '0').padEnd(32, '0')
    for (let person = 1; person <= 3; person++)
      assert.equal(new Set([1, 2, 3, 4].map((j) => code(person, j))).size, 4)
    for (let j = 1; j <= 5; j++)
      assert.equal(new Set([1, 2, 3].map((i) => assign(plan, i, j, 1).clip)).size, 2)
  }
  const old = { ...plan, version: '0.5.0', nonce: '0'.repeat(32) }
  for (let person = 1; person <= 3; person++)
    assert.equal([1, 2, 3, 4, 5].map((j) => assign(old, person, j, 1).clip).join(''), 'BAABB')
})
test('reject repeated passages within A/B and across projects without leaking their contents; tolerate a brief intro', async () => {
  const a = clips(1, 19),
    b = clips(2, 19)
  function reuse(length: number): Bundle {
    const combine = (track: 0 | 2) => {
      const orig = readSrt(a[track])
      return readSrt(b[track]).map((c, i) =>
        i < length ? { ...c, text: orig[i].text.toUpperCase() + '！' } : c,
      )
    }
    // Shift the timestamps without changing the sentences.
    return [
      writeSrt(combine(0)),
      b[1],
      writeSrt(combine(2).map((c) => ({ ...c, from: c.from + 950, to: c.to + 950 }))),
    ]
  }
  const first = { genre: genres[0], A: a, B: clips(3, 19) }
  await assert.rejects(
    () => makePacket([{ ...first, B: reuse(18) }], 3),
    /项目 1A 第 1 条与项目 1B 第 1 条起有连续重复/,
  )
  await assert.rejects(
    () => makePacket([first, { genre: genres[1], A: clips(4, 19), B: reuse(18) }], 3),
    /项目 2B/,
  )
  assert.equal((await makePacket([{ ...first, B: reuse(3) }], 3)).plan.projects.length, 1)
})
test('practice is consistently labelled and cannot give a real performance claim', async () => {
  const data = await practice()
  const r = await analyze(data.plan, [], [])
  assert.equal(r.verdict, '证据不足')
  assert.equal(r.saving, null)
  assert.ok(r.blockers.some((s) => s.includes('练习')))
  assert.deepEqual(await validatePacket(JSON.parse(JSON.stringify(data))), data)
  data.pairs[0].A[1] = data.pairs[0].A[1].replace('黄线', '蓝线')
  await assert.rejects(() => validatePacket(data), /不一致/)
})
test('formal paired design rotates tool order and clip assignment independently', async () => {
  const { plan, runs, grades } = await setup()
  for (let i = 1; i <= 3; i++) {
    const rows = runs.filter((r) => r.person === i && r.round === 1)
    assert.equal(new Set(rows.map((r) => r.method)).size, 2)
    assert.equal(new Set(rows.map((r) => r.clip)).size, 2)
  }
  for (let i = 1; i <= 5; i++) {
    const rows = runs.filter((r) => r.project === i && r.method === 'cuepatch')
    assert.equal(new Set(rows.map((r) => r.clip)).size, 2)
    assert.equal(new Set(rows.map((r) => r.round)).size, 2)
  }
  const result = await analyze(plan, runs, grades)
  assert.equal(result.verdict, '样本达到描述性门槛')
  assert.equal(result.saving, 0.25)
  assert.equal(median([1, 2, 3, 4]), 2.5)
  assert.equal((await analyze(plan, runs, grades.slice(1))).verdict, '证据不足')
  assert.equal((await analyze(plan, runs.slice(1), grades.slice(1))).verdict, '证据不足')
  const target = grades.find((g) => g.key === runs.find((r) => r.method === 'cuepatch')?.key)!
  target.issues = [{ row: 1, kind: '误译', critical: true }]
  assert.equal((await analyze(plan, runs, grades)).verdict, '样本未达到门槛')
})
test('bad grades, duplicate records, off-protocol assignments and clock jumps never pass', async () => {
  const { plan, runs, grades } = await setup()
  await assert.rejects(() => analyze(plan, [runs[0], runs[0]], []), /重复/)
  await assert.rejects(() => analyze(plan, [{ ...runs[0], activeMs: 0 }], []), /时间/)
  await assert.rejects(() => analyze(plan, [{ ...runs[0], round: 2 }], []), /分配/)
  await assert.rejects(() => analyze(plan, runs, [{ ...grades[0], output: 'error' }]), /不对应/)
  await assert.rejects(
    () => analyze(plan, runs, [{ ...grades[0], issues: [{ row: 0, kind: '漏译', critical: false }] }]),
    /越界/,
  )
  runs[0].driftMs = 4001
  assert.equal((await analyze(plan, runs, grades)).verdict, '证据不足')
  plan.participants++
  await assert.rejects(() => analyze(plan, [], []), /编号/)
})
test('the stopwatch counts background work and subtracts explicit pauses only', () => {
  const clock = new TaskClock()
  clock.start(100, 10100)
  clock.pause(3100)
  assert.equal(clock.sample(6000, 16000).activeMs, 3000)
  assert.throws(() => clock.pause(6100))
  clock.resume(7100)
  assert.deepEqual(clock.sample(9400, 19400), { activeMs: 5300, elapsedMs: 9300, pauses: 1, driftMs: 0 })
  assert.throws(() => clock.resume())
})
test('blind review carries only the source, output and a neutral code', async () => {
  const [, target, source] = clips(2)
  const key = '1'.repeat(32)
  const blind = await makeBlind(key, source, target)
  assert.deepEqual(Object.keys(blind).sort(), ['type', 'key', 'source', 'target'].sort())
  const g = await grade(blind, 3, [])
  assert.equal(g.track, (await describe(clips(2))).track)
  assert.ok(!JSON.stringify(g).includes('稿件'))
  assert.throws(
    () => normalizedOutput(target.replace('00:00:00,000', '00:00:00,033'), readSrt(source)),
    /时间码/,
  )
  assert.throws(() => normalizedOutput(source, readSrt(source)), /完全一致/)
  await assert.rejects(() => makePacket([{ genre: '课程', A: clips(0), B: clips(0) }], 3), /相同/)
})
