// File-level QA workload, not a human quality grade. Keeps all text out of JSON.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { openProject, approve, deliver } from '../src/project.ts'
import { readSrt } from '../src/srt.ts'
import { inspectProject, rules, defaultQuality, textMetrics } from '../src/quality.ts'
import type { Issue } from '../src/quality.ts'

const files = []
const summarize = (flags: Issue[]) =>
  Object.fromEntries(rules.map((k) => [k, flags.filter((x) => x.rule === k).length]))
const all: Issue[] = []
const widthCounts = [18, 22, 28, 32, 38, 42].map((limit) => ({ limit, affected: 0 }))
let total = 0,
  rows = 0,
  oldCount = 0,
  warned = 0,
  controls = 0,
  detected = 0,
  retained = 0
for (const id of ['00', '33', '41', '59', '62']) {
  const [old, trans, next, target] = await Promise.all(
    ['old', 'trans', 'new', 'target'].map(async (part) => ({
      name: part + '.srt',
      raw: await readFile('test-results/hf/' + id + '-' + part + '.srt', 'utf8'),
    })),
  )
  const p = openProject([old, trans, next], false, { line: 'first' })
  const zh = readSrt(target.raw)
  const edits: number[] = []
  p.next.forEach((c, i) => {
    assert.equal(p.old[i].from, c.from)
    assert.equal(p.old[i].to, c.to)
    assert.equal(zh[i].from, c.from)
    assert.equal(zh[i].to, c.to)
    if (p.old[i].text !== c.text) edits.push(i)
    if (p.decisions[i].status === 'pending') p.decisions[i] = approve(zh[i].text.split('\n')[0])
  })
  const srt = deliver(p)
  const flags = inspectProject(p)
  for (const setting of widthCounts)
    setting.affected += p.decisions.filter((d) => textMetrics(d.text).longest > setting.limit).length
  assert.equal(srt, deliver(p))
  all.push(...flags)
  total += p.next.length
  const affected = new Set(flags.map((x) => x.row)).size
  rows += affected
  const copied = edits.filter((i) => p.decisions[i].text === p.translations[i].text)
  const flagged = copied.filter((i) => flags.some((x) => x.row === i && x.rule === 'unchanged'))
  oldCount += copied.length
  warned += flagged.length
  files.push({
    id,
    cues: p.next.length,
    affected,
    counts: summarize(flags),
    changes: edits.map((i) => i + 1),
    sameTranslation: copied.map((i) => i + 1),
    sameFlagged: flagged.map((i) => i + 1),
    numericRows: flags.filter((x) => x.rule === 'numbers').map((x) => x.row + 1),
  })
  // Isolated positive controls added only to copies, never historical output.
  const eligible = p.next.flatMap((c, i) =>
    !flags.some((x) => x.row === i && x.rule === 'numbers') && c.text.match(/\d/) ? [i] : [],
  )
  const mutated = {
    ...p,
    decisions: p.decisions.map((d, i) => (eligible.includes(i) ? approve(d.text + ' 862741%') : d)),
  }
  const predictions = new Set(
    inspectProject(mutated)
      .filter((x) => x.rule === 'numbers')
      .map((x) => x.row),
  )
  controls += eligible.length
  detected += eligible.filter((i) => predictions.has(i)).length
  retained += flags.filter((x) => x.rule === 'numbers' && predictions.has(x.row)).length
}
console.log(
  JSON.stringify(
    {
      method:
        'existing first-line translations, recorded timing and changed sources; no independent labels',
      defaults: defaultQuality,
      widthCounts,
      numericWithNeighbor: all.filter((x) => x.neighbor !== undefined).length,
      cues: total,
      rowsAtLeastOne: rows,
      flags: all.length,
      counts: summarize(all),
      identicalAtEdit: oldCount,
      unchangedReminders: warned,
      positiveControls: {
        eligible: controls,
        extraNumberDetected: detected,
        originalNumericAlertsRetained: retained,
      },
      files,
    },
    null,
    2,
  ),
)
assert.equal(total, 450)
assert.equal(detected, controls)
assert.ok(controls > 0)
