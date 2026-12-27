// Real divergent edits to a single subtitle file, from an Apache-2.0
// course repository. Only the Git object IDs and measurements are shipped.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { openProject, approve, deliver } from '../src/project.ts'
import { readSrt } from '../src/srt.ts'
import { sameClock, selectedLines } from '../src/repair.ts'
import { save, restore } from '../src/session.ts'
import { compareReviews, bulkOffers, resolveReviews, fingerprint } from '../src/merge.ts'
import type { Selection } from '../src/merge.ts'

type Ref = 'base' | 'local' | 'peer' | 'merged'
interface Snapshot {
  ref: string
  en: string
  'zh-CN': string
}
const manifest: { file: string; versions: Record<Ref, Snapshot> } = JSON.parse(
  await readFile('scripts/review-history.json', 'utf8'),
)
const { file, versions } = manifest
const root = 'test-results/merge-history'
const repository = 'huggingface/course'
const gitId = (buf: Buffer) =>
  createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex')
assert.match(file, /^[a-z0-9_()-]+\.srt$/)
async function get(k: Ref, lang: 'en' | 'zh-CN') {
  const ref = versions[k].ref
  const id = versions[k][lang]
  assert.match(ref, /^[a-f0-9]{40}$/)
  assert.match(id, /^[a-f0-9]{40}$/)
  const path = `${root}/${id}.srt`
  if (process.argv.includes('--fetch')) {
    await mkdir(root, { recursive: true })
    const existing = await readFile(path).catch(() => undefined)
    if (!existing || gitId(existing) !== id) {
      const res = await fetch(
        `https://raw.githubusercontent.com/${repository}/${ref}/subtitles/${lang}/${encodeURIComponent(file)}`,
        { signal: AbortSignal.timeout(30000) },
      )
      assert.ok(res.ok, lang + ' ' + k + ' ' + res.status)
      const buf = Buffer.from(await res.arrayBuffer())
      assert.equal(gitId(buf), id)
      await writeFile(path, buf)
    }
  }
  const buf = await readFile(path)
  assert.equal(gitId(buf), id)
  return { name: lang + '-' + file, raw: new TextDecoder('utf8', { fatal: true }).decode(buf) }
}

export async function reviewData() {
  assert.ok(
    Object.values(versions).every((v) => v.en === versions.base.en),
    'English source changed',
  )
  const en = await get('base', 'en')
  const old = await get('base', 'zh-CN')
  const fresh = () => openProject([en, old, en], true, { line: 'first' })
  const source = readSrt(en.raw)
  async function prepare(k: Ref) {
    const p = fresh()
    const entries = readSrt((await get(k, 'zh-CN')).raw)
    assert.ok(sameClock(entries, source), k + ' differs in timing')
    const lines = selectedLines(entries, 'first')
    const second = selectedLines(entries, 'second')
    p.decisions = lines.map((c) => approve(c.text))
    const raw = save(p, 0)
    return {
      project: restore(raw).project,
      raw,
      digest: await fingerprint(raw),
      otherSideDifferences: second.filter((row, i) => source[i].text !== row.text).length,
    }
  }
  const base = await prepare('base'),
    local = await prepare('local'),
    peer = await prepare('peer')
  const preview = compareReviews(local.project, peer, base)
  const unbased = compareReviews(local.project, peer)
  const pending = bulkOffers(preview, new Map(), 'peer')
  // Only now consult the published resolution, independently of the preview.
  const merged = await prepare('merged')
  return { preview, unbased, pending, base, local, peer, merged }
}
if (import.meta.main) {
  const { preview, unbased, pending, base, local, peer, merged } = await reviewData()
  const kind = { same: 0, bothIdentical: 0, localOnly: 0, peerOnly: 0, diverged: 0 }
  const proposals = new Map(preview.proposals.map((r) => [r.i, r]))
  const sides = { local: 0, peer: 0, manual: 0 }
  const divergentRows: number[] = [],
    surprises: number[] = []
  const picks = new Map<number, Selection>(pending)
  const texts = local.project.decisions
  for (let i = 0; i < texts.length; i++) {
    const a = base.project.decisions[i].text,
      b = local.project.decisions[i].text,
      c = peer.project.decisions[i].text,
      d = merged.project.decisions[i].text
    const j = proposals.get(i)
    if (b === c) {
      if (a === b) kind.same++
      else kind.bothIdentical++
      assert.equal(j, undefined)
      if (d !== b) surprises.push(i + 1)
    } else if (a === b) {
      kind.peerOnly++
      assert.equal(j?.kind, 'offer')
      assert.equal(pending.get(i)?.side, 'peer')
      if (d !== c) surprises.push(i + 1)
    } else if (a === c) {
      kind.localOnly++
      assert.equal(j, undefined)
      if (d !== b) surprises.push(i + 1)
    } else {
      kind.diverged++
      divergentRows.push(i + 1)
      assert.equal(j?.kind, 'conflict')
      assert.ok(!pending.has(i))
      const side = d === b ? 'local' : d === c ? 'peer' : 'manual'
      sides[side]++
      picks.set(i, side === 'manual' ? { side, text: d } : { side })
    }
  }
  const changes = resolveReviews(local.project, preview, picks)
  const combined = { ...local.project, decisions: texts.slice() }
  for (const step of changes) {
    assert.equal(step.after.status, 'pending')
    combined.decisions[step.i] = step.after
  }
  const resumed = restore(save(combined, 0)).project
  const reopened = resumed.decisions.filter((d) => d.status === 'pending').length
  const same = resumed.decisions.filter((d, i) => d.text === merged.project.decisions[i].text).length
  assert.equal(same, texts.length - surprises.length)
  if (reopened) assert.throws(() => deliver(resumed), /还需确认/)
  for (const [i, d] of resumed.decisions.entries())
    if (d.status === 'pending') resumed.decisions[i] = { ...d, status: 'approved' }
  const output = readSrt(deliver(resumed))
  assert.ok(sameClock(output, merged.project.next))
  assert.equal(output.filter((c, i) => c.text === merged.project.decisions[i].text).length, same)
  console.log(
    JSON.stringify(
      {
        source: `https://github.com/${repository}/commit/${versions.merged.ref}`,
        ancestry: `https://github.com/${repository}/compare/${versions.local.ref}...${versions.peer.ref}`,
        file,
        scope:
          'First line of bilingual Chinese tracks, identical English blob and identical clocks verified. Review states synthesized as approved for all snapshots. Published resolution consulted only after classification. No human time, effort or translation quality measured.',
        rows: texts.length,
        extraLineDifferencesAgainstEnglish: [base, local, peer, merged].map(
          (d) => d.otherSideDifferences,
        ),
        kind,
        withoutBaseManualRows: unbased.proposals.length,
        bulkEligible: pending.size,
        divergentRows,
        recordedChoicesForConflicts: sides,
        differentOnUncontestedRows: surprises,
        pendingAfterResolution: reopened,
        matchingPublishedTextAfterRecordedChoices: same,
        matchingTimes: output.length,
      },
      null,
      2,
    ),
  )
}
