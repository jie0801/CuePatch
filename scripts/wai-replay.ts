// The WAI Perspectives series has both plain and audio-described editions.
// No artificial revisions, no downloading or redistributing subtitle bodies.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { openProject, approve, deliver } from '../src/project.ts'
import { compareTracks, payload } from '../src/compare.ts'
import { readVtt, vttProblem } from '../src/vtt.ts'
import { save, restore, tally } from '../src/session.ts'

const manifest: { revision: string; files: { name: string; blob: string }[] } = JSON.parse(
  await readFile('scripts/wai-fixtures.json', 'utf8'),
)
const base = 'wai-videos/perspectives/'
const episodes = manifest.files.flatMap(({ name }) => {
  const m = name.match(/^wai-videos\/perspectives\/en\/perspectives_([a-z-]+)\.en\.vtt$/)
  return m && m[1] !== 'compilation' ? [m[1]] : []
})
assert.equal(episodes.length, 10)
async function read(episode: string, lang: string, ad: boolean) {
  const name = `${base}${lang}/perspectives_${episode}${ad ? '_ad' : ''}.${lang}.vtt`
  const ref = manifest.files.find((f) => f.name === name)
  assert.ok(ref)
  const buffer = await readFile('test-results/wai/' + name)
  assert.equal(
    createHash('sha1').update(`blob ${buffer.length}\0`).update(buffer).digest('hex'),
    ref.blob,
  )
  const raw = new TextDecoder('utf8', { fatal: true, ignoreBOM: true }).decode(buffer)
  const { cues } = readVtt(raw)
  return { file: { name: name.split('/').at(-1)!, raw }, cues }
}
function sameClock(a: Awaited<ReturnType<typeof read>>, b: Awaited<ReturnType<typeof read>>) {
  return (
    a.cues.length === b.cues.length &&
    a.cues.every((c, i) => c.from === b.cues[i].from && c.to === b.cues[i].to)
  )
}
// Inspect each distinct source pair once, independent of translation language.
// These checks cover inventory, payload and timing. There is no human gold
// alignment for changes or cuts in the audio-described edition.
const comparison = { pairs: 0, old: 0, next: 0, check: 0, same: 0, timing: 0, unused: 0 }
for (const episode of episodes) {
  const left = readVtt((await read(episode, 'en', false)).file.raw)
  const right = readVtt((await read(episode, 'en', true)).file.raw)
  const diff = compareTracks(left, right)
  const rows = [...diff.check, ...diff.same, ...diff.timing]
  assert.deepEqual(
    rows.map((row) => row.next!).sort((a, b) => a - b),
    right.cues.map((_, i) => i),
  )
  const used = new Set(rows.flatMap((row) => row.old))
  assert.deepEqual(
    diff.unused.flatMap((row) => row.old),
    left.cues.flatMap((_, i) => (used.has(i) ? [] : [i])),
  )
  for (const row of [...diff.same, ...diff.timing]) {
    const i = row.old[0],
      j = row.next!
    assert.equal(payload(left, i), payload(right, j))
    assert.equal(left.document!.rows[i].settings, right.document!.rows[j].settings)
    const same = left.cues[i].from === right.cues[j].from && left.cues[i].to === right.cues[j].to
    assert.equal(same, diff.same.includes(row))
  }
  comparison.pairs++
  comparison.old += left.cues.length
  comparison.next += right.cues.length
  for (const g of ['check', 'same', 'timing', 'unused'] as const) comparison[g] += diff[g].length
}
const trials = []
const pendingDetails: Record<
  string,
  { rows: number; identicalReference: number; alreadyInEditor: number; oneReference: number }
> = Object.create(null)
const spacingOnly = {
  sourceEquivalent: 0,
  identicalTarget: 0,
  sameVoicesAndTokens: 0,
  changedTargetDespiteSameLayout: 0,
}
let oldClock = 0,
  bothClocks = 0,
  total = 0,
  auto = 0,
  identical = 0,
  missed = 0,
  readyByteIdentical = 0,
  nonidenticalNormalized = 0,
  repair = 0
