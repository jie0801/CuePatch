import { chromium } from 'playwright-core'
import { mkdir, readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

const channel = process.env.CUEPATCH_BROWSER || 'chrome'
const { version } = JSON.parse(await readFile('package.json', 'utf8'))
export const evidence = 'docs/evidence/v' + version.split('.').slice(0, 2).join('')
export async function browserCase(task, file = new URL('../dist/CuePatch.html', import.meta.url).href) {
  await mkdir(evidence, { recursive: true })
  const browser = await chromium.launch({ channel })
  try {
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1366, height: 900 },
      acceptDownloads: true,
    })
    await context.setOffline(true)
    const p = await context.newPage()
    const errors = []
    p.setDefaultTimeout(4800)
    p.on('pageerror', (e) => {
      errors.push(e.message)
      console.error(e.message)
    })
    p.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text())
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
    const editor = p.locator('#edit')
    async function shot(name) {
      if (channel !== 'chrome') return
      if (!(await dlg.isVisible()) && (await btn('关闭提示').count())) await btn('关闭提示').click()
      await p.screenshot({ path: `${evidence}/${name}.png`, animations: 'disabled' })
    }
    const upload = (label, raw, name = label + '.srt') =>
      dlg
        .getByLabel(label, { exact: true })
        .setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(raw) })
    async function choose(files, names = []) {
      await click('导入文件')
      for (let i = 0; i < 3; i++) {
        const label = ['旧版原文', '旧版译文', '新版原文'][i]
        await upload(label, files[i], names[i])
        await dlg
          .getByTitle(names[i] || label + '.srt', { exact: true })
          .first()
          .waitFor()
      }
    }
    const wait = () => dlg.waitFor({ state: 'hidden' })
    async function load(files, names) {
      await choose(files, names)
      await click('开始比对')
      await wait()
    }
    async function resume(data) {
      await click('导入文件')
      await upload('恢复项目', data, 'review.cuepatch.json')
      await wait()
    }
    async function getDownload(label) {
      const [dl] = await Promise.all([p.waitForEvent('download'), click(label)])
      const parts = []
      for await (const part of await dl.createReadStream()) parts.push(part)
      return { name: dl.suggestedFilename(), bytes: Buffer.concat(parts) }
    }
    const download = async (label) => (await getDownload(label)).bytes.toString('utf8')
    const text = async (value) => {
      await editor.fill(value)
      await editor.press('Control+Enter')
    }
    await p.goto(file)
    await editor.waitFor()
    await task({
      p,
      dlg,
      btn,
      click,
      close,
      load,
      upload,
      choose,
      resume,
      download,
      getDownload,
      current,
      editor,
      text,
      wait,
      shot,
      channel,
    })
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
}
