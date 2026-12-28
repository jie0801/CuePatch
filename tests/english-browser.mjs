import { browserCase } from './app-driver.mjs'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { readSrt } from '../src/srt.ts'
import { readVtt } from '../src/vtt.ts'
import { restore } from '../src/session.ts'

const file = new URL('../dist/CuePatch.en.html', import.meta.url).href
const read = (name) => readFile('examples/' + name, 'utf8')
const old = await read('lighthouse.v1.es.srt')
const original = readSrt(old)
const previousSource = readSrt(await read('lighthouse.v1.en.srt'))
// After a join, unchanged lines may have new cue numbers.
function expectedMatch(source) {
  const matches = previousSource.flatMap((cue, i) => (cue.text === source ? [original[i].text] : []))
  assert.equal(matches.length, 1)
  return matches[0]
}
const revised = readSrt(await read('lighthouse.v2.en.srt'))
const edits = new Map([
  [3, 'El faro emite un destello cada doce segundos.'],
  [5, 'Competíamos por subir primero las escaleras.'],
  [7, 'Giro la llave. Los engranajes de latón se ponen en marcha.'],
  [8, 'Escucha.'],
  [10, 'En las noches despejadas,'],
  [11, 'podemos ver la costa.'],
  [14, 'Presta atención.'],
])
let checkpoint
await browserCase(async ({ p, editor, btn, dlg, wait, click, download, upload, current, text }) => {
  assert.equal(await p.locator('html').getAttribute('lang'), 'en')
  assert.equal(await current(), '#003')
  assert.equal(await p.locator('ins').innerText(), 'twelve')
  assert.match(await p.locator('.tip').innerText(), /ocho.*doce/)
  for (const width of [320, 390, 768, 900, 1366]) {
    await p.setViewportSize({ width, height: 800 })
    assert.ok(
      await p.evaluate(() =>
        ['body', 'main', '.topbar'].every((s) => {
          const el = document.querySelector(s)
          return el.scrollWidth <= el.clientWidth + 1
        }),
      ),
      'UI overflow at ' + width,
    )
  }
  for (const name of ['Import', 'Quality check', 'Help', 'Export']) {
    await click(name)
    assert.doesNotMatch(await dlg.innerText(), /\p{Script=Han}/u)
    if (name === 'Export') assert.ok(await btn('Download SRT').isDisabled())
    await dlg.getByLabel('Close', { exact: true }).click()
  }
  await click('Use previous')
  assert.equal(await editor.inputValue(), original[2].text)
  await text(edits.get(3))
  assert.equal(await current(), '#005')
  // Even text that looks identical to a UI string must stay untouched.
  await editor.fill('导出 · 译文复核')
  checkpoint = await download('Save project')
  assert.equal(restore(checkpoint).project.decisions[4].text, '导出 · 译文复核')
  await p.reload()
  await click('Import')
  await upload('Restore project', checkpoint, 'demo.cuepatch.json')
  await wait()
  assert.equal(await editor.inputValue(), '导出 · 译文复核')
  for (const [n, line] of edits) {
    if (n === 3) continue
    assert.equal(await current(), '#' + String(n).padStart(3, '0'))
    await text(line)
  }
  await click('Export translation')
  const result = readSrt(await download('Download SRT'))
  assert.deepEqual(
    result,
    revised.map((cue, i) => ({ ...cue, text: edits.get(i + 1) ?? expectedMatch(cue.text) })),
  )
  assert.deepEqual(JSON.parse(await download('Download review log')).summary, {
    auto: 11,
    approved: 7,
    pending: 0,
  })
  await p.reload()
  await click('Import')
  for (const [index, name] of ['pier.v1.en.vtt', 'pier.v1.zh.vtt', 'pier.v2.en.vtt'].entries()) {
    await upload(
      ['Previous source', 'Previous translation', 'New source'][index],
      await read(name),
      name,
    )
    await dlg.getByTitle(name, { exact: true }).first().waitFor()
  }
  await click('Compare')
  await wait()
  await text(readVtt(await read('pier.expected.zh.vtt')).cues[1].text)
  await click('Insert tags')
  assert.match(await editor.inputValue(), /⟦Translation 1⟧/)
  assert.ok(await p.locator('.confirm').isDisabled())
  await editor.fill((await editor.inputValue()).replaceAll('Translation', '译文'))
  assert.ok(await p.locator('.confirm').isDisabled())
}, file)
let savedZH
await browserCase(async ({ resume, editor, download }) => {
  await resume(checkpoint)
  assert.equal(await editor.inputValue(), '导出 · 译文复核')
  await editor.fill('Revisión 中文')
  savedZH = await download('保存项目')
})
await browserCase(async ({ click, upload, wait, editor }) => {
  await click('Import')
  await upload('Restore project', savedZH, 'resume.cuepatch.json')
  await wait()
  assert.equal(await editor.inputValue(), 'Revisión 中文')
}, file)
console.log(
  'PASS offline English demo, 18 cues, 11 reused, WebVTT tags and bilingual project round trip',
)
