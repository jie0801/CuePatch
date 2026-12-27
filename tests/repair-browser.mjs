import { chromium } from 'playwright-core'
import { strict as assert } from 'node:assert'
import { mkdir, readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { writeSrt, readSrt } from '../src/srt.ts'
import { restore } from '../src/session.ts'
const screenshots = 'test-results/captures'
await mkdir(screenshots, { recursive: true })
const channel = process.env.CUEPATCH_BROWSER || 'chrome'
const browser = await chromium.launch({ channel })
try {
  const context = await browser.newContext({
    locale: 'zh-CN',
    viewport: { width: 1280, height: 900 },
    acceptDownloads: true,
  })
  await context.setOffline(true)
  const p = await context.newPage()
  const errors = []
  p.setDefaultTimeout(4500)
  p.on('pageerror', (e) => {
    errors.push(e.message)
    console.log(e.message)
  })
  p.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url())
  })
  p.on('dialog', (d) => d.accept())
  const btn = (name) => p.getByRole('button', { name, exact: true })
  const click = (name) => btn(name).click()
  const dlg = p.getByRole('dialog')
  const close = () => dlg.getByLabel('关闭', { exact: true }).click()
  const current = () => p.locator('.cue-head h2').innerText()
  const go = async () => {
    await p.goto(new URL('../dist/CuePatch.html', import.meta.url).href)
    await p.locator('#edit').waitFor()
  }
  const shot = async (name) => {
    if (channel === 'chrome') await p.screenshot({ path: screenshots + '/' + name + '.png' })
  }
  const upload = (label, raw) =>
    dlg
      .getByLabel(label, { exact: true })
      .setInputFiles({ name: label + '.srt', mimeType: 'text/plain', buffer: Buffer.from(raw) })
  const choose = async (files) => {
    await click('导入文件')
    for (let i = 0; i < 3; i++) {
      const label = ['旧版原文', '旧版译文', '新版原文'][i]
      await upload(label, files[i])
      await dlg.getByText(label + '.srt', { exact: false }).waitFor()
    }
  }
  const download = async (label) => {
    const [dl] = await Promise.all([p.waitForEvent('download'), click(label)])
    const parts = []
    for await (const part of await dl.createReadStream()) parts.push(part)
    return Buffer.concat(parts).toString('utf8')
  }
  await go()
  const old = readSrt(await readFile('examples/lighthouse.v1.en.srt', 'utf8'))
  const translated = readSrt(await readFile('examples/lighthouse.v1.zh.srt', 'utf8'))
  const shifted = translated.map((c) => ({
    from: Math.round(c.from * 1.021) + 1200,
    to: Math.round(c.to * 1.021) + 1200,
    text: c.text,
  }))
  await choose([old, shifted, old].map(writeSrt))
  await click('诊断与校准')
  await dlg.getByText(/匹配 18 \/ 18/).waitFor()
  await dlg.getByLabel(/确认使用预览/).check()
  await shot('calibration')
  await click('开始比对')
  await dlg.waitFor({ state: 'hidden' })
  assert.equal(await p.locator('#edit').inputValue(), translated[0].text)
  const saved = restore(await download('保存项目'))
  assert.ok(saved.project.reviewAll)
  assert.equal(saved.project.mapping.mapping.length, 18)
  await click('查看校准')
  await dlg.getByText(/转换倍率/).waitFor()
  await close()
  await click('导出')
  assert.ok(await btn('下载译文 SRT').isDisabled())
  await close()
  const bilingual = translated.map((c, i) => ({
    ...c,
    text: (i === 8 ? translated[13].text : c.text) + '\n' + old[i].text,
  }))
  await choose([old, bilingual, old].map(writeSrt))
  await dlg.getByLabel('旧译取行').selectOption('first')
  await click('开始比对')
  await click('按组复核')
  await dlg.locator('summary').click()
  await shot('group')
  await click('确认本组 2 条')
  await btn('导出译文').waitFor()
  const session = restore(await download('保存项目'))
  assert.equal(session.project.decisions[8].grouped, true)
  await click('撤销')
  await btn('按组复核').waitFor()
  assert.equal(await current(), '#009')
  await click('重做')
  await click('导出译文')
  const final = readSrt(await download('下载译文 SRT'))
  assert.equal(final.length, 18)
  assert.ok(final.every((c, i) => c.text === bilingual[i].text.split('\n')[0]))
  await close()
  console.log(
    'PASS',
    channel,
    'drift preview, mandatory review, session, bilingual extraction, grouped confirmation, undo/redo, final SRT.',
  )
  if (existsSync('test-results/hf/33-trans.srt')) {
    const files = await Promise.all(
      ['old', 'trans', 'new'].map((s) => readFile('test-results/hf/33-' + s + '.srt', 'utf8')),
    )
    await choose(files)
    await dlg.getByLabel('旧译取行').selectOption('first')
    await click('开始比对')
    await click('按组复核')
    await click('确认本组 3 条')
    assert.equal(await current(), '#010')
    const re = restore(await download('保存项目'))
    assert.deepEqual(
      re.project.decisions.flatMap((d, i) => (d.status === 'pending' ? [i + 1] : [])),
      [10, 103],
    )
    console.log(
      'PASS public revision 33: 109 cues, 3 identical repeats reviewed together, remaining #010 and #103 are precisely the 2 changed lines.',
    )
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
