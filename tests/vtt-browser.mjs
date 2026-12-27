import { readFile } from 'node:fs/promises'
import { strict as assert } from 'node:assert'
import { browserCase } from './app-driver.mjs'
import { readVtt } from '../src/vtt.ts'
import { restore } from '../src/session.ts'
import { deliver } from '../src/project.ts'

const sample = (name) => readFile('examples/' + name, 'utf8')
const files = ['pier.v1.en.vtt', 'pier.v1.zh.vtt', 'pier.v2.en.vtt']
const inputs = await Promise.all(files.map(sample))
const expected = await sample('pier.expected.zh.vtt')
const lines = readVtt(expected).cues
async function readNative(p, raw) {
  // Run the browser's actual TextTrack loader on an isolated offline page.
  // No byte sequence in the caption is inserted into the application DOM.
  const tab = await p.context().newPage()
  const requests = []
  tab.on('request', (r) => {
    if (/^https?:/.test(r.url())) requests.push(r.url())
  })
  try {
    const result = await tab.evaluate(
      async (source) =>
        new Promise((resolve, reject) => {
          const video = document.createElement('video')
          const track = document.createElement('track')
          const url = URL.createObjectURL(new Blob([source], { type: 'text/vtt' }))
          const timer = setTimeout(() => reject(new Error('native WebVTT parser timeout')), 5000)
          track.onload = () => {
            clearTimeout(timer)
            const cues = Array.from(track.track.cues || [], (c) => ({
              id: c.id,
              from: Math.round(c.startTime * 1000),
              to: Math.round(c.endTime * 1000),
              text: c.text,
              position: c.position,
              line: c.line,
              align: c.align,
              size: c.size,
              voices: Array.from(c.getCueAsHTML().querySelectorAll('[title]'), (el) => el.title),
            }))
            URL.revokeObjectURL(url)
            resolve(cues)
          }
          track.onerror = () => {
            clearTimeout(timer)
            reject(new Error('native WebVTT failure'))
          }
          track.kind = 'subtitles'
          track.srclang = 'zh'
          document.body.appendChild(video)
          video.appendChild(track)
          track.track.mode = 'hidden'
          track.src = url
        }),
      raw,
    )
    assert.deepEqual(requests, [])
    return result
  } finally {
    await tab.close()
  }
}
await browserCase(
  async ({
    p,
    dlg,
    click,
    close,
    load,
    editor,
    shot,
    current,
    resume,
    channel,
    download,
    getDownload,
    btn,
  }) => {
    await load(inputs, files)
    assert.equal(await current(), '#002')
    assert.match(await p.locator('.vtt-strip').innerText(), /tide-clock/)
    await p.locator('.vtt-strip summary').click()
    await editor.focus()
    await editor.dispatchEvent('keydown', { key: 'Enter', altKey: true, isComposing: true })
    assert.equal(await editor.inputValue(), '')
    await editor.press('Alt+Enter')
    assert.equal(await editor.inputValue(), readVtt(inputs[1]).cues[1].text)
    assert.equal(await current(), '#002')
    await click('撤销')
    assert.equal(await editor.inputValue(), '')
    await click('重做')
    assert.equal(await editor.inputValue(), readVtt(inputs[1]).cues[1].text)
    await editor.fill(lines[1].text)
    await editor.press('Alt+Enter')
    assert.equal(await editor.inputValue(), lines[1].text)
    await editor.dispatchEvent('keydown', { key: 'Enter', altKey: true, ctrlKey: true })
    assert.equal(await current(), '#002')
    await editor.press('Control+Enter')
    assert.equal(await current(), '#003')
    await click('插入标记框架')
    assert.match(await editor.inputValue(), /⟦译文 1⟧/)
    assert.ok(await p.locator('.confirm').isDisabled())
    await editor.fill('<v Mira>亮了？</v>\n<v Leo>好了。</v>')
    assert.ok(await p.locator('.confirm').isDisabled())
    await editor.fill(lines[2].text)
    await shot('vtt-speakers')
    await editor.press('Control+Enter')
    assert.equal(await current(), '#004')
    await editor.fill('两盏灯都打开。')
    assert.ok(await p.locator('.confirm').isDisabled())
    await editor.fill(lines[3].text)
    await editor.press('Control+Enter')
    assert.equal(await current(), '#005')
    assert.match(await p.locator('.tip').innerText(), /说话人/)
    assert.match(await p.locator('.vtt-strip').innerText(), /旧角色 Mira/)
    await p.locator('.vtt-strip summary').click()
    await shot('vtt-position')
    const stash = await download('保存项目')
    await p.reload()
    await resume(stash)
    assert.equal(await current(), '#005')
    await editor.press('Control+Enter')
    assert.equal(await current(), '#006')
    await editor.fill('可以<00:17.300>出发了。')
    assert.ok(await p.locator('.confirm').isDisabled())
    await click('导出')
    assert.ok(await btn('下载译文 WebVTT').isDisabled())
    await close()
    await editor.fill(lines[5].text)
    await editor.press('Control+Enter')
    await click('导出译文')
    assert.match(await dlg.innerText(), /3 段注释/)
    const exported = await getDownload('下载译文 WebVTT')
    assert.equal(exported.name, 'pier.v2.en.translated.vtt')
    const text = exported.bytes.toString('utf8')
    assert.equal(text, expected)
    const audit = JSON.parse(await download('下载复核记录'))
    assert.equal(audit.rows[4].webvtt.settings, 'region:pier')
    assert.equal(audit.webvtt.styles, 1)
    await close()
    assert.equal(deliver(restore(await download('保存项目')).project), expected)
    const native = await readNative(p, text)
    assert.deepEqual(
      native.map((c) => [c.from, c.to]),
      lines.map((c) => [c.from, c.to]),
    )
    assert.deepEqual(
      native.map((c) => c.id),
      ['launch', 'tide-clock', 'radio', 'lamp', 'shore', 'return', 'dock'],
    )
    assert.deepEqual(native[0].voices, ['Mira'])
    assert.deepEqual(native[2].voices, ['Leo', 'Mira'])
    assert.deepEqual(native[4].voices, ['Leo'])
    assert.equal(native[0].position, 30)
    assert.equal(native[0].line, 90)
    assert.equal(native[0].align, 'start')
    assert.equal(native[1].size, 72)
    assert.match(native[5].text, /<00:17.250>/)
    const legacy = (lang, body) =>
      `WEBVTT\nKind: captions\nLanguage: ${lang}\n\n00:00.125 --> 00:03.286 align:middle\n<v Host> ${body}\n`
    await load([legacy('en', 'Hello.'), legacy('zh', '你好。'), legacy('en', 'Hello.')], files)
    await click('导出')
    assert.match(await dlg.innerText(), /align:middle/)
    const language = dlg.getByLabel('译文语言代码', { exact: true })
    await language.fill('中文')
    assert.ok(await btn('下载译文 WebVTT').isDisabled())
    await language.fill('zh-Hans')
    await shot('vtt-language')
    const legacyFile = await download('下载译文 WebVTT')
    assert.equal(legacyFile, legacy('zh-Hans', '你好。'))
    const legacyCues = await readNative(p, legacyFile)
    assert.equal(legacyCues.length, 1)
    assert.equal(legacyCues[0].align, 'center')
    assert.deepEqual(legacyCues[0].voices, ['Host'])
    assert.equal(legacyCues[0].text, '<v Host> 你好。')
    await close()
    console.log(
      'PASS',
      channel,
      'legacy centering, role spacing and explicit translated Language header via native TextTrack',
    )
    console.log(
      'PASS',
      channel,
      'WebVTT browser import, settings, approval guards, resume, template, download, audit. Native TextTrack verified 7 IDs, every millisecond time, voices, line 90%, position 30%, align start, width 72%, timestamp.',
    )
  },
)
