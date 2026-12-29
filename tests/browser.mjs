import { chromium } from 'playwright-core'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { readSrt, writeSrt } from '../src/srt.ts'
import { restore } from '../src/session.ts'

const root = new URL('../', import.meta.url)
const path = (rel) => fileURLToPath(new URL(rel, root))
const read = (rel) => readFile(path(rel), 'utf8')
const screenshots = 'test-results/captures'
await mkdir(path(screenshots), { recursive: true })
const file = new URL('dist/CuePatch.html', root).href
const errors = [],
  external = []
const browser = await chromium.launch({
  channel: process.env.CUEPATCH_BROWSER || 'chrome',
  headless: true,
})
console.log('Browser', browser.version())
try {
  const context = await browser.newContext({
    acceptDownloads: true,
    viewport: { width: 1440, height: 900 },
    locale: 'zh-CN',
  })
  await context.setOffline(true)
  const page = await context.newPage()
  page.setDefaultTimeout(5500)
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.log('PageError', e.message)
  })
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      errors.push(msg.text())
      console.log('Console error', msg.text())
    }
  })
  page.on('request', (req) => {
    if (/^https?:/.test(req.url())) external.push(req.url())
  })
  page.on('dialog', (d) => d.accept())
  const button = (name) => page.getByRole('button', { name, exact: true })
  const dialog = page.getByRole('dialog')
  const editor = page.locator('#edit')
  const click = (name) => button(name).click()
  const close = () => dialog.getByLabel('关闭', { exact: true }).click()
  const shot = async (name) => {
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: path(screenshots + '/' + name + '.png'), animations: 'disabled' })
  }
  const getDownload = async (trigger) => {
    const [download] = await Promise.all([page.waitForEvent('download'), trigger()])
    const buffer = await download.createReadStream()
    let data = ''
    buffer.setEncoding('utf8')
    for await (const chunk of buffer) data += chunk
    assert.equal(await download.failure(), null)
    return { data, name: download.suggestedFilename() }
  }
  await page.goto(file)
  await editor.waitFor()
  assert.equal(await page.locator('ins').innerText(), 'twelve')
  assert.equal(await page.locator('del').innerText(), 'eight')
  assert.equal(await page.locator('.cue-head h2').innerText(), '#003')
  await shot('workbench')
  for (const [width, height] of [
    [1280, 720],
    [1024, 768],
    [390, 844],
    [320, 640],
  ]) {
    await page.setViewportSize({ width, height })
    const result = await page.evaluate(() => {
      const desk = document.querySelector('main')
      return {
        width: desk.clientWidth,
        content: desk.scrollWidth,
        bottom: document.querySelector('.confirm').getBoundingClientRect().bottom,
        body: document.body.scrollWidth,
      }
    })
    console.log(width, height, result)
    if (width === 390) await shot('mobile')
    if (width === 1280) await shot('laptop')
    assert.ok(result.body <= width && result.content <= result.width + 1)
    if (width >= 1024) assert.ok(result.bottom <= height)
  }
  await click('字幕列表')
  await page.locator('aside .row').nth(0).click()
  assert.equal(await editor.inputValue(), '日出前，岛上一片寂静。')
  await page.setViewportSize({ width: 1440, height: 900 })
  await click('下一条待复核')
  await click('导出')
  assert.equal(await button('下载译文 SRT').isDisabled(), true)
  await click('继续复核')
  await click('带入旧译')
  assert.equal(await editor.inputValue(), '灯光每八秒闪一次。')
  await click('撤销')
  assert.equal(await editor.inputValue(), '')
  await click('重做')
  assert.equal(await editor.inputValue(), '灯光每八秒闪一次。')
  await click('撤销')
  await click('导入文件')
  await shot('import')
  const select = async (label, name, raw) => {
    await dialog.getByLabel(label, { exact: true }).setInputFiles({
      name,
      mimeType: 'text/plain',
      buffer: Buffer.from(raw),
    })
  }
  const old = await read('examples/lighthouse.v1.en.srt')
  const translated = await read('examples/lighthouse.v1.zh.srt')
  const next = await read('examples/lighthouse.v2.en.srt')
  const expected = readSrt(await read('examples/expected.zh.srt'))
  await select('旧版原文', 'v1.en.srt', old)
  await select('旧版译文', 'bad.zh.srt', translated.replace('00:00:00,670', '00:00:00,671'))
  await select('新版原文', 'v2.en.srt', next)
  await click('开始比对')
  assert.match(await dialog.getByRole('alert').innerText(), /时间码不一致/)
  await select('旧版译文', 'v1.zh.srt', translated)
  await click('开始比对')
  await dialog.waitFor({ state: 'hidden' })
  await page.locator('.nav-top .toggle button').nth(1).click()
  assert.equal(await page.locator('.row').count(), 7)
  await page.getByLabel('搜索字幕').fill('listen')
  assert.equal(await page.locator('.row').count(), 2)
  await page.getByLabel('搜索字幕').fill('')
  await editor.fill(expected[2].text)
  await editor.press('Control+Enter')
  assert.equal(await page.locator('.cue-head h2').innerText(), '#005')
  await editor.fill('这是一条草稿')
  const saved = await getDownload(() => click('保存项目'))
  assert.match(saved.name, /\.cuepatch\.json$/)
  assert.equal(restore(saved.data).current, 4)
  await writeFile(path(screenshots + '/resume.cuepatch.json'), saved.data)
  await page.reload()
  await click('导入文件')
  await select('恢复项目', saved.name, saved.data)
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(await editor.inputValue(), '这是一条草稿')
  await editor.fill('空行\n\n断句')
  assert.ok(await page.locator('.confirm').isDisabled())
  for (const i of [4, 6, 7, 9, 10, 13]) {
    assert.equal(await page.locator('.cue-head h2').innerText(), '#' + String(i + 1).padStart(3, '0'))
    if (i === 7) {
      await click('查看同文旧译')
      await dialog.waitFor()
      assert.equal(await dialog.locator('.library>div').count(), 2)
      await dialog.getByRole('button', { name: '带入旧译' }).first().click()
      assert.equal(await editor.inputValue(), expected[i].text)
    }
    await editor.fill(expected[i].text)
    await page.locator('.confirm').click()
  }
  await click('导出译文')
  await shot('export')
  const final = await getDownload(() => click('下载译文 SRT'))
  assert.match(final.name, /\.translated\.srt$/)
  assert.deepEqual(readSrt(final.data), expected)
  await writeFile(path(screenshots + '/lighthouse.translated.srt'), final.data)
  const log = (await getDownload(() => click('下载复核记录'))).data
  const audit = JSON.parse(log)
  await writeFile(path(screenshots + '/lighthouse.review.json'), log)
  assert.deepEqual(audit.summary, { auto: 11, approved: 7, pending: 0 })
  assert.equal(audit.rows[7].manualReference.number, 9)
  await close()
  await editor.fill('改动已确认的译文')
  await click('导出')
  assert.ok(await button('下载译文 SRT').isDisabled())
  await close()
  await click('未引用旧句 1')
  assert.match(await dialog.innerText(), /我们坐渡轮/)
  await dialog.getByRole('button', { name: '带入旧译' }).click()
  await button('未引用旧句 0').waitFor()
  const edited = restore((await getDownload(() => click('保存项目'))).data)
  assert.equal(edited.project.decisions[edited.current].picked, 5)
  await click('撤销')
  await button('未引用旧句 1').waitFor()
  await click('导入文件')
  const make = (target = false) =>
    writeSrt(
      Array.from({ length: 3000 }, (_, i) => ({
        from: i * 2500,
        to: i * 2500 + 1700,
        text: target
          ? '译文 ' + i
          : i === 0
            ? '<img src="https://invalid.example/none" onerror="throw 1">'
            : 'Line ' + i,
      })),
    )
  const source = make()
  await select('旧版原文', 'large.old.srt', source)
  await select('旧版译文', 'large.translated.srt', make(true))
  await select('新版原文', 'large.new.srt', source)
  await dialog.getByRole('checkbox').check()
  const start = performance.now()
  await click('开始比对')
  await dialog.waitFor({ state: 'hidden' })
  await page.locator('.cue-head h2').getByText('#001').waitFor()
  console.log(
    '3000-cue full review open, click to first row (ms):',
    Math.round(performance.now() - start),
  )
  assert.equal(await page.locator('.row').count(), 80)
  assert.equal(await editor.inputValue(), '译文 0')
  assert.equal(await page.locator('img').count(), 0)
  assert.match(await page.locator('.compare').innerText(), /<img src=/)
  await page.getByRole('slider').press('End')
  assert.equal(await editor.inputValue(), '译文 2999')
  await page.locator('.row[aria-current="true"]').getByText('Line 2999').waitFor()
  await page.locator('.confirm').click()
  assert.equal(await editor.inputValue(), '译文 0')
  await click('导出')
  assert.match(await dialog.innerText(), /2999 条待复核/)
  await close()
  assert.deepEqual(errors, [])
  assert.deepEqual(external, [])
  console.log(
    'PASS offline UI, mismatch rejection, undo, search, session, 18 final cues and timestamps, audit, export gate',
  )
  console.log('HTTP(S) requests:', external.length, 'browser errors:', errors.length)
} finally {
  await browser.close()
}
