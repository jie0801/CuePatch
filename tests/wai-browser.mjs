// Optional end-to-end paired replay on the pinned WAI dataset. Run the
// corpus verifier first. Use reference text to choose inputs, never to
// generate suggestions. Playwright wall-clock time is not translator time.
import { browserCase } from './app-driver.mjs'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { readVtt } from '../src/vtt.ts'
import { openProject } from '../src/project.ts'
const manifest = JSON.parse(await readFile('scripts/wai-fixtures.json', 'utf8'))
const base = 'wai-videos/perspectives/'
async function read(episode, lang, ad) {
  const name = `${base}${lang}/perspectives_${episode}${ad ? '_ad' : ''}.${lang}.vtt`
  const buf = await readFile('test-results/wai/' + name)
  const oid = createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex')
  assert.equal(oid, manifest.files.find((f) => f.name === name)?.blob, name)
  return {
    name: name.split('/').at(-1),
    raw: new TextDecoder('utf8', { fatal: true, ignoreBOM: true }).decode(buf),
  }
}
const episodes = manifest.files.flatMap((f) => {
  const m = f.name.match(/^wai-videos\/perspectives\/en\/perspectives_([a-z-]+)\.en\.vtt$/)
  return m && m[1] !== 'compilation' ? [m[1]] : []
})
assert.equal(episodes.length, 10)
await browserCase(async ({ p, editor, load, click, download, current, close, channel }) => {
  const trials = []
  await p.evaluate(() => {
    window.actions = { clicks: 0, keys: 0, approve: 0, focusLoss: 0 }
    window.addEventListener(
      'click',
      (e) => {
        if (e.isTrusted && e.target.closest('[aria-label="带入旧译"]')) window.actions.clicks++
      },
      true,
    )
    window.addEventListener(
      'keydown',
      (e) => {
        if (!e.isTrusted || e.key !== 'Enter') return
        if (e.altKey) window.actions.keys++
        if (e.ctrlKey) window.actions.approve++
      },
      true,
    )
    document.addEventListener(
      'focusout',
      (e) => {
        if (e.target.id === 'edit' && e.relatedTarget?.closest('[aria-label="带入旧译"]'))
          window.actions.focusLoss++
      },
      true,
    )
  })
  let total = 0,
    waiting = 0
  for (const episode of episodes)
    for (const lang of ['fr', 'id']) {
      const [en, tr, next, ref] = await Promise.all([
        read(episode, 'en', false),
        read(episode, lang, false),
        read(episode, 'en', true),
        read(episode, lang, true),
      ])
      const files = [en, tr, next]
      const target = readVtt(ref.raw).cues
      const project = openProject(files)
      const pending = project.decisions.flatMap((d, i) => (d.status === 'pending' ? [i] : []))
      total += target.length
      waiting += pending.length
      const results = {}
      const order = trials.length % 2 ? ['alt', 'button'] : ['button', 'alt']
      let previous = null
      for (const mode of order) {
        await load(
          files.map((f) => f.raw),
          files.map((f) => f.name),
        )
        let copied = 0,
          injected = 0,
          already = 0
        await p.evaluate(() => {
          for (const key of Object.keys(window.actions)) window.actions[key] = 0
        })
        for (const [j, i] of pending.entries()) {
          const wanted = target[i].text.trim()
          assert.equal(await current(), '#' + String(i + 1).padStart(3, '0'))
          if (j) await p.waitForFunction(() => document.activeElement?.id === 'edit')
          const value = await editor.inputValue()
          const old = p.locator('.reference p')
          if (value.trim() === wanted) already++
          else if (!value && (await old.count()) && (await old.textContent()).trim() === wanted) {
            if (mode === 'button') await click('带入旧译')
            else await p.keyboard.press('Alt+Enter')
            await p.waitForFunction(() => document.activeElement?.id === 'edit')
            copied++
          } else {
            await editor.fill(wanted)
            injected++
          }
          assert.equal((await editor.inputValue()).trim(), wanted)
          await p.keyboard.press('Control+Enter')
        }
        const measured = await p.evaluate(() => ({ ...window.actions }))
        assert.equal(measured.clicks, mode === 'button' ? copied : 0)
        assert.equal(measured.keys, mode === 'alt' ? copied : 0)
        assert.equal(measured.approve, pending.length)
        await click('导出')
        const out = await download('下载译文 WebVTT')
        await close()
        const produced = readVtt(out).cues
        assert.equal(produced.length, target.length)
        for (const [idx, c] of produced.entries()) {
          const reference = target[idx]
          assert.ok(
            c.text.trim() === reference.text.trim() &&
              c.from === reference.from &&
              c.to === reference.to,
            episode + ' ' + idx,
          )
        }
        if (previous !== null) assert.ok(out === previous, episode + ' ' + lang + ' export differs')
        previous = out
        results[mode] = { ...measured, copied, injected, already }
      }
      assert.equal(results.button.copied, results.alt.copied)
      trials.push({ episode, lang, order, rows: target.length, pending: pending.length, ...results })
    }
  const sum = (side, field) => trials.reduce((sum, row) => sum + row[side][field], 0)
  const summary = (side) =>
    Object.fromEntries(Object.keys(trials[0][side]).map((key) => [key, sum(side, key)]))
  console.log(
    JSON.stringify(
      {
        channel,
        revision: manifest.revision,
        scope:
          'Reference-guided paired browser replay. Trusted button clicks or Alt+Enter, and editor-to-button focus transfers. Excludes import/export controls. No human effort, comprehension or time estimate.',
        pairs: trials.length,
        identicalDownloads: trials.length,
        rows: total,
        pending: waiting,
        button: summary('button'),
        alt: summary('alt'),
        trials,
      },
      null,
      2,
    ),
  )
})
