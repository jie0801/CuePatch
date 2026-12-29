// Exercise the packaged file and the generated Pages URLs with the network
// disabled. The browser must not request the user's file, our site or a CDN.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { restore } from '../src/session.ts'
import { writeSrt } from '../src/srt.ts'

const browser = await chromium.launch({ channel: process.env.CUEPATCH_BROWSER || 'chrome' })
const base = 'https://jie0801.github.io/CuePatch/'
const problems = []
const samples = await Promise.all(
  ['v1.en', 'v1.zh', 'v2.en'].map(async (name) => ({
    name: 'private-' + name + '.srt',
    mimeType: 'text/plain',
    buffer: await readFile('examples/lighthouse.' + name + '.srt'),
  })),
)
const [old, trans, next] = samples
const counts = async (p) => (await p.locator('.cp-tabs b').allInnerTexts()).map(Number)
async function save(p, button) {
  const [file] = await Promise.all([p.waitForEvent('download'), button.click()])
  const chunks = []
  for await (const chunk of await file.createReadStream()) chunks.push(chunk)
  return Buffer.concat(chunks).toString('utf8')
}
async function sizes(p) {
  for (const width of [320, 390, 640, 768, 900, 1200, 1366]) {
    await p.setViewportSize({ width, height: 800 })
    assert.ok(
      await p.evaluate(() => document.body.scrollWidth <= innerWidth + 1),
      'page overflow ' + width,
    )
  }
}
try {
  const context = await browser.newContext({ offline: true, acceptDownloads: true })
  context.setDefaultTimeout(6000)
  context.on('page', (p) => p.on('pageerror', (e) => problems.push(e.message)))
  context.on('request', (r) => {
    if (/^https?:/.test(r.url())) problems.push(r.url())
  })
  const editor = await context.newPage()
  await editor.goto(new URL('../dist/CuePatch.html', import.meta.url).href)
  await editor.getByRole('button', { name: '导入文件', exact: true }).click()
  const [p] = await Promise.all([
    context.waitForEvent('page'),
    editor.locator('dialog .cp-link').click(),
  ])
  const input = (i) => p.locator('.cp-file input').nth(i)
  const button = (name) => p.getByRole('button', { name, exact: true })
  const wait = () => p.locator('.cp-results').waitFor()
  await wait()
  assert.equal(new URL(p.url()).hash, '#compare')
  assert.equal(await p.locator('.cp-copy').count(), 0)
  assert.deepEqual(await counts(p), [7, 11, 0, 1])
  assert.equal(await p.locator('del').first().innerText(), 'eight')
  assert.equal(await p.locator('ins').first().innerText(), 'twelve')
  await p.locator('.cp-tabs button').nth(3).click()
  assert.equal(await p.locator('.cp-row').count(), 1)
  await input(1).setInputFiles(next)
  await p.getByTitle(next.name).waitFor()
  assert.equal(await p.locator('.cp-results').count(), 0)
  assert.doesNotMatch(await p.locator('.cp-pair').innerText(), /lighthouse/)
  await input(0).setInputFiles(old)
  await wait()
  assert.deepEqual(await counts(p), [7, 11, 0, 1])
  const report = await save(p, button('下载差异报告'))
  assert.match(report, /eight seconds/)
  assert.match(report, /twelve seconds/)
  assert.doesNotMatch(report, /private-/)
  await button('交换新旧版本').click()
  assert.equal(await p.locator('.cp-file .clip').first().innerText(), next.name)
  await button('交换新旧版本').click()
  await input(1).setInputFiles({ ...next, buffer: Buffer.from([255, 254]) })
  await p.getByRole('alert').waitFor()
  assert.equal(await p.locator('.cp-results').count(), 0)
  assert.equal(await p.getByTitle(old.name).count(), 1)
  await input(1).setInputFiles(next)
  await wait()
  await button('添加旧译复核').click()
  const dlg = p.getByRole('dialog')
  await dlg.waitFor()
  assert.equal(await dlg.locator('.slot.loaded').count(), 2)
  await dlg.getByLabel('旧版译文', { exact: true }).setInputFiles(trans)
  await button('开始比对').click()
  await p.locator('#edit').waitFor()
  assert.equal(await p.locator('.cue-head h2').innerText(), '#003')
  assert.equal(await p.locator('.project b').count(), 0)
  const project = restore(await save(p, button('保存项目'))).project
  assert.deepEqual(
    project.files.map((f) => f.name),
    samples.map((f) => f.name),
  )
  assert.deepEqual(
    project.files.map((f) => f.raw),
    samples.map((f) => f.buffer.toString('utf8')),
  )
  await p.reload()
  await wait()
  await input(0).setInputFiles(samples)
  await p.getByRole('alert').waitFor()
  assert.equal(await p.locator('.cp-results').count(), 0)
  const long = {
    ...old,
    buffer: Buffer.from(
      writeSrt(
        Array.from({ length: 55 }, (_, i) => ({
          from: i * 2000,
          to: i * 2000 + 1400,
          text: i === 0 ? '<img src=invalid>' : 'Line ' + i,
        })),
      ),
    ),
  }
  await input(0).setInputFiles([long, long])
  await wait()
  assert.deepEqual(await counts(p), [0, 0, 55, 0])
  assert.equal(await p.locator('.cp-row img').count(), 0)
  assert.equal(await p.locator('.cp-row').count(), 25)
  await button('下一页').click()
  await button('下一页').click()
  assert.equal(await p.locator('.cp-row').count(), 5)
  assert.ok(await button('下一页').isDisabled())
  await button('重开示例').click()
  await button('试用旧译复核').click()
  await p.getByRole('button', { name: '带入旧译', exact: true }).first().click()
  await p.locator('#edit').fill('灯光每十二秒闪一次。')
  await p.locator('#edit').press('Control+Enter')
  assert.equal(await p.locator('.cue-head h2').innerText(), '#005')
  assert.match(await p.locator('.toast').innerText(), /第 4 条原文没变/)
  assert.deepEqual(problems, [])
  await context.close()

  for (const lang of ['', 'en/']) {
    const dir = 'test-results/site/' + lang + 'compare/'
    const address = base + lang + 'compare/'
    const q = await browser.newPage()
    q.setDefaultTimeout(6000)
    q.on('pageerror', (e) => problems.push(e.message))
    await q.route('**/*', async (r) => {
      if (r.request().url() === address + '?private=123') {
        await r.fulfill({ path: dir + 'index.html', contentType: 'text/html; charset=utf-8' })
      } else {
        problems.push(r.request().url())
        await r.abort()
      }
    })
    await q.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (value) => {
            if (location.pathname.endsWith('/en/compare/')) throw Error('blocked')
            window.copied = value
          },
        },
      })
    })
    await q.goto(address + '?private=123#secret')
    await q.locator('.cp-results').waitFor()
    assert.equal(await q.locator('[rel="canonical"]').getAttribute('href'), address)
    assert.equal(
      await q.locator('.locale-link').getAttribute('href'),
      base + (lang ? '' : 'en/') + 'compare/',
    )
    assert.deepEqual(await counts(q), [7, 11, 0, 1])
    if (lang) assert.doesNotMatch(await q.locator('body').innerText(), /[\p{Script=Han}]{3}/u)
    await sizes(q)
    await q.locator('.cp-file input').first().setInputFiles([old, next])
    await q.getByTitle(old.name).waitFor()
    await q.locator('.cp-copy').click()
    if (lang) {
      assert.equal(await q.locator('.cp-manual').inputValue(), address)
      await q.getByLabel('Close', { exact: true }).click()
    } else assert.equal(await q.evaluate(() => window.copied), address)
    await q.locator('.cp-heading button').click()
    await q.locator('.cp-tools .primary').click()
    await q.locator('#edit').waitFor()
    assert.equal(await q.locator('.locale-link').getAttribute('href'), base + (lang ? '' : 'en/'))
    await sizes(q)
    await q.close()
  }
  assert.deepEqual(problems, [])
  console.log(
    'PASS two-file diff, report, import handoff, offline isolation, pagination, mobile layout and public-only demo links',
  )
} finally {
  await browser.close()
}
