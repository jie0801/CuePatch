import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { openProject, deliver, approve } from '../src/project.ts'
import type { Project, Files } from '../src/project.ts'
import { save, restore, report, tally } from '../src/session.ts'
import { fingerprint, compareReviews, bulkOffers, resolveReviews, parseOrigin } from '../src/merge.ts'
import type { Revision, Selection } from '../src/merge.ts'
import { adjacentRevocations, exceptionDecision } from '../src/quality.ts'

const rev = (project: Project): Revision => ({
  project,
  digest: createHash('sha256').update(save(project, 0)).digest('hex'),
})
const data = (name: string) => readFileSync('examples/review.' + name + '.cuepatch.json', 'utf8')
test('a reopen request never reverts the current text or removes still-relevant notes and references', () => {
  const { local, base, peer } = example()
  const ours = '这里有一百三十二级台阶。'
  local.decisions[5] = exceptionDecision(approve(ours, 6), 'numbers', '数量使用汉字')
  peer.project.decisions[5].status = 'pending'
  const plan = compareReviews(local, peer, base)
  assert.equal(plan.proposals.find((r) => r.i === 5)?.kind, 'reopened')
  const choices = all(
    plan.proposals.map((r) => r.i),
    'local',
  )
  choices.set(5, { side: 'peer' })
  const result = patch(local, resolveReviews(local, plan, choices))
  const d = restore(save(result, 5)).project.decisions[5]
  assert.equal(d.status, 'pending')
  assert.equal(d.text, ours)
  assert.equal(d.picked, 6)
  assert.equal(d.exceptions?.numbers, '数量使用汉字')
  assert.equal(d.origin?.choice, 'reopen')
  choices.set(6, { side: 'peer' })
  const adjacent = patch(local, resolveReviews(local, plan, choices))
  assert.equal(restore(save(adjacent, 5)).project.decisions[5].exceptions, undefined)
  assert.equal(local.decisions[5].exceptions?.numbers, '数量使用汉字')
})
const load = (name: string) => restore(data(name)).project
const example = () => ({ local: load('local'), base: rev(load('base')), peer: rev(load('peer')) })
const all = (indices: number[], side: 'peer' | 'local') =>
  new Map<number, Selection>(indices.map((i) => [i, { side }]))
