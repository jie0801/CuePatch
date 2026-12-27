import test from 'node:test'
import assert from 'node:assert/strict'
import { align } from '../src/align.ts'
import { buildFinder } from '../src/suggestions.ts'

function find(before: string[], after: string[]) {
  const shape = (text: string, i: number) => ({ text, from: i * 2580, to: i * 2580 + 2000 })
  const old = before.map(shape),
    next = after.map(shape)
  const matches = align(old, next)
  const snapshot = structuredClone(matches)
  const { suggest } = buildFinder(old, next, matches)
  const results = next.map((_, i) => suggest(i))
  assert.deepEqual(matches, snapshot)
  return results
}
test('fragment crossing two old lines is found without changing the actual alignment', () => {
  const recut = find(
    ['The rescue boat is waiting near', 'the green buoy outside town.'],
    ['The rescue boat', 'is waiting near the green', 'buoy outside town.'],
  )
  assert.deepEqual(
    recut.map((r) => r[0]?.old),
    [[0], [0, 1], [1]],
  )
  assert.ok(recut.every((r) => r[0].evidence === 'fragment'))
})
test('limited to three consecutive cues, normalized Unicode and genuine omissions', () => {
  const recut = find(
    ['午后我们乘上小船。', '穿过峡谷，', '在山脚下扎营。', '天黑以前已经睡熟。'],
    [
      '小船穿过峡谷在山脚',
      '着陆完成',
      '？！',
      '天黑以前已经睡熟。',
      '乘上小船穿过峡谷在山脚下扎营天黑以前',
    ],
  )
  assert.deepEqual(recut[0][0].old, [0, 1, 2])
  assert.deepEqual([recut[1], recut[2], recut[4]], [[], [], []])
  assert.deepEqual(recut[3][0].old, [3]) // a unique line without adjacent support still needs review
  const cafe = find(['All roads lead to the café on Round Hill.'], ['To the cafe\u0301 on Round'])
  assert.deepEqual(cafe[0][0].old, [0])
  assert.deepEqual(find(['The shore is empty.'], ['is', 'I', 'SHORE', 'new job']), [[], [], [], []])
})
test('adjacent context outweighs a misleading timestamp for short repeated dialogue', () => {
  const groups = find(
    ['Go now.', 'Fine!', 'Wait outside.', 'No entry.', 'Fine!', 'Next stop.'],
    ['No entry.', 'Fine!', 'Next stop.', 'Go now.', 'Fine!', 'Wait outside.'],
  )
  assert.deepEqual(
    groups[1].map((c) => c.old),
    [[4], [1]],
  )
  assert.ok(groups[1][0].neighbor)
  assert.deepEqual(
    groups[4].map((c) => c.old),
    [[1], [4]],
  )
  assert.ok(groups.every((g) => g.length <= 3))
})
test('a numeric change spanning a recut uses ordered evidence, never an approval', () => {
  const result = find(
    ['Listen as the ship approaches the', 'outer harbour at 23 knots tonight.'],
    ['the ship approaches the outer harbour at 25 knots'],
  )
  assert.deepEqual(result[0][0].old, [0, 1])
  assert.equal(result[0][0].evidence, 'similar')
  assert.deepEqual(
    find(
      ['Before the storm, the captain was walking home.'],
      ['Could you send more bread to the station?'],
    ),
    [[]],
  )
})
test('identical strings and high-frequency grams stay bounded on 12,000 rows', () => {
  const rows = Array.from({ length: 12000 }, (_, i) => ({
    text: 'All systems waiting.',
    from: i * 900,
    to: i * 900 + 800,
  }))
  const match = rows.map(() => ({ kind: 'manual' as const, old: [] }))
  const db = buildFinder(rows, rows, match)
  for (const row of [0, 12, 310, 5654, 11833, 11999]) {
    const ranked = db.suggest(row)
    assert.equal(ranked.length, 3)
    assert.equal(ranked[0].old[0], row)
  }
  assert.deepEqual(db.suggest(-1), [])
  assert.deepEqual(db.suggest(12000), [])
  assert.ok(db.indexBytes <= 4 * 1024 * 1024)
})
