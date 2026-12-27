import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { writeSrt, readSrt } from '../src/srt.ts'
import { openProject, approve, deliver } from '../src/project.ts'
import { restore, report, save } from '../src/session.ts'
import {
  defaultQuality,
  createInspector,
  adjacentRevocations,
  exceptionDecision,
  inspectProject,
  qualityReport,
  reconfigure,
  textMetrics,
  validateQuality,
} from '../src/quality.ts'

function sample(source: string[], target: string[], newer = source) {
  const file = (rows: string[]) => ({
    name: 'test.srt',
    raw: writeSrt(rows.map((text, i) => ({ from: i * 2000, to: i * 2000 + 1800, text }))),
  })
  return openProject([file(source), file(target), file(newer)])
}
test('perceived character count excludes SRT styling and whitespace, keeps combining marks and emoji together', () => {
  assert.deepEqual(textMetrics('<font color="#112233"><b>中 文</b></font>\nA\u0301 👩‍🔧'), {
    chars: 4,
    longest: 2,
    lines: 2,
  })
  assert.deepEqual(textMetrics('2 < 4 and 4 > 3'), { lines: 1, chars: 9, longest: 9 })
  assert.equal(textMetrics('A\u200B\u2060B').chars, 2)
})
test('time pairs cannot be reversed, possible number transfers keep both alerts and recheck after undo', () => {
  const p = sample(
    ['Catch the 12:30 ferry', 'from the dock.', 'Meet at 13:45'],
    ['请来码头', '乘坐12:30的船。', '45:13见'],
  )
  const scan = createInspector()
  assert.deepEqual(
    scan(p).map((item) => [item.row, item.neighbor]),
    [
      [0, 1],
      [1, 0],
      [2, undefined],
    ],
  )
  const noted = { ...p, decisions: p.decisions.slice() }
  noted.decisions[0] = exceptionDecision(noted.decisions[0], 'numbers', '时间见下句')
  const change = { i: 1, before: noted.decisions[1], after: approve('乘坐12:45的船。') }
  const clears = adjacentRevocations(noted, [change])
  assert.deepEqual(
    clears.map((c) => c.i),
    [0],
  )
  const updated = { ...noted, decisions: noted.decisions.slice() }
  updated.decisions[0] = clears[0].after
  updated.decisions[1] = change.after
  for (const state of [noted, updated, noted, p, updated]) {
    const items = scan(state)
    assert.deepEqual(items, inspectProject(state))
    assert.equal(items[0].neighbor, state === updated ? undefined : 1)
  }
  const mismatched = JSON.parse(save(noted, 0))
  mismatched.exceptions[0].neighbors[1] = '旧的译文'
  assert.throws(() => restore(JSON.stringify(mismatched)), /说明/)
})
test('incremental quality results match a fresh scan under 300 edits, timing changes, rule changes and undos', () => {
  const lines = Array.from({ length: 47 }, (_, i) => `Packet ${i}`)
  let p = sample(
    lines,
    lines.map((_, i) => `包裹${i}`),
  )
  const scan = createInspector()
  const prior = []
  let seed = 73441
  for (let round = 0; round < 300; round++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    const i = seed % lines.length
    if (round % 7 === 6) p = prior.pop()!
    else {
      prior.push(p)
      if (round % 11 === 3)
        p = { ...p, quality: { ...p.quality, glossary: 'packet = 包裹', maxCps: round % 9 } }
      else if (round % 13 === 4) {
        const next = p.next.slice()
        next[i] = { ...next[i], to: next[i].from + (seed % 3000) + 1 }
        p = { ...p, next }
      } else {
        const decisions = p.decisions.slice()
        decisions[i] = approve(`${round % 2 ? '包裹' : '件'} ${seed % 49}`)
        p = { ...p, decisions }
      }
    }
    assert.deepEqual(scan(p), inspectProject(p))
  }
})
test('timing detects nesting, touching intervals do not overlap and thresholds are inclusive', () => {
  const p = sample(['one', 'two', 'three', 'four'], ['甲', '乙', '丙', '丁'])
  p.next[0].to = 6000
  p.next[1].to = 2200
  p.next[2].to = 4800
  const issues = inspectProject(p)
  assert.deepEqual(
    issues.map((x) => [x.row, x.rule]),
    [
      [1, 'overlap'],
      [1, 'minMs'],
      [2, 'overlap'],
    ],
  )
  assert.match(issues[0].message, /200 毫秒/)
  assert.match(issues[2].message, /第 1 条/)
})
test('sweep agrees with brute-force existence of an earlier overlapping cue', () => {
  const src = Array.from({ length: 500 }, (_, i) => String(i))
  const p = sample(
    src,
    src.map((t) => '译' + t),
  )
  let seed = 313
  for (const c of p.next) {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0
    c.to = c.from + (seed % 9 === 0 ? seed % 13000 : seed % 2900) + 1
  }
  const expected = p.next.flatMap((c, i) =>
    p.next.slice(0, i).some((prev) => prev.to > c.from) ? [i] : [],
  )
  assert.deepEqual(
    inspectProject(p)
      .filter((x) => x.rule === 'overlap')
      .map((x) => x.row),
    expected,
  )
})
test('normalized digits track sign, decimal, percent, counts and ordering without reading font attributes', () => {
  const p = sample(
    ['1,200 items, 4.5%', '-8 degrees', '10, 10', '66%', 'Code 001', 'ID 23, rev 6', 'Tax +5%'],
    [
      '<font color="123">４．５％</font>，1200 件',
      '8 度',
      '10',
      '66',
      '编号 1',
      '第6版，编号23',
      '税 +5 %',
    ],
  )
  assert.deepEqual(
    inspectProject(p)
      .filter((x) => x.rule === 'numbers')
      .map((x) => x.row),
    [1, 2, 3, 4],
  )
})
test('literal glossary respects Latin boundaries, CJK substrings, variants and language case', () => {
  const p = sample(
    ['A GPU works', 'GPUs', 'Train a model', '模型建模', 'C++ course', 'Strict GPU switch'],
    ['显卡正常', '某系列', '训练一个模型', '已经建立', '编程课', '周围是xGPUx'],
  )
  p.quality.glossary = 'gpu = 显卡 | GPU\nmodel = 模型\n建模 = 建模\nC++ = C++'
  assert.deepEqual(
    inspectProject(p)
      .filter((x) => x.rule === 'glossary')
      .map((x) => x.row),
    [3, 4, 5],
  )
  for (const glossary of [
    'a=',
    'Test=a\ntest=b',
    'm==ok',
    'abc=a||c',
    '无分隔',
    'xx='.repeat(90),
    'a=' + '很'.repeat(81),
  ]) {
    assert.throws(() => validateQuality({ ...defaultQuality, glossary }), /术语表/)
  }
  assert.throws(() => validateQuality({ ...defaultQuality, maxLines: -1 }), /行数/)
  assert.throws(() => validateQuality({ ...defaultQuality, numbers: 'no' }), /开关/)
})
test('blank drafts are not called mistranslations, a stale changed source is highlighted without blocking delivery', () => {
  const p = sample(
    ['The lamp flashes every eight seconds.'],
    ['灯每八秒闪一次。'],
    ['The lamp flashes every twelve seconds.'],
  )
  assert.equal(p.matches[0].kind, 'edited')
  assert.deepEqual(inspectProject(p), [])
  p.decisions[0] = approve(p.translations[0].text)
  assert.deepEqual(
    inspectProject(p).map((x) => x.rule),
    ['unchanged'],
  )
  assert.equal(readSrt(deliver(p))[0].text, '灯每八秒闪一次。')
  p.decisions[0] = approve('灯每十二秒闪一次。')
  assert.deepEqual(inspectProject(p), [])
})
test('per-project limits, same text acknowledgments, rollback and old saves keep review status intact', () => {
  const p = sample(['Toll 20', 'Sure'], ['二十元', '好的'])
  p.quality.maxWidth = 2
  assert.deepEqual(qualityReport(p).counts, { total: 2, open: 2, accepted: 0, affectedRows: 1 })
  p.decisions[0] = exceptionDecision(p.decisions[0], 'numbers', '按客户要求用汉字')
  assert.equal(p.decisions[0].status, 'auto')
  const data = save(p, 0)
  const r = restore(data).project
  assert.deepEqual(r, p)
  assert.deepEqual(JSON.parse(report(r)).quality.counts, {
    total: 2,
    open: 1,
    accepted: 1,
    affectedRows: 1,
  })
  assert.deepEqual(
    reconfigure(p, { ...p.quality, maxWidth: 0 }).decisions[0].exceptions,
    p.decisions[0].exceptions,
  )
  assert.equal(reconfigure(p, { ...p.quality, numbers: false }).decisions[0].exceptions, undefined)
  assert.throws(() => exceptionDecision(p.decisions[0], 'numbers', '  '), /填写/)
  const bad = JSON.parse(data)
  bad.exceptions[0].target = '改文'
  assert.throws(() => restore(JSON.stringify(bad)), /说明/)
  const stale = JSON.parse(data)
  stale.quality.numbers = false
  assert.throws(() => restore(JSON.stringify(stale)), /失效/)
  const old = restore(readFileSync('docs/evidence/v03/resume.cuepatch.json', 'utf8'))
  assert.deepEqual(old.project.quality, defaultQuality)
  assert.equal(old.project.decisions[old.current].text, '这是一条草稿')
})
test('max characters, lines, CPS and duration can be disabled and work at their exact cutoffs', () => {
  const p = sample(['A', 'B'], ['三四\n五六', '七八九\n十\n一'])
  p.quality = { ...p.quality, maxWidth: 2, maxCps: 2, minMs: 2000 }
  p.next[0].to = 2000
  assert.deepEqual(
    inspectProject(p).map((x) => [x.row, x.rule]),
    [
      [1, 'minMs'],
      [1, 'maxCps'],
      [1, 'maxLines'],
      [1, 'maxWidth'],
    ],
  )
  p.quality = { ...p.quality, maxLines: 0, maxCps: 0, maxWidth: 0, minMs: 0 }
  assert.deepEqual(inspectProject(p), [])
})