const patch = (p: Project, changes: ReturnType<typeof resolveReviews>) => {
  const decisions = p.decisions.slice()
  for (const c of [...changes, ...adjacentRevocations(p, changes)]) decisions[c.i] = c.after
  return { ...p, decisions }
}
test('the exact file fingerprint matches other implementations and remains independent of the filename', async () => {
  const raw = data('peer')
  assert.equal(await fingerprint(raw), createHash('sha256').update(raw).digest('hex'))
  assert.notEqual(await fingerprint(raw), await fingerprint(raw + '\n'))
  const { local, base, peer } = example()
  peer.project.files[1].name = 'file-renamed.srt'
  assert.equal(compareReviews(local, peer, base).proposals.length, 5)
})
test('preview partitions independent edits, divergent text, drafts and requests to reopen; no state mutates', () => {
  const { local, peer, base } = example()
  const snapshot = save(local, 6)
  const plan = compareReviews(local, peer, base)
  assert.equal(plan.keptLocal, 1)
  assert.deepEqual(plan.localRows, [4])
  assert.equal(plan.sameText, 12)
  assert.deepEqual(
    plan.proposals.map((x) => [x.i + 1, x.kind]),
    [
      [3, 'offer'],
      [7, 'conflict'],
      [8, 'offer'],
      [10, 'draft'],
      [14, 'reopened'],
    ],
  )
  let picks = bulkOffers(plan, new Map(), 'peer')
  assert.deepEqual([...picks.keys()], [2, 7])
  assert.throws(() => resolveReviews(local, plan, picks), /剩余/)
  picks.set(6, { side: 'manual', text: '我转动钥匙，黄铜齿轮随之转动。' })
  picks.set(9, { side: 'local' })
  picks.set(13, { side: 'peer' })
  picks = bulkOffers(plan, picks, 'local')
  const result = resolveReviews(local, plan, picks)
  assert.deepEqual(
    result.map((c) => c.i),
    [2, 6, 7, 13],
  )
  assert.ok(result.every((c) => c.after.status === 'pending' && c.after.origin?.peer === peer.digest))
  assert.equal(result[1].after.origin?.choice, 'manual')
  assert.equal(result[1].after.origin?.conflict, true)
  assert.equal(save(local, 6), snapshot)
  const applied = patch(local, result)
  assert.deepEqual(tally(applied.decisions), { pending: 4, approved: 14, auto: 0 })
  assert.equal(applied.decisions[4], local.decisions[4])
  assert.equal(applied.decisions[9], local.decisions[9])
  assert.throws(() => deliver(applied), /还需确认/)
  const resumed = restore(save(applied, 2)).project
  assert.deepEqual(resumed.decisions, applied.decisions)
  assert.deepEqual(JSON.parse(report(resumed)).mergedRows, [3, 7, 8, 14])
  assert.deepEqual(
    compareReviews(resumed, peer, base).proposals.map((x) => x.i),
    [6, 9],
  )
})
test('no common snapshot means no bulk choice, and identical text never imports approvals or annotations', () => {
  const { local, peer } = example()
  local.decisions[1].status = 'pending'
  peer.project.decisions[1].exceptions = { numbers: '其他审校的说明' }
  const plan = compareReviews(local, peer)
  assert.deepEqual(
    plan.proposals.map((x) => x.i + 1),
    [3, 5, 7, 8, 10],
  )
  assert.ok(plan.proposals.every((x) => x.kind === 'unbased' && x.conflict))
  assert.equal(bulkOffers(plan, new Map(), 'peer').size, 0)
  assert.deepEqual(plan.metadataRows, [1, 13])
  const picks = all(
    plan.proposals.map((v) => v.i),
    'local',
  )
  assert.deepEqual(resolveReviews(local, plan, picks), [])
  picks.set(4, { side: 'peer' })
  const merged = patch(local, resolveReviews(local, plan, picks))
  assert.deepEqual(merged.decisions[1], local.decisions[1])
  assert.equal(merged.decisions[4].origin?.base, undefined)
  assert.equal(merged.decisions[4].status, 'pending')
  assert.equal(merged.decisions[1].status, 'pending')
})
test('protect approvals, notes, blanking, selected source and quality policy from bulk changes', () => {
  const { local, peer, base } = example()
  local.decisions[2] = exceptionDecision(local.decisions[2], 'numbers', '在下一条里')
  local.decisions[7].picked = 1
  peer.project.decisions[0] = { text: '', status: 'pending' }
  peer.project.decisions[1] = approve('仅有灯塔还醒着。', 1)
  peer.project.decisions[1].exceptions = { numbers: '无关' }
  peer.project.quality = { ...peer.project.quality, numbers: false }
  const plan = compareReviews(local, peer, base)
  assert.equal(plan.differentQuality, true)
  assert.deepEqual(
    plan.proposals.slice(0, 3).map((x) => x.kind),
    ['cleared', 'offer', 'conflict'],
  )
  assert.deepEqual([...bulkOffers(plan, new Map(), 'peer').keys()], [1])
  const picks = all(
    plan.proposals.map((i) => i.i),
    'local',
  )
  picks.set(0, { side: 'peer' })
  picks.set(1, { side: 'peer' })
  const merged = patch(local, resolveReviews(local, plan, picks))
  assert.equal(merged.decisions[0].text, '')
  assert.equal(merged.decisions[0].status, 'pending')
  assert.equal(merged.decisions[1].exceptions, undefined)
  assert.equal(merged.decisions[1].picked, undefined)
  assert.equal(merged.decisions[2].exceptions, undefined)
  assert.equal(merged.quality, local.quality)
  assert.deepEqual(restore(save(merged, 0)).project.decisions, merged.decisions)
})
test('mismatched inputs, configuration, stale preview and missing decisions all fail closed', () => {
  for (const i of [0, 1, 2]) {
    const { local, base, peer } = example()
    peer.project.files[i].raw += '\n'
    assert.throws(() => compareReviews(local, peer, base), /对方项目/)
    assert.throws(() => compareReviews(local, base, peer), /共同底稿/)
  }
  const { local, peer, base } = example()
  const plan = compareReviews(local, peer, base)
  const picks = all(
    plan.proposals.map((v) => v.i),
    'peer',
  )
  assert.throws(() => resolveReviews({ ...local }, plan, picks), /重新比较/)
  picks.delete(6)
  picks.set(17, { side: 'local' })
  assert.throws(() => resolveReviews(local, plan, picks), /缺少/)
  peer.project.reviewAll = true
  assert.throws(() => compareReviews(local, peer, base), /设置/)
  peer.project.reviewAll = false
  peer.project.options.line = 'second'
  assert.throws(() => compareReviews(local, peer, base), /设置/)
  peer.project.options.line = 'both'
  peer.project.options.calibration = {
    mode: 'offset',
    start: { source: 1, translation: 1 },
    end: { source: 2, translation: 2 },
    tolerance: 15,
  }
  assert.throws(() => compareReviews(local, peer, base), /设置/)
})
test('WebVTT role order is enforced on both incoming drafts and combined translations', () => {
  const files = ['v1.en', 'v1.zh', 'v2.en'].map((v) => ({
    name: 'pier.vtt',
    raw: readFileSync('examples/pier.' + v + '.vtt', 'utf8'),
  })) as Files
  const p = openProject(files)
  const v5 = JSON.parse(save(p, 2))
  v5.format = 'cuepatch/5'
  const legacy = restore(JSON.stringify(v5)).project
  assert.ok(legacy.vtt)
  const other = structuredClone(p)
  other.decisions[2] = { text: '<v Mira>不对。</v>\n<v Leo>喂。</v>', status: 'pending' }
  const plan = compareReviews(p, rev(other), rev(legacy))
  assert.match(plan.proposals[0].issue, /标记/)
  const picks = all([2], 'peer')
  assert.throws(() => resolveReviews(p, plan, picks), /标记/)
  picks.set(2, { side: 'manual', text: '你好。' })
  assert.throws(() => resolveReviews(p, plan, picks), /标记/)
  picks.set(2, { side: 'manual', text: '<v Leo>喂？</v>\n<v Mira>你好。</v>' })
  const after = patch(p, resolveReviews(p, plan, picks))
  const saved = save(after, 2)
  assert.deepEqual(restore(saved).project.decisions[2], after.decisions[2])
  const bad = JSON.parse(saved)
  bad.edits.find((e: { row: number }) => e.row === 2).origin.peer = 'fake'
  assert.throws(() => restore(JSON.stringify(bad)), /合并来源/)
  const older = JSON.parse(saved)
  older.format = 'cuepatch/5'
  assert.throws(() => restore(JSON.stringify(older)), /不符/)
})
test('origin and explicit clearing are validated on reload and cannot forge fields through excess keys', () => {
  for (const value of [
    null,
    {},
    [],
    { peer: 'f'.repeat(64), choice: 'peer', conflict: false },
    { peer: 'f'.repeat(64), choice: 'peer', conflict: true, revised: 'yes' },
  ])
    assert.throws(() => parseOrigin(value), /来源/)
  const valid = { peer: 'a'.repeat(64), choice: 'manual', conflict: true, revised: true }
  assert.deepEqual(parseOrigin({ ...valid, status: 'auto' }), valid)
  const { local, peer, base } = example()
  peer.project.decisions[4] = { text: '', status: 'pending' }
  const plan = compareReviews(local, peer, base)
  const picks = all(
    plan.proposals.map((x) => x.i),
    'local',
  )
  picks.set(4, { side: 'peer' })
  const merged = patch(local, resolveReviews(local, plan, picks))
  assert.deepEqual(restore(save(merged, 4)).project.decisions[4], merged.decisions[4])
})
