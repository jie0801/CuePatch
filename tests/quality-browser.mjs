import assert from 'node:assert/strict'
import { browserCase } from './app-driver.mjs'
import { track } from './harbor.mjs'
import { restore } from '../src/session.ts'
import { readSrt } from '../src/srt.ts'

const source = [
  'Catch the 12:30 ferry',
  'from the north quay.',
  'It costs 8 coins.',
  'Meet us at the harbor.',
  'Keep the lantern on.',
  'No more signals.',
]
const zh = [
  '请从北码头',
  '搭乘12:30的渡轮。',
  '票价八枚。',
  '在码头会合。',
  '请把灯笼亮着。',
  '不再发信号了。',
]
const original = [track(source), track(zh), track(source)]
const name = '数字按委托方要求用汉字表示'
await browserCase(
  async ({ p, dlg, btn, click, close, load, editor, download, current, shot, channel, resume }) => {
    await load(original)
    await click('交付质检')
    const filter = dlg.getByLabel('筛选质检规则')
    const records = dlg.locator('.qa-list > li:not(.qa-empty)')
    const settings = () => click('规则设置')
    const items = async (n) => assert.equal(await records.count(), n)
    const row = (id) => records.filter({ hasText: id }).first()
    await filter.waitFor()
    await items(3)
    await records.first().locator('summary').click()
    assert.match(await records.first().innerText(), /12:30的渡轮/)
    await shot('qa')
    await settings()
    await dlg.getByLabel('项目术语表').fill('invalid')
    await click('应用规则')
    assert.match(await dlg.getByRole('alert').innerText(), /第 1 行/)
    await dlg.getByLabel('项目术语表').fill('harbor = 港口 | 海港')
    await dlg.getByLabel('单行字数').fill('22')
    assert.equal(await dlg.getByRole('alert').count(), 0)
    await shot('qa-settings')
    await click('应用规则')
    await items(4)
    await filter.selectOption('glossary')
    await items(1)
    assert.match(await records.first().innerText(), /harbor → 港口/)
    await filter.selectOption('numbers')
    await items(3)
    async function note(n, value) {
      await row(n).getByRole('button', { name: '注明保留原因' }).click()
      assert.ok(await btn('保留').isDisabled())
      await dlg.getByLabel('保留原因').fill(value)
      await click('保留')
    }
    await note('#003', name)
    await items(2)
    await note('#001', '时间在下一条')
    await items(1)
    await dlg.getByRole('button', { name: /已说明/ }).click()
    await items(2)
    assert.match(await dlg.innerText(), /委托方/)
    const report = JSON.parse(await download('下载质检记录'))
    assert.deepEqual(report.counts, { total: 4, open: 2, accepted: 2, affectedRows: 2 })
    assert.equal(report.items[0].neighborNumber, 2)
    assert.equal(report.items[2].note, name)
    await close()
    await click('导出')
    assert.ok(await btn('下载译文 SRT').isEnabled())
    assert.deepEqual(readSrt(await download('下载译文 SRT')), readSrt(track(zh)))
    const log = JSON.parse(await download('下载复核记录'))
    assert.deepEqual(log.quality, {
      settings: report.settings,
      counts: report.counts,
      items: report.items,
    })
    await dlg.locator('.qa-summary').click()
    await filter.waitFor()
    await items(2)
    await close()
    const saved = await download('保存项目')
    const project = restore(saved).project
    assert.equal(project.decisions[2].exceptions.numbers, name)
    assert.equal(project.quality.maxWidth, 22)
    assert.ok(project.decisions.every((d) => d.status === 'auto'))
    await p.reload()
    await resume(saved)
    await click('交付质检')
    await filter.selectOption('numbers')
    await click('前往 #002')
    assert.equal(await current(), '#002')
    await editor.fill('搭乘12:35的渡轮。')
    const dirty = restore(await download('保存项目')).project
    assert.equal(dirty.decisions[0].exceptions, undefined)
    assert.equal(dirty.decisions[2].exceptions, undefined)
    assert.equal(dirty.decisions[1].status, 'pending')
    await click('撤销')
    assert.equal(restore(await download('保存项目')).project.decisions[2].exceptions.numbers, name)
    await click('交付质检')
    await settings()
    await dlg.getByLabel('核对数字和百分号').uncheck()
    await click('应用规则')
    await items(1)
    await close()
    await click('撤销')
    const restored = restore(await download('保存项目')).project
    assert.equal(restored.quality.numbers, true)
    assert.equal(restored.decisions[0].exceptions.numbers, '时间在下一条')
    await click('交付质检')
    await dlg.getByRole('button', { name: /已说明/ }).click()
    await row('#003').getByRole('button', { name: '恢复提醒' }).click()
    await items(1)
    await p.setViewportSize({ width: 320, height: 640 })
    assert.ok(await dlg.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    await shot('qa-mobile')
    await settings()
    assert.ok(await dlg.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    await click('取消')
    await close()
    assert.equal(await p.evaluate(() => document.body.scrollWidth), 320)
    console.log(
      'PASS',
      channel,
      'QA drill-down, adjacent numbers, glossary, settings, exceptions, undo, save, reload, audit and non-blocking SRT, 320px mobile.',
    )
  },
)
