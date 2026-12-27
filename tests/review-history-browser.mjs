// Browser replay of an actual two-parent merge. The repository's final
// subtitles choose the resolution only after the differences are displayed.
import assert from 'node:assert/strict'
import { reviewData } from '../scripts/review-history.ts'
import { browserCase } from './app-driver.mjs'
import { restore } from '../src/session.ts'
import { readSrt } from '../src/srt.ts'

const { local, peer, base, merged } = await reviewData()
await browserCase(async ({ p, dlg, btn, click, resume, upload, current, wait, download, channel }) => {
  const runs = []
  let previous
  for (const shared of [false, true]) {
    await resume(local.raw)
    await click('导入文件')
    await click('合并审校稿')
    await upload('对方项目', peer.raw, 'other.cuepatch.json')
    if (shared) await upload('共同底稿', base.raw, 'shared.cuepatch.json')
    await click('比较审校稿')
    await dlg.locator('.merge-preview').waitFor()
    await p.evaluate(() => {
      if (!window.measured) {
        document.addEventListener(
          'click',
          (e) => {
            if (!e.isTrusted) return
            if (e.target.closest('.merge-side button')) window.measured.individual++
            if (e.target.closest('.merge-bulk button')) window.measured.bulk++
          },
          true,
        )
        document.addEventListener(
          'keydown',
          (e) => {
            if (e.isTrusted && e.key === 'Enter' && e.ctrlKey) window.measured.signoffs++
          },
          true,
        )
      }
      window.measured = { individual: 0, bulk: 0, signoffs: 0 }
    })
    if (shared) await click('选中 13 条独改')
    else assert.equal(await dlg.locator('.merge-bulk').count(), 0)
    const handled = new Set()
    const expected = shared ? 14 : 39
    for (let j = 0; j < expected; j++) {
      assert.equal(await dlg.locator('.merge-foot .primary').isDisabled(), true)
      const label = await dlg.locator('.merge-detail').getAttribute('aria-label')
      const row = Number(label.match(/\d+/)[0]) - 1
      assert.ok(!handled.has(row))
      handled.add(row)
      const wanted = merged.project.decisions[row].text
      const ours = local.project.decisions[row].text
      assert.ok(wanted === ours || peer.project.decisions[row].text === wanted)
      await click(wanted === ours ? '保留当前' : '采用对方')
    }
    await click('应用 14 条修改')
    await wait()
    const snapshot = restore(await download('保存项目')).project
    const pending = snapshot.decisions.flatMap((d, i) => (d.status === 'pending' ? [i] : []))
    assert.equal(pending.length, 14)
    await click('导出')
    assert.ok(await btn('下载译文 SRT').isDisabled())
    await click('继续复核')
    for (const row of pending) {
      assert.equal(await current(), '#' + String(row + 1).padStart(3, '0'))
      await p.keyboard.press('Control+Enter')
    }
    await click('导出译文')
    const result = await download('下载译文 SRT')
    const output = readSrt(result)
    assert.equal(output.length, 65)
    for (const [i, c] of output.entries()) {
      const t = merged.project.next[i]
      assert.ok(
        c.from === t.from && c.to === t.to && c.text === merged.project.decisions[i].text,
        'row ' + (i + 1),
      )
    }
    if (previous !== undefined) assert.ok(result === previous)
    previous = result
    const measures = await p.evaluate(() => window.measured)
    assert.deepEqual(measures, { individual: expected, bulk: shared ? 1 : 0, signoffs: 14 })
    runs.push({ shared, ...measures, matched: output.length })
    await dlg.getByLabel('关闭', { exact: true }).click()
  }
  console.log(
    JSON.stringify(
      {
        channel,
        scope:
          'Actual divergent subtitle versions, replayed as approved snapshots. Counts omit file selection, preview, apply and downloads. Manual choices supplied by recorded resolution. No human time.',
        runs,
        byteIdenticalDownloads: true,
      },
      null,
      2,
    ),
  )
})
