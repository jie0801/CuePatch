import { readFile } from 'node:fs/promises'
import { strict as assert } from 'node:assert'
import { browserCase } from './app-driver.mjs'
import { restore, save } from '../src/session.ts'
import { fingerprint } from '../src/merge.ts'
import { readSrt, writeSrt } from '../src/srt.ts'
import { approve, openProject } from '../src/project.ts'
import { exceptionDecision } from '../src/quality.ts'

const sample = (name) => readFile('examples/review.' + name + '.cuepatch.json', 'utf8')
const [local, other, base] = await Promise.all(['local', 'peer', 'base'].map(sample))
const original = restore(local).project
await browserCase(
  async ({
    p,
    btn,
    dlg,
    editor,
    click,
    close,
    current,
    shot,
    resume,
    upload,
    download,
    wait,
    channel,
  }) => {
    async function enter(peer = other, shared = base) {
      await click('导入文件')
      await click('合并审校稿')
      await upload('对方项目', peer, 'reviewer.cuepatch.json')
      if (shared) await upload('共同底稿', shared, 'base.cuepatch.json')
      await click('比较审校稿')
    }
    const compare = () => dlg.locator('.merge-preview').waitFor()
    const proposal = (n) => dlg.getByRole('region', { name: '第 ' + n + ' 条差异' }).waitFor()
    const pick = (n) => click('审校差异 ' + n)
    const state = async () => restore(await download('保存项目')).project
    const fit = async (w) => {
      await p.setViewportSize({ width: w, height: w === 320 ? 680 : 840 })
      const r = await dlg.evaluate((e) => [
        e.scrollWidth,
        e.clientWidth,
        document.documentElement.scrollWidth,
      ])
      assert.ok(r[0] <= r[1] + 1 && r[2] <= w, 'overflow ' + r.join('/'))
    }
    // Deliberately complete a file read after the user has closed the dialog.
    await click('导入文件')
    await p.evaluate(() => {
      const read = File.prototype.arrayBuffer
      File.prototype.arrayBuffer = async function () {
        if (this.name === 'slow.cuepatch.json') {
          await new Promise((resolve) => {
            window.finishLoad = resolve
          })
          File.prototype.arrayBuffer = read
        }
        return read.call(this)
      }
    })
    await upload('恢复项目', local, 'slow.cuepatch.json')
    await p.waitForFunction(() => !!window.finishLoad)
    assert.ok(await btn('重开示例').isDisabled())
    await close()
    await editor.fill('关窗之后的新草稿。')
    await p.evaluate(() => window.finishLoad())
    await p.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    )
    assert.equal(await editor.inputValue(), '关窗之后的新草稿。')
    await resume(local)
    assert.equal(await current(), '#007')
    await enter('broken')
    await dlg.getByRole('alert').waitFor()
    assert.match(await dlg.innerText(), /无法读取项目/)
    await close()
    const bad = JSON.parse(other)
    bad.files[1].raw += '\n'
    await enter(JSON.stringify(bad))
    await dlg.getByRole('alert').waitFor()
    assert.match(await dlg.innerText(), /旧版译文与当前项目不同/)
    await close()
    assert.deepEqual((await state()).decisions, original.decisions)
    await enter()
    await compare()
    await proposal(7)
    await shot('merge-compare')
    assert.match(await dlg.innerText(), /5 处需取舍/)
    assert.match(await dlg.innerText(), /仅当前改动 1/)
    await click('选中 2 条独改')
    assert.ok(await btn('应用 2 条修改').isDisabled())
    await proposal(7)
    await click('手动改写')
    const edit = dlg.getByLabel('合并后的译文')
    await edit.fill('不能保留\n\n空行')
    assert.ok(await btn('记下改写').isDisabled())
    await edit.fill('我一拧钥匙，黄铜齿轮随之转动。')
    await click('记下改写')
    await proposal(10)
    await click('保留当前')
    await proposal(14)
    await click('重审当前稿')
    assert.ok(await btn('应用 4 条修改').isEnabled())
    await pick(7)
    await shot('merge-resolved')
    await click('撤回选择')
    assert.ok(await btn('应用 3 条修改').isDisabled())
    await click('手动改写')
    await edit.fill('我一拧钥匙，黄铜齿轮随之转动。')
    await click('记下改写')
    await click('应用 4 条修改')
    await wait()
    assert.equal(await current(), '#003')
    assert.equal(await editor.inputValue(), '灯每十二秒闪一下。')
    assert.match(
      await p.locator('.merge-credit').innerText(),
      new RegExp((await fingerprint(other)).slice(0, 8)),
    )
    await click('导出')
    assert.ok(await btn('下载译文 SRT').isDisabled())
    await close()
    await click('撤销')
    assert.deepEqual((await state()).decisions, original.decisions)
    await click('重做')
    const combined = await download('保存项目')
    const merged = restore(combined).project
    assert.deepEqual(
      merged.decisions.flatMap((d, i) => (d.status === 'pending' ? [i + 1] : [])),
      [3, 7, 8, 14],
    )
    assert.equal(merged.decisions[9].text, original.decisions[9].text)
    assert.equal(merged.decisions[4].text, original.decisions[4].text)
    assert.equal(merged.decisions[6].origin.choice, 'manual')
    await p.reload()
    await resume(combined)
    assert.equal(await current(), '#003')
    await editor.fill('灯光每十二秒闪一下。')
    await editor.press('Control+Enter')
    for (const i of [7, 8, 14]) {
      assert.equal(await current(), '#' + String(i).padStart(3, '0'))
      await editor.press('Control+Enter')
    }
    await click('导出译文')
    const log = JSON.parse(await download('下载复核记录'))
    assert.deepEqual(log.mergedRows, [3, 7, 8, 14])
    assert.equal(log.rows[2].decision.origin.revised, true)
    assert.equal(log.rows[6].decision.origin.base, await fingerprint(base))
    const out = readSrt(await download('下载译文 SRT'))
    assert.equal(out[6].text, '我一拧钥匙，黄铜齿轮随之转动。')
    assert.equal(out[2].text, '灯光每十二秒闪一下。')
    assert.equal(out[4].text, original.decisions[4].text)
    assert.deepEqual(
      out.map((c) => [c.from, c.to]),
      original.next.map((c) => [c.from, c.to]),
    )
    await close()
    await resume(local)
    await enter(other, null)
    await compare()
    await fit(390)
    await shot('merge-mobile')
    await fit(320)
    assert.match(await dlg.innerText(), /没有共同底稿/)
    assert.equal(await dlg.locator('.merge-bulk').count(), 0)
    await click('采用对方')
    await fit(320)
    await dlg.getByLabel('筛选审校差异').selectOption('unresolved')
    assert.match(await dlg.innerText(), /还需选择 4 条/)
    await p.keyboard.press('Escape')
    await wait()
    assert.deepEqual((await state()).decisions, original.decisions)
    await p.setViewportSize({ width: 1190, height: 840 })
    // A note on a neighboring cue must be invalidated and restored atomically.
    const file = (texts) => ({
      name: 'near.srt',
      raw: writeSrt(texts.map((text, i) => ({ text, from: i * 2000, to: i * 2000 + 1800 }))),
    })
    const en = file(['Catch the 12:30 ferry', 'from the dock.', 'Goodbye!'])
    const q = openProject([en, file(['请来码头', '乘坐12:30的船。', '再见！']), en])
    q.decisions[0] = exceptionDecision(q.decisions[0], 'numbers', '时间在下条')
    const originalQA = save(q, 0)
    q.decisions[1] = approve('乘坐12:45的船。')
    delete q.decisions[0].exceptions
    await resume(originalQA)
    await enter(save(q, 0), originalQA)
    await compare()
    await click('选中 1 条独改')
    await click('应用 1 条修改')
    await wait()
    assert.equal((await state()).decisions[0].exceptions, undefined)
    await click('撤销')
    assert.equal((await state()).decisions[0].exceptions.numbers, '时间在下条')
    await click('重做')
    assert.equal((await state()).decisions[0].exceptions, undefined)
    console.log(
      'PASS',
      channel,
      'merge: bad file and different subtitle rejected, 5 choices, bulk + conflict + drafts + reopen, atomic undo/redo including neighboring QA, session, audit, all 18 final times, cancel, no-base and 320px.',
    )
  },
)
