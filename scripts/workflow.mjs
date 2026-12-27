// This is a browser-operation comparison only. No human time or semantic grades.
import { createHash } from 'node:crypto'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { unzipSync } from 'fflate'
import { browserCase } from '../tests/app-driver.mjs'
import { readSrt } from '../src/srt.ts'
import { openProject } from '../src/project.ts'

const artifact = 'CuePatch-0.2.0.zip'
const prev = existsSync(artifact) ? artifact : 'test-results/' + artifact
const archive = await readFile(prev)
assert.equal(
  createHash('sha256').update(archive).digest('hex'),
  '607abf8a5ad59295b3dbb8dc49216082912a927e3d48256c7c8ebee78a2d1bc0',
)
const js = unzipSync(archive, { filter: (f) => f.name === 'CuePatch/dist/CuePatch.html' })
await mkdir('test-results', { recursive: true })
const prior = 'test-results/workflow-v02.html'
await writeFile(prior, js['CuePatch/dist/CuePatch.html'])

const version = JSON.parse(await readFile('package.json', 'utf8')).version
const versions = [
  ['0.2.0', pathToFileURL(resolve(prior)).href],
  [version, undefined],
]
const original = ['00', '33', '41', '59', '62']
const runs = []
const historical = await Promise.all(
  original.map(async (id) => {
    const [old, trans, next, target] = await Promise.all(
      ['old', 'trans', 'new', 'target'].map((k) => readFile(`test-results/hf/${id}-${k}.srt`, 'utf8')),
    )
    const inputs = [old, trans, next]
    const p = openProject(
      inputs.map((raw, i) => ({ raw, name: i + '.srt' })),
      false,
      { line: 'first' },
    )
    const zh = readSrt(target)
    const queue = p.decisions.flatMap((d, i) => (d.status === 'pending' ? [i] : []))
    const expected = p.next.map((c, i) => ({
      ...c,
      text: queue.includes(i) ? zh[i].text.split('\n')[0] : p.decisions[i].text,
    }))
    return { id, inputs, queue, expected }
  }),
)
const painted = (p) =>
  p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true)))))
const sha = (s) => createHash('sha256').update(s).digest('hex')
for (const [app, url] of versions) {
  const results = []
  await browserCase(async ({ p, choose, click, dlg, close, wait, editor, current, download }) => {
    await p.setViewportSize({ width: 1280, height: 720 })
    for (const { id, inputs, queue, expected } of historical) {
      await choose(inputs)
      await dlg.getByLabel('旧译取行').selectOption('first')
      await click('开始比对')
      await wait()
      const record = {
        id,
        pending: queue.length,
        initialFocusClicks: 0,
        refocusClicks: 0,
        invisibleEditor: 0,
        verified: 0,
      }
      for (let k = 0; k < queue.length; k++) {
        const i = queue[k]
        await painted(p)
        assert.equal(await current(), '#' + String(i + 1).padStart(3, '0'))
        const state = await editor.evaluate((el) => ({
          active: document.activeElement === el,
          above: el.getBoundingClientRect().top < 0,
          below: el.getBoundingClientRect().bottom > window.innerHeight,
        }))
        if (state.above || state.below) record.invisibleEditor++
        if (!state.active) {
          await editor.click()
          if (!k) record.initialFocusClicks++
          else record.refocusClicks++
        }
        assert.equal(await editor.inputValue(), '')
        // No locator.fill() or locator.press(): these would grant focus to both arms.
        await p.keyboard.insertText(expected[i].text)
        assert.equal(await editor.inputValue(), expected[i].text)
        await p.keyboard.press('Control+Enter')
      }
      await click('导出译文')
      const srt = await download('下载译文 SRT')
      await close()
      assert.deepEqual(readSrt(srt), expected)
      record.verified = expected.length
      record.outputSha256 = sha(srt)
      results.push(record)
    }
  }, url)
  const sum = (field) => results.reduce((n, r) => n + r[field], 0)
  runs.push({
    app,
    entries: sum('verified'),
    pending: sum('pending'),
    transitions: sum('pending') - historical.length,
    initialClicks: sum('initialFocusClicks'),
    refocusClicks: sum('refocusClicks'),
    invisibleEditor: sum('invisibleEditor'),
    results,
  })
}
assert.deepEqual(
  runs[0].results.map((r) => r.outputSha256),
  runs[1].results.map((r) => r.outputSha256),
)
assert.equal(runs[1].refocusClicks, 0)
assert.equal(runs[1].entries, 450)
const out = {
  kind: 'automated-keyboard-replay-only',
  channel: process.env.CUEPATCH_BROWSER || 'chrome',
  viewport: '1280x720',
  runs,
}
console.log(JSON.stringify(out, null, 2))