const norm = (s: string) => s.normalize('NFC').replace(/\s+/gu, ' ').trim()
for (const episode of episodes)
  for (const lang of ['fr', 'id']) {
    const [en, tr, next, ref] = await Promise.all([
      read(episode, 'en', false),
      read(episode, lang, false),
      read(episode, 'en', true),
      read(episode, lang, true),
    ])
    const info = {
      episode,
      lang,
      sourceRows: en.cues.length,
      translationRows: tr.cues.length,
      newRows: next.cues.length,
      referenceRows: ref.cues.length,
    }
    if (!sameClock(en, tr)) {
      trials.push({ ...info, excluded: 'baseline clocks differ' })
      continue
    }
    oldClock++
    if (!sameClock(next, ref)) {
      trials.push({ ...info, excluded: 'reference clocks differ' })
      continue
    }
    bothClocks++
    const p = openProject([en.file, tr.file, next.file])
    const counts = tally(p.decisions)
    total += p.next.length
    auto += counts.auto
    let exact = 0,
      different = 0,
      available = 0,
      fixed = 0
    for (const [i, d] of p.decisions.entries()) {
      const expected = ref.cues[i].text
      if (d.status === 'auto') {
        if (d.text === expected) exact++
        else if (norm(d.text) !== norm(expected)) different++
      } else {
        const m = p.matches[i]
        const info = (pendingDetails[m.kind] ??= {
          rows: 0,
          identicalReference: 0,
          alreadyInEditor: 0,
          oneReference: 0,
        })
        info.rows++
        if (m.old.length === 1) info.oneReference++
        if (d.text === expected) info.alreadyInEditor++
        if (m.old.some((j) => p.translations[j].text === expected)) {
          available++
          info.identicalReference++
        }
        if (
          m.kind === 'edited' &&
          m.old.length === 1 &&
          norm(p.old[m.old[0]].text) === norm(p.next[i].text)
        ) {
          spacingOnly.sourceEquivalent++
          const identical = p.translations[m.old[0]].text === expected
          if (identical) spacingOnly.identicalTarget++
          const a = p.oldVtt!.rows[m.old[0]],
            b = p.vtt!.rows[i]
          if (
            JSON.stringify([a.voices, a.tokens]) === JSON.stringify([b.voices, b.tokens]) &&
            !p.formatReview[i]
          ) {
            spacingOnly.sameVoicesAndTokens++
            if (!identical) spacingOnly.changedTargetDespiteSameLayout++
          }
        }
      }
      if (d.status !== 'auto' || d.text !== expected) {
        if (d.status === 'auto') fixed++
        const fault = vttProblem(p.vtt?.rows[i], expected.trim())
        assert.equal(fault, '', episode + '/' + lang + '/' + (i + 1) + ' ' + fault)
        p.decisions[i] = approve(expected)
      }
    }
    identical += exact
    nonidenticalNormalized += different
    missed += available
    repair += fixed
    const out = deliver(restore(save(p, 0)).project)
    // Independent published text injected for pending or deviating rows.
    // This is an integrity check, not an estimate of user corrections.
    const output = readVtt(out)
    let outerSpaceRows = 0
    for (const [i, c] of output.cues.entries()) {
      const other = ref.cues[i]
      assert.equal(c.from, other.from)
      assert.equal(c.to, other.to)
      assert.ok(
        c.text.trim() === other.text.trim(),
        episode + '/' + lang + '/' + (i + 1) + ' text mismatch',
      )
      if (c.text !== other.text) outerSpaceRows++
    }
    const reference = readVtt(ref.file.raw)
    const differingVoices = output.document!.rows.filter(
      (row, i) => JSON.stringify(row.voices) !== JSON.stringify(reference.document!.rows[i].voices),
    ).length
    const bytes = out === ref.file.raw
    if (bytes) readyByteIdentical++
    trials.push({
      ...info,
      ...counts,
      autoIdentical: exact,
      autoDifferentEvenAfterWhitespace: different,
      pendingHasIdenticalOldText: available,
      outerSpaceRows,
      differingVoices,
      bytesIdenticalAfterSubstitution: bytes,
    })
  }
console.log(
  JSON.stringify(
    {
      source: `https://github.com/w3c/wai-website/tree/${manifest.revision}/${base}`,
      comparison,
      pendingDetails,
      spacingOnly,
      scope:
        '10 standard vs _ad English editions x fr/id. Reference targets are never used by the matching algorithm. Same episode across languages shares a source; no human time or adequacy claims.',
      attempted: trials.length,
      oldClock,
      bothClocks,
      newRows: total,
      auto,
      pending: total - auto,
      autoIdentical: identical,
      autoMismatch: repair,
      autoDifferentEvenAfterWhitespace: nonidenticalNormalized,
      pendingHasIdenticalOldText: missed,
      tracksWithMatchingTimesAndTrimmedTextAfterSubstitution: bothClocks,
      bytesIdenticalAfterSubstitution: readyByteIdentical,
      trials,
    },
    null,
    2,
  ),
)
