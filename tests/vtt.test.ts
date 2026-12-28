import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readVtt, readTrack, writeVtt, vttProblem, vttTemplate } from '../src/vtt.ts'
import { writeSrt } from '../src/srt.ts'
import { openProject, deliver, approve } from '../src/project.ts'
import type { Files } from '../src/project.ts'
import { restore, save, report } from '../src/session.ts'
import { textMetrics } from '../src/quality.ts'
import { repeatGroups } from '../src/repeats.ts'

const sample = (version: string) => readFileSync('examples/pier.' + version + '.vtt', 'utf8')
const source = () =>
  ['v1.en', 'v1.zh', 'v2.en'].map((v) => ({ name: 'pier.' + v + '.vtt', raw: sample(v) })) as Files
const one = (text: string, timing = '00:00.000 --> 00:03.000', id = 'one') =>
  `WEBVTT\n\n${id}\n${timing}\n${text}\n`
test('outer whitespace and ampersands inside role markers survive approval, resume and export', () => {
  for (const text of [
    ' <i>hello</i>',
    '<i>hello</i> ',
    ' <v Alex>hello',
    '<v A & B>hello</v>\n<v C>hello</v>',
  ]) {
    const files = [text, text.replaceAll('hello', '旧译'), text].map((body) => ({
      name: 'voice.vtt',
      raw: one(body),
    })) as Files
    const p = openProject(files, true)
    const meta = p.vtt!.rows[0]
    const edited = vttTemplate(meta).replace(/⟦译文 \d+⟧/g, '测试&测试')
    assert.equal(vttProblem(meta, edited), '')
    p.decisions[0] = approve(edited)
    const final = deliver(restore(save(p, 0)).project)
    assert.equal(final, one(text.replaceAll('hello', '测试&amp;测试')))
  }
})
test('changing whitespace next to an inline tag preserves ordered markers, and entities cannot hide a missing voice', () => {
  const raw = one('<i>\nhello</i>')
  const t = readVtt(raw)
  assert.equal(writeVtt(raw, t.document!, [{ ...t.cues[0], text: '<i>测试</i>' }]), one('<i>测试</i>'))
  const paired = readVtt(one('<v Max>One</v>\n<v Sam>Two</v>')).document!.rows[0]
  for (const blank of ['&#32;', '&#160;', '&#8203;', '&zwj;', '&#x200B;', '\u2067', '&nbsp;&#x20;']) {
    assert.throws(() => readVtt(one(blank)), /正文/)
    assert.ok(vttProblem(paired, '<v Max>' + blank + '</v>\n<v Sam>好</v>'))
  }
})
test('translation expansion past the external import cap still permits a validated export', () => {
  const raw = one('hello') + '\nNOTE ' + 'x'.repeat(4194200)
  const t = readVtt(raw)
  const out = writeVtt(raw, t.document!, [{ ...t.cues[0], text: '中'.repeat(100) }])
  assert.equal(out, raw.replace('hello', '中'.repeat(100)))
  assert.throws(() => readVtt(out), /4 MiB/)
})
test('setting numbers cannot be confused with WebVTT timestamps', () => {
  const str = one('All clear.', '00:01.420 --> 00:03.670 position:30% line:90% align:start')
  assert.deepEqual(readVtt(str).cues, [{ from: 1420, to: 3670, text: 'All clear.' }])
  assert.equal(readTrack(str, 'new', 'a.srt').format, 'vtt')
  assert.throws(() => readTrack('bad header', 'new', 'file.vtt'), /标头/)
})
test('the original bytes survive a no-op, including BOM, comments, style, regions, wrappers, blank lines and CRLF', () => {
  for (const eol of ['\n', '\r', '\r\n'])
    for (const bom of ['', '\uFEFF']) {
      const original =
        bom + sample('v2.en').replace('NOTE End', '\n\nNOTE End').replaceAll('\n', eol) + eol
      const { cues, document } = readVtt(original)
      assert.equal(cues.length, 7)
      assert.deepEqual(document?.regions, ['pier'])
      assert.equal(document?.notes, 3)
      assert.equal(document?.styles, 1)
      assert.deepEqual(document?.rows[0].voices, ['Mira'])
      assert.deepEqual(document?.rows[2].voices, ['Leo', 'Mira'])
      assert.equal(document?.rows[0].settings, 'position:30% line:90% align:start')
      assert.equal(document?.rows[0].id, 'launch')
      assert.equal(writeVtt(original, document!, cues), original)
    }
})
test('authoring in the pier example retains the entire new document and rejects stale approval on a voice or ID change', () => {
  const p = openProject(source())
  assert.deepEqual(
    p.decisions.map((d) => d.status),
    ['auto', 'pending', 'pending', 'pending', 'pending', 'pending', 'auto'],
  )
  assert.match(p.formatReview[4], /说话人/)
  assert.equal(p.decisions[4].text, '在楼梯边等。')
  assert.throws(() => deliver(p), /还需确认/)
  const wanted = sample('expected.zh')
  const out = readVtt(wanted)
  p.decisions = p.decisions.map((d, i) => (d.status === 'pending' ? approve(out.cues[i].text) : d))
  assert.equal(deliver(p), wanted)
  const data = save(p, 4)
  assert.equal(deliver(restore(data).project), wanted)
  const log = JSON.parse(report(p))
  assert.deepEqual(log.formats, ['vtt', 'vtt', 'vtt'])
  assert.deepEqual(log.rows[4].webvtt.voices, ['Leo'])
  for (const [before, after] of [
    ['<v Leo>Wait', '<v Mia>Wait'],
    ['shore\n', 'beach\n'],
    ['region:pier', 'align:start'],
  ]) {
    const bad = JSON.parse(data)
    bad.files[2].raw = bad.files[2].raw.replace(before, after)
    assert.throws(() => restore(JSON.stringify(bad)), /不符/)
  }
  const bad = JSON.parse(data)
  bad.edits.find((e: { row: number }) => e.row === 2).text = '没人说话'
  assert.throws(() => restore(JSON.stringify(bad)), /标记/)
  p.decisions[4].status = 'auto'
  assert.throws(() => deliver(p), /自动复用状态异常/)
})
test('inline tags, speaker order, positions and templates remain protected', () => {
  const p = openProject(source())
  const layout = p.vtt!.rows[2]
  assert.equal(vttTemplate(layout), '<v Leo>⟦译文 1⟧</v>\n<v Mira>⟦译文 2⟧</v>')
  for (const text of [
    vttTemplate(layout),
    vttTemplate(layout).replaceAll('译文', 'Translation'),
    '<v Leo>灯</v>',
    '<v Leo>灯</v>\n<v Mira></v>',
    '<v Mira>灯</v>\n<v Leo>好了</v>',
    '<v Leo>灯</v>\n<v Mira>&nbsp;</v>',
    '<v Leo>灯</v>\n<v Mira>\u200B</v>',
    '谁说的？<v Leo>灯</v>\n<v Mira>好了</v>',
    '<v Leo>灯</v>外面的字<v Mira>好了</v>',
  ])
    assert.ok(vttProblem(layout, text))
  assert.equal(vttProblem(layout, '<v Leo>好？</v>\n<v Mira>是的。</v>'), '')
  assert.equal(vttProblem(p.vtt!.rows[5], '可以<00:17.250>走了。'), '')
  assert.match(vttProblem(p.vtt!.rows[5], '可以<00:17.260>走了。'), /标记/)
  assert.equal(textMetrics('<v Andy>能<00:01.000>走吗？</v>').chars, 4)
  assert.equal(textMetrics('<c.low>R&amp;D</c>').chars, 3)
  for (const raw of ['a --> b', '<script>hello</script>', '<i>new</i>', 'a < b', '&'.repeat(1000)])
    assert.ok(vttProblem(p.vtt!.rows[0], raw))
})
test('published legacy alignment and language headers survive a no-op and require a translation language on delivery', () => {
  const raw = (code: string, text: string) =>
    '\uFEFF' +
    one(text, '00:00.000 --> 00:01.050 align:middle position:50%')
      .replace('WEBVTT', 'WEBVTT\nKind: captions\nLanguage: ' + code)
      .replaceAll('\n', '\r\n')
  const src = raw('en', '<v Person> Hello')
  const t = readVtt(src)
  assert.equal(t.cues[0].text, 'Hello')
  assert.equal(t.document!.legacyCenter, 1)
  assert.equal(t.document!.language?.code, 'en')
  assert.equal(writeVtt(src, t.document!, t.cues), src)
  const translated = raw('fr', '<v Personne> Bonjour')
  const p = openProject([src, translated, src].map((raw) => ({ name: 'talk.vtt', raw })) as Files)
  assert.equal(p.decisions[0].text, 'Bonjour')
  assert.equal(p.decisions[0].status, 'pending')
  p.decisions[0] = approve('你好')
  const restored = restore(save(p, 0)).project
  assert.throws(() => deliver(restored), /语言/)
  for (const value of ['_bad', 'fr\\nNOTE', 'en\n\nLANGUAGE: x', '中文'])
    assert.throws(() => deliver(restored, value), /语言/)
  assert.equal(deliver(restored, 'zh-Hans'), raw('zh-Hans', '<v Person> 你好'))
  assert.equal(JSON.parse(report(p)).webvtt.legacyCenter, 1)
  for (const h of [
    'Language: x',
    'Kind: captions\nKind: subtitles',
    'Unknown: x',
    'Language: fr\nLanguage: en',
  ])
    assert.throws(() => readVtt(src.replace('Kind: captions\r\nLanguage: en', h)), /标头/)
})
test('outer role with a separator preserves spacing and does not leak the translated role into the editor', () => {
  for (const [before, after] of [
    ['<v Person> \tLook.', '<v Person> \t看。'],
    ['<c.large> <b>Look.</b> </c>', '<c.large> <b>看。</b> </c>'],
  ]) {
    const doc = readVtt(one(before))
    assert.equal(doc.cues[0].text, 'Look.')
    assert.equal(writeVtt(one(before), doc.document!, [{ ...doc.cues[0], text: '看。' }]), one(after))
  }
})
test('errors fail visibly instead of silently dropping unsupported or ambiguous material', () => {
  const base = one('Wait.')
  for (const input of [
    'WEBVTT\nX-TIMESTAMP-MAP=LOCAL:00:00:00.000,MPEGTS:0\n\n' + base.slice(8),
    one('x', '00:00:00,000 --> 00:00:01,000'),
    one('x', '00:01.999 --> 00:01.999'),
    one('x', '00:00.100 --> 00:03.000 position:110%'),
    one('x', '00:00.100 --> 00:03.000 align:start align:end'),
    one('x', '00:00.100 --> 00:03.000 region:bogus'),
    one('x', '00:00.100 --> 00:03.000 custom:on'),
    base + '\n' + base.slice(8),
    base + '\nSTYLE\nbody{}\n',
    one('Missing\n00:03.000 --> 00:04.000\nline'),
    one('<i>broken'),
    one('<v A>one\n<v B>two'),
    one('<c.x></c>'),
    one('<script>alert(1)</script>'),
    one('abc<00:42.200>def'),
    one('abc\0def'),
    base.replace('WEBVTT', 'not vtt'),
    'WEBVTT\n\nREGION\nid:r\nwidth:500%\n\n' + base.slice(8),
  ])
    assert.throws(() => readVtt(input), /WebVTT|字符/, input.slice(0, 55))
})
test('mixed formats force review. The revised track alone controls the output format', () => {
  const old = source()
  const input = old.map((f) => ({ name: 'x.srt', raw: writeSrt(readVtt(f.raw).cues) })) as Files
  const p = openProject([input[0], input[1], old[2]])
  assert.ok(p.reviewAll)
  assert.ok(p.decisions.every((d) => d.status === 'pending'))
  assert.deepEqual(repeatGroups(p), [])
  const expected = sample('expected.zh')
  p.decisions = readVtt(expected).cues.map((c) => approve(c.text))
  assert.equal(deliver(p), expected)
  const r = openProject([old[0], old[1], input[2]])
  assert.ok(r.reviewAll)
  r.decisions = p.decisions
  assert.equal(deliver(r), writeSrt(readVtt(expected).cues))
})
test('entities, equal starts, no identifiers and nested wrappers survive independently', () => {
  const original =
    'WEBVTT\n\n00:00.100 --> 00:01.100\n<v A><i>Rock &amp; roll</i></v>\n\n00:00.100 --> 00:02.000\nFish &hellip;'
  const t = readVtt(original)
  assert.equal(t.document!.rows[0].id, '')
  assert.equal(t.document!.rows[0].prefix, '<v A><i>')
  assert.equal(t.cues[0].to, 1100)
  assert.equal(t.cues[1].to, 2000)
  const output = writeVtt(
    original,
    t.document!,
    t.cues.map((c, i) => ({ ...c, text: i ? '鱼……' : 'R&D' })),
  )
  assert.match(output, /<v A><i>R&amp;D<\/i><\/v>/)
  assert.equal(readVtt(output).cues[1].text, '鱼……')
})
test('500 mixed time formats retain millisecond precision, identifiers and lexical settings', () => {
  const stamp = (n: number) =>
    String(Math.floor(n / 60000)).padStart(2, '0') +
    ':' +
    String(Math.floor(n / 1000) % 60).padStart(2, '0') +
    '.' +
    String(n % 1000).padStart(3, '0')
  let raw = 'WEBVTT Example\n\n'
  for (let i = 0; i < 500; i++) {
    const fmt = (ms: number) => (i % 2 ? '00:' : '') + stamp(ms)
    raw += `r-${i}\n${fmt(i * 4171)} --> ${fmt(i * 4171 + 1397)} line:${i % 88}% position:${i % 97}%,line-left align:start\n<v T${i % 7}>Entry ${i}</v>\n\n`
  }
  const { document, cues } = readVtt(raw)
  assert.ok(cues.every((c, i) => c.from === i * 4171 && c.to === i * 4171 + 1397))
  const result = writeVtt(
    raw,
    document!,
    cues.map((c, i) => ({ ...c, text: '译' + i })),
  )
  assert.equal(result, raw.replaceAll('Entry ', '译'))
})
