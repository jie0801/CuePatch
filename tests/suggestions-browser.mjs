import assert from 'node:assert/strict'
import { browserCase } from './app-driver.mjs'
import { harbor, translation, old, revised, final, track } from './harbor.mjs'
import { readSrt } from '../src/srt.ts'
import { restore } from '../src/session.ts'

await browserCase(
  async ({
    p,
    dlg,
    btn,
    click,
    close,
    load,
    editor,
    text,
    download,
    current,
    shot,
    channel,
    resume,
  }) => {
    await load(harbor, ['harbor.v1.srt', 'harbor.zh.srt', 'harbor.v2.srt'])
    await text(final[0])
    assert.equal(await current(), '#002')
    await p.waitForFunction(() => document.activeElement.id === 'edit')
    const variants = p.getByRole('group', { name: '切换旧句参考' })
    const option = (n) => variants.getByRole('button').nth(n)
    assert.equal(await option(0).getAttribute('aria-pressed'), 'true')
    assert.match(await option(0).innerText(), /#001–#003/)
    const all = translation.slice(0, 3).join('\n')
    assert.equal(await p.locator('.reference p').innerText(), all)
    await shot('references')
    await option(1).click()
    assert.equal(await p.locator('.reference p').innerText(), translation[1])
    assert.equal(await editor.inputValue(), '')
    await option(0).click()
    await click('带入旧译')
    assert.equal(await editor.inputValue(), all)
    await click('撤销')
    assert.equal(await editor.inputValue(), '')
    await click('重做')
    assert.equal(await editor.inputValue(), all)
    await p.setViewportSize({ width: 360, height: 760 })
    assert.equal(await p.evaluate(() => document.body.scrollWidth), 360)
    assert.ok(await editor.evaluate((el) => el.scrollHeight <= el.clientHeight + 1))
    await editor.scrollIntoViewIfNeeded()
    await shot('references-phone')
    await p.setViewportSize({ width: 1366, height: 900 })
    await p.setViewportSize({ width: 1024, height: 680 })
    const saved = await download('保存项目')
    const edit = restore(saved).project.decisions[1]
    assert.deepEqual([edit.picked, edit.pickedThrough, edit.status], [1, 3, 'pending'])
    await p.reload()
    await resume(saved)
    assert.equal(await editor.inputValue(), all)
    await click('上一条')
    await click('下一条')
    await click('下一条')
    await click('带入旧译')
    await p.waitForFunction(() => document.activeElement.id === 'edit')
    assert.ok(await editor.evaluate((el) => el.getBoundingClientRect().bottom < window.innerHeight))
    await click('上一条')
    await p.setViewportSize({ width: 1366, height: 900 })
    await text(final[1])
    await text(final[2])
    assert.equal(await current(), '#005')
    await option(1).click()
    assert.equal(await p.locator('.reference p').innerText(), translation[7])
    await click('带入旧译')
    assert.equal(await editor.inputValue(), translation[7])
    await option(0).click()
    assert.equal(await editor.inputValue(), translation[7])
    await click('带入旧译')
    assert.equal(await editor.inputValue(), translation[4])
    await editor.press('Control+Enter')
    assert.equal(await current(), '#008')
    await click('带入旧译')
    await editor.press('Control+Enter')
    await click('导出译文')
    const output = readSrt(await download('下载译文 SRT'))
    assert.deepEqual(output, readSrt(track(final)))
    const report = JSON.parse(await download('下载复核记录'))
    assert.deepEqual(
      report.rows[1].manualReferences.map((r) => r.number),
      [1, 2, 3],
    )
    assert.equal(report.rows[1].decision.status, 'approved')
    await close()
    const lengthy = translation.map((s, i) => (i < 3 ? '文'.repeat(840) : s))
    await load([track(old), track(lengthy), track(revised)])
    await text(final[0])
    assert.equal(await btn('带入旧译').isDisabled(), true)
    assert.match(await p.locator('.reference-issue').innerText(), /摘取/)
    assert.equal(await dlg.count(), 0)
    assert.equal(restore(await download('保存项目')).project.decisions[1].text, '')
    console.log(
      'PASS',
      channel,
      'source span 1–3, preview, undo, resume, ambiguous dialogue, audit, exact new timeline, long draft safety, no network.',
    )
  },
)
