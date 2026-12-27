import { chromium } from 'playwright-core'
import { unzipSync, strFromU8 } from 'fflate'
import { writeSrt, readSrt } from '../src/srt.ts'
import { practice } from '../src/study/practice.ts'
import { assign } from '../src/study/protocol.ts'
import { strict as assert } from 'node:assert'
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const shots = fileURLToPath(new URL('../test-results/captures/', import.meta.url))
await mkdir(shots, { recursive: true })
const channel = process.env.CUEPATCH_BROWSER || 'chrome'
const browser = await chromium.launch({ channel })
const fixture = await practice()
const file = (name, body) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(body) })
const asFile = (name, v) => file(name, JSON.stringify(v))
try {
  const context = await browser.newContext({
    viewport: { width: 1366, height: 830 },
    locale: 'zh-CN',
    acceptDownloads: true,
  })
  await context.setOffline(true)
  const p = await context.newPage()
  p.setDefaultTimeout(5500)
  const issues = []
  p.on('console', (m) => {
    if (m.type() === 'error') issues.push(m.text())
  })
  p.on('pageerror', (e) => {
    console.log(e.message)
    issues.push(e.message)
  })
  p.on('request', (r) => {
    if (/^https?:/.test(r.url())) issues.push(r.url())
  })
  const btn = (name) => p.getByRole('button', { name, exact: true })
  const click = (name) => btn(name).click()
  const upload = (name, f) => p.getByLabel(name, { exact: true }).setInputFiles(f)
  async function get(name) {
    const [dl] = await Promise.all([p.waitForEvent('download'), click(name)])
    const data = []
    for await (const chunk of await dl.createReadStream()) data.push(chunk)
    return Buffer.concat(data)
  }
  const shot = async (name) => {
    if (channel === 'chrome') await p.screenshot({ path: shots + name + '.png', animations: 'disabled' })
  }
  await p.goto(new URL('../dist/CuePatch-Study.html', import.meta.url).href)
  await p.locator('.clock').waitFor()
  await shot('study-start')
  for (const width of [390, 320, 1024, 1366]) {
    await p.setViewportSize({ width, height: 830 })
    assert.ok(
      await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      'overflow ' + width,
    )
  }
  const zip = unzipSync(await get('下载素材'))
  assert.equal(Object.keys(zip).length, 6)
  assert.equal(strFromU8(zip['01/B/3-new.srt']), fixture.pairs[0].B[2])
  assert.ok(await btn('开始第 1 轮').isDisabled())
  await p.locator('.timing input[type=checkbox]').check()
  for (const round of [1, 2]) {
    await click('开始第 ' + round + ' 轮')
    const task = assign(fixture.plan, 1, 1, round)
    assert.ok(await btn('独立盲审').isDisabled())
    const b = fixture.pairs[0][task.clip]
    if (round === 1) {
      await click('暂停计时')
      assert.ok(await p.getByLabel('交付译文 SRT', { exact: true }).isDisabled())
      await click('恢复计时')
      await upload('交付译文 SRT', file('bad.srt', b[1]))
      await p
        .getByRole('alert')
        .getByText(/时间码/)
        .waitFor()
    }
    const old = readSrt(b[1])
    const result = writeSrt(readSrt(b[2]).map((c, i) => ({ ...c, text: old[i].text })))
    await upload('交付译文 SRT', file('final.srt', result))
    await p.getByText('本轮已交付').waitFor()
    await p.getByLabel('查找旧译次数').fill('3')
    await click(round === 1 ? '准备第二轮' : '完成记录')
  }
  const records = unzipSync(await get('下载本次记录'))
  assert.equal(Object.keys(records).length, 5)
  const entries = Object.entries(records)
  const timing = entries
    .filter(([path]) => path.startsWith('timing'))
    .map(([, v]) => JSON.parse(strFromU8(v)))
  assert.equal(timing[0].attempts, 2)
  assert.equal(timing[0].pauses, 1)
  assert.equal(timing[1].attempts, 1)
  assert.ok(!JSON.stringify(timing).includes('line'))
  assert.ok(timing.every((r) => r.lookups === 3 && r.activeMs > 0))
  const blind = entries
    .filter(([path]) => path.startsWith('blind'))
    .map(([, v]) => JSON.parse(strFromU8(v)))
  assert.equal(blind.length, 2)
  assert.deepEqual(Object.keys(blind[0]).sort(), ['key', 'source', 'target', 'type'])
  const review = []
  await click('独立盲审')
  for (const b of blind) {
    await upload('选择盲审包', asFile('test.blind.json', b))
    await p.getByText('审校单 ' + b.key.slice(0, 8)).waitFor()
    await p.getByLabel('判定3', { exact: true }).selectOption({ label: '误译' })
    await p.locator('.proof article').nth(2).getByRole('checkbox').check()
    await click('本页核对完毕')
    await p.getByLabel(/我独立复核/).check()
    const grade = JSON.parse((await get('下载盲审结果')).toString('utf8'))
    assert.equal(grade.issues[0].critical, true)
    assert.equal(grade.issues.length, 1)
    assert.equal(grade.key, b.key)
    review.push(grade)
  }
  await click('汇总结果')
  const selection = [
    file('plan.json', records['plan.json']),
    ...timing.map((v, i) => asFile(i + '.time.json', v)),
    ...review.map((v, i) => asFile(i + '.qa.json', v)),
  ]
  await upload('选取方案与记录', selection)
  await p.getByText('证据不足', { exact: true }).waitFor()
  const summary = JSON.parse((await get('下载汇总')).toString('utf8'))
  assert.equal(summary.reviewed, 2)
  assert.equal(summary.practice, true)
  assert.equal(summary.pairs, 1)
  assert.equal(summary.verdict, '证据不足')
  assert.ok(!JSON.stringify(summary).includes('翻译原文'))
  await click('登记素材')
  await shot('study-prepare')
  // One different final line is insufficient to make these two independent.
  for (const side of ['A', 'B']) {
    for (const [i, role] of ['旧版原文', '旧版译文', '新版原文'].entries()) {
      const name = 'overlap-' + side + i + '.srt'
      const body = fixture.pairs[0].A[i]
      await upload(side + role, file(name, side === 'B' && i !== 1 ? body.trimEnd() + '!' : body))
      await p.getByText(name, { exact: true }).waitFor()
    }
  }
  await click('核对并加入项目')
  await p
    .getByRole('alert')
    .filter({ hasText: /连续重复/ })
    .waitFor()
  await p.getByText('已登记 0 个项目').waitFor()
  for (const side of ['A', 'B']) {
    for (const [i, role] of ['旧版原文', '旧版译文', '新版原文'].entries()) {
      await upload(side + role, file(side + i + '.srt', fixture.pairs[0][side][i]))
      await p.getByText(side + i + '.srt', { exact: true }).waitFor()
    }
  }
  await click('核对并加入项目')
  await p.getByText('已登记 1 个项目').waitFor()
  await p.getByLabel(/素材已获授权/).check()
  const assets = unzipSync(await get('生成统一任务包'))
  const plan = JSON.parse(strFromU8(assets['plan.json']))
  assert.equal(plan.practice, false)
  assert.equal(plan.projects.length, 1)
  assert.equal(Object.keys(assets).length, 8)
  await click('工作计时')
  await click('进入下一项目')
  await upload('打开正式任务包', file('tasks.cuepack.json', assets['tasks.cuepack.json']))
  await p.getByText('正式实验 · ' + plan.id.slice(0, 8)).waitFor()
  assert.deepEqual(issues, [])
  console.log(
    'PASS',
    channel,
    browser.version(),
    'two practice arms; pause, rejection, ZIP, two independent review forms, blinded codes, insufficient-data gate, material pack, no network requests or UI errors.',
  )
  console.log('Browser automation only. No human timing or assessment results retained.')
} finally {
  await browser.close()
}
