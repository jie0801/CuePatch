// Deterministic acceptance and throughput benchmark, not a human timing study.
import assert from 'node:assert/strict'
import { writeSrt } from '../src/srt.ts'
import { openProject, approve } from '../src/project.ts'
import { save, restore, tally } from '../src/session.ts'
import { compareReviews, bulkOffers, resolveReviews, fingerprint } from '../src/merge.ts'
import { adjacentRevocations } from '../src/quality.ts'

const rows = 12000
const file = (prefix: string) => ({
  name: prefix + '.srt',
  raw: writeSrt(
    Array.from({ length: rows }, (_, i) => ({
      from: i * 2550,
      to: i * 2550 + 2450,
      text: prefix + ' ' + i,
    })),
  ),
})
const en = file('Chapter')
const shared = openProject([en, file('第'), en])
const current = { ...shared, decisions: shared.decisions.slice() }
const other = { ...shared, decisions: shared.decisions.slice() }
for (let i = 0; i < rows; i++) {
  const group = i % 10
  if (group === 1 || group === 7) current.decisions[i] = approve('当前 ' + i)
  if (group >= 2 && group <= 7) other.decisions[i] = approve('对方 ' + i)
  if (group === 8) other.decisions[i] = { text: '草稿 ' + i, status: 'pending' }
  if (group === 9) current.decisions[i] = other.decisions[i] = approve('一致 ' + i)
}
async function decoded(raw: string) {
  return { project: restore(raw).project, digest: await fingerprint(raw) }
}
const start = performance.now()
const peer = await decoded(save(other, 0))
const base = await decoded(save(shared, 0))
const local = restore(save(current, 0)).project
const prep = performance.now() - start
const comparisons: number[] = [],
  decisions: number[] = []
let data = ''
for (let run = 0; run < 7; run++) {
  const a = performance.now()
  const plan = compareReviews(local, peer, base)
  const b = performance.now()
  assert.equal(plan.proposals.length, 8400)
  assert.equal(plan.sameText, 2400)
  assert.equal(plan.keptLocal, 1200)
  const selections = bulkOffers(plan, new Map(), 'peer')
  assert.equal(selections.size, 6000)
  for (const row of plan.proposals) {
    if (row.kind === 'conflict') selections.set(row.i, { side: 'manual', text: '合并 ' + row.i })
    if (row.kind === 'draft') selections.set(row.i, { side: 'local' })
  }
  const changes = resolveReviews(local, plan, selections)
  const actual = local.decisions.slice()
  for (const c of [...changes, ...adjacentRevocations(local, changes)]) actual[c.i] = c.after
  const c = performance.now()
  assert.equal(changes.length, 7200)
  assert.equal(tally(actual).pending, 7200)
  if (run) {
    comparisons.push(b - a)
    decisions.push(c - b)
  }
  if (run === 6) data = save({ ...local, decisions: actual }, 0)
}
const reload = performance.now()
const result = restore(data).project
const reloadMs = performance.now() - reload
let checked = 0
for (const [i, d] of result.decisions.entries()) {
  const group = i % 10
  const expected =
    group === 7 ? '合并 ' + i : group >= 2 && group <= 6 ? '对方 ' + i : local.decisions[i].text
  assert.equal(d.text, expected)
  assert.equal(d.status, group >= 2 && group <= 7 ? 'pending' : local.decisions[i].status)
  assert.equal(d.origin?.peer, group >= 2 && group <= 7 ? peer.digest : undefined)
  if (d.origin) assert.equal(d.origin.conflict, group === 7)
  checked++
}
function med(values: number[]) {
  const s = values.slice().sort((a, b) => a - b)
  return +((s[2] + s[3]) / 2).toFixed(2)
}
console.log(
  JSON.stringify(
    {
      node: process.version,
      scope:
        '12,000 synthetic cues; first of seven warm-up omitted for medians. Elapsed ms are machine-dependent, no rendering or human time.',
      checked,
      proposals: 8400,
      bulkEligible: 6000,
      manualCombinations: 1200,
      keptDraftOut: 1200,
      reopened: 7200,
      incorrect: 0,
      setupAndInputRoundTripMs: +prep.toFixed(2),
      comparisonMedianMs: med(comparisons),
      resolveAndApplyMedianMs: med(decisions),
      restoreCombinedMs: +reloadMs.toFixed(2),
      sessionBytes: Buffer.byteLength(data),
    },
    null,
    2,
  ),
)
