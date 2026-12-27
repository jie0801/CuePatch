import assert from 'node:assert/strict'
import { openProject } from '../src/project.ts'
import { writeSrt } from '../src/srt.ts'
import { inspectProject, createInspector, exceptionDecision } from '../src/quality.ts'
const n = 12000
function textTrack(t: (k: number) => string) {
  return writeSrt(
    Array.from({ length: n }, (_, i) => ({ from: i * 2400, to: i * 2400 + 2200, text: t(i) })),
  )
}
const file = (raw: string) => ({ name: 'synthetic.srt', raw })
const a = file(textTrack((i) => `Use route ${i} to pick up equipment Q${i % 100} at the northern quay.`))
const b = file(
  textTrack((i) => `从北码头沿路线 ${i} 领取${i % 7 === 0 ? '工具' : '设备'} Q${i % 100}。`),
)
const p = openProject([a, b, a])
const base = inspectProject(p)
assert.ok(!base.length)
p.quality.glossary = Array.from({ length: 100 }, (_, i) => `Q${i} = 设备 Q${i}`).join('\n')
const times: number[] = []
let flags = 0
for (let pass = 0; pass < 7; pass++) {
  const start = performance.now()
  const problems = inspectProject(p)
  times.push(Number((performance.now() - start).toFixed(2)))
  assert.equal(problems.length, Math.ceil(n / 7))
  assert.ok(problems.every((x) => x.row % 7 === 0 && x.rule === 'glossary'))
  flags = problems.length
}
const scan = createInspector()
assert.deepEqual(scan(p), inspectProject(p))
let current = p
const edits = []
for (let j = 0; j < 30; j++) {
  const i = j * 49
  const decisions = current.decisions.slice()
  if (j % 2 === 0) decisions[i] = exceptionDecision(decisions[i], 'glossary', '上下文要求')
  else
    decisions[i] = {
      ...decisions[i],
      text: decisions[i].text.replace('工具', '设备'),
      status: 'approved',
    }
  current = { ...current, decisions }
  const tick = performance.now()
  const live = scan(current)
  edits.push(Number((performance.now() - tick).toFixed(3)))
  assert.equal(live.filter((x) => !x.note).length, flags - j - 1)
  if (j % 6 === 0 || j === 29) assert.deepEqual(live, inspectProject(current))
}
const sorted = edits.slice().sort((a, b) => a - b)
console.log(
  JSON.stringify({
    cues: n,
    terms: 100,
    expected: Math.ceil(n / 7),
    found: flags,
    wrong: 0,
    passes: times,
    medianMs: times.slice().sort((a, b) => a - b)[3],
    edits,
    editMedianMs: (sorted[14] + sorted[15]) / 2,
    editP95Ms: sorted[28],
    postEditCount: scan(current).length,
  }),
)
