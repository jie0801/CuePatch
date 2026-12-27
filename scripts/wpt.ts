// Public, pinned Web Platform Tests or WAI website WebVTT files. Data fixtures only.
// Do not fetch HTML tests or run scripts supplied by the repository.
import { createHash } from 'node:crypto'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { dirname } from 'node:path'
import { readVtt, writeVtt } from '../src/vtt.ts'

const wai = process.argv.includes('--wai')
const dataset = wai ? 'wai' : 'wpt'
const repo = wai ? 'w3c/wai-website' : 'web-platform-tests/wpt'
const manifest: { revision: string; files: { name: string; blob: string }[] } = JSON.parse(
  await readFile('scripts/' + dataset + '-fixtures.json', 'utf8'),
)
const root = 'test-results/' + dataset
const base = wai ? '' : 'webvtt/parsing/file-parsing/tests/support/'
assert.match(manifest.revision, /^[0-9a-f]{40}$/)
for (const { name, blob } of manifest.files) {
  assert.match(name, /^(?:[\w-]+\/)*[\w-]+(?:\.[\w-]+)*\.vtt$/)
  assert.match(blob, /^[0-9a-f]{40}$/)
}
const expected = (data: Buffer) =>
  createHash('sha1').update(`blob ${data.length}\0`).update(data).digest('hex')
const address = `https://raw.githubusercontent.com/${repo}/${manifest.revision}/${base}`
if (process.argv.includes('--fetch')) {
  await mkdir(root, { recursive: true })
  const queue = manifest.files.slice()
  async function take() {
    for (let file = queue.shift(); file; file = queue.shift()) {
      const path = root + '/' + file.name
      const local = await readFile(path).catch(() => null)
      if (local && expected(local) === file.blob) continue
      let data: Buffer | undefined
      for (let n = 0; n < 3 && !data; n++) {
        const r = await fetch(address + file.name, { signal: AbortSignal.timeout(20000) }).catch(
          () => undefined,
        )
        if (r?.ok) data = Buffer.from(await r.arrayBuffer())
      }
      assert.ok(data, file.name + ' failed to download')
      assert.equal(expected(data), file.blob, file.name)
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, data)
    }
  }
  await Promise.all(Array.from({ length: 3 }, take))
}
const results: { name: string; accepted: boolean; cues?: number; reason?: string }[] = []
for (const file of manifest.files) {
  const buf = await readFile(root + '/' + file.name)
  assert.equal(expected(buf), file.blob, file.name)
  let raw: string
  try {
    raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buf)
  } catch (e) {
    if (!(e instanceof TypeError)) throw e
    results.push({ name: file.name, accepted: false, reason: '字幕不是有效的 UTF-8' })
    continue
  }
  let track
  try {
    track = readVtt(raw)
  } catch (e) {
    const reason = (e as Error).message
    assert.match(reason, /字幕|WebVTT/)
    results.push({ name: file.name, accepted: false, reason })
    continue
  }
  const out = writeVtt(raw, track.document!, track.cues)
  assert.ok(Buffer.from(out).equals(buf), file.name + ' no-op changed original bytes')
  results.push({ name: file.name, accepted: true, cues: track.cues.length })
}
const kept = results.filter((r) => r.accepted)
console.log(
  JSON.stringify(
    {
      source: `https://github.com/${repo}/tree/${manifest.revision}/${base}`,
      scope: wai
        ? 'all .vtt files on WAI website at pinned revision; round-trip only'
        : 'strict editable subset; includes invalid, empty and recovery fixtures, no conformance score',
      cues: kept.reduce((a, b) => a + (b.cues ?? 0), 0),
      samples: results.length,
      accepted: kept.length,
      identicalNoOp: kept.length,
      rejected: results.length - kept.length,
      results,
    },
    null,
    2,
  ),
)
