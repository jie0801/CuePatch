import lib from 'webvtt-parser'
import entities from 'webvtt-parser/html-entities.json' with { type: 'json' }
import { maxBytes, maxCues, maxText, readSrt, textError } from './srt.ts'
import type { Cue } from './srt.ts'

export interface Markup {
  id: string
  settings: string
  voices: string[]
  prefix: string
  suffix: string
  tokens: string[]
  original: string
  start: number
  end: number
  eol: string
  rawTiming: string
  validationTiming: string
}
export interface VttDocument {
  rows: Markup[]
  notes: number
  styles: number
  regions: string[]
  legacyCenter: number
  language?: { code: string; start: number }
}
export interface Track {
  cues: Cue[]
  format: 'srt' | 'vtt'
  document?: VttDocument
}

const validator = new lib.WebVTTParser(entities)
const marker = /<[^<>\n]+>/g
const splitLines = /\r\n?|\n/
function decodedEntity(entity: string) {
  if (!entity.startsWith('&#')) return entities[entity] ?? entity
  const hex = entity[2].toLowerCase() === 'x'
  const n = Number.parseInt(entity.slice(hex ? 3 : 2, -1), hex ? 16 : 10)
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ''
}
const bodyOnly = (s: string) =>
  s
    .replace(marker, '')
    .replace(/&(?:#\d+|#x[\da-f]+|[a-z][a-z0-9]+);/gi, decodedEntity)
    .replace(/[\p{Cf}\p{Cc}\p{White_Space}]/gu, '')
    .trim()
const percent = (s: string) => /^\d+(?:\.\d+)?%$/.test(s) && Number.parseFloat(s) <= 100
const timing =
  /^((?:\d{2,6}:)?[0-5]\d:[0-5]\d\.\d{3})[ \t]+-->[ \t]+((?:\d{2,6}:)?[0-5]\d:[0-5]\d\.\d{3})(?:[ \t]+(.+?))?[ \t]*$/
const formatError = (reason: string): never => {
  throw new Error(reason)
}

export function validLanguage(value: string) {
  if (!/^[a-z]{2,8}(?:-[a-z0-9]{1,8}){0,10}$/i.test(value)) return false
  try {
    return Intl.getCanonicalLocales(value).length === 1
  } catch {
    return false
  }
}

function readRegion(lines: string[], regions: Set<string>) {
  let id = ''
  const used = new Set<string>()
  for (const token of lines
    .join(' ')
    .trim()
    .split(/[ \t]+/)) {
    const key = token.split(':')[0],
      value = token.slice(key.length + 1)
    if (!key || !value || used.has(key)) formatError('REGION 缺少取值或有重复字段')
    used.add(key)
    if (key === 'id') id = value
    else if (key === 'width' && percent(value)) continue
    else if (key === 'lines' && /^[1-9]\d*$/.test(value)) continue
    else if (key === 'scroll' && value === 'up') continue
    else if (
      ['regionanchor', 'viewportanchor'].includes(key) &&
      value.split(',').length === 2 &&
      value.split(',').every(percent)
    )
      continue
    else formatError('不支持的 REGION 字段 ' + token.slice(0, 80))
  }
  if (!id || regions.has(id)) formatError('REGION 需要唯一的 id')
  regions.add(id)
}
function clock(value: string) {
  const parts = value.split(':')
  const seconds = parts.pop()!.split('.')
  return +parts.pop()! * 60000 + (+parts.pop()! || 0) * 3600000 + +seconds[0] * 1000 + +seconds[1]
}
// Give the W3C parser a single cue without the optional region reference.
// It sorts equal-time cues, and the version we pin lacks REGION support.
// Keeping the raw layout separately lets us preserve comments and CSS.
function checkedTiming(line: string, regions: Set<string>) {
  const m = timing.exec(line)
  if (!m) return formatError('WebVTT 时间码无效，应为 00:01.000 --> 00:02.000')
  const settings = (m[3] ?? '').trim()
  const fields = settings ? settings.split(/[ \t]+/) : []
  const seen = new Set<string>()
  for (const entry of fields) {
    const key = entry.split(':')[0]
    const val = entry.slice(key.length + 1)
    if (seen.has(key) || !val) formatError('定位参数重复或没有取值')
    seen.add(key)
    if (key === 'region') {
      if (!regions.has(val)) formatError('未定义的 REGION ' + val.slice(0, 60))
    } else if (key === 'size' || key === 'position' || key === 'line') {
      const [number, ...rest] = val.split(',')
      if (
        rest.length > 1 ||
        (rest.length === 1 && !rest[0]) ||
        (key === 'size' && rest.length) ||
        !(percent(number) || (key === 'line' && /^-?\d+$/.test(number)))
      )
        formatError('定位参数无效 ' + entry.slice(0, 60))
    }
  }
  // Some published files use the 2014 alignment spelling. Adapt only
  // the parser input, never the user's original timestamp or settings.
  const parserFields = fields
    .filter((v) => !v.startsWith('region:'))
    .map((v) => (v === 'align:middle' ? 'align:center' : v))
  const safe = [m[1], '-->', m[2], ...parserFields].join(' ')
  return { from: clock(m[1]), to: clock(m[2]), settings, safe, legacy: fields.includes('align:middle') }
}
function checkCue(safe: string, body: string, from: number, to: number) {
  const parsed = validator.parse('WEBVTT\n\n' + safe + '\n' + body + '\n')
  if (parsed.errors.length) formatError('WebVTT 时间、定位或正文标记无效。' + parsed.errors[0].message)
  const c = parsed.cues[0]
  if (
    parsed.cues.length !== 1 ||
    Math.round(c.startTime * 1000) !== from ||
    Math.round(c.endTime * 1000) !== to ||
    c.text !== body
  )
    formatError('WebVTT 解析器与原始时间或正文不一致')
}
function splitOuter(text: string) {
  let prefix = '',
    suffix = '',
    middle = text
  // Hide only wrappers covering the entire cue. Keep multiple speakers,
  // inline timestamps and partial styles visible as ordered protected tokens.
  for (let depth = 0; depth < 12; depth++) {
    const m = middle.match(/^<(v|c|b|i|u)(?:[. \t][^<>\n]*)?>/)
    if (!m) break
    const close = '</' + m[1] + '>'
    const remainder = middle.slice(m[0].length)
    const paired =
      remainder.endsWith(close) && remainder.indexOf(close) === remainder.length - close.length
    if (!paired && (m[1] !== 'v' || remainder.includes('</v>'))) break
    const inner = paired ? remainder.slice(0, -close.length) : remainder
    if (!inner.trim()) break
    // Speaker annotations are often separated from text by a space.
    // Preserve that spacing in the source envelope, not in the translation.
    const lead = inner.match(/^[ \t]*/)![0]
    const tail = inner.match(/[ \t]*$/)![0]
    const content = inner.slice(lead.length, inner.length - tail.length)
    if (content !== content.trim()) break
    prefix += m[0] + lead
    suffix = tail + (paired ? close : '') + suffix
    middle = content
  }
  return { prefix, suffix, original: middle, tokens: middle.match(marker) ?? [] }
}
export function readVtt(raw: string, label = '字幕'): Track {
  if (typeof raw !== 'string' || new TextEncoder().encode(raw).length > maxBytes)
    throw new Error(label + ' WebVTT 文件超过 4 MiB')
  return parseVtt(raw, label)
}
function parseVtt(raw: string, label: string): Track {
  if (raw.includes('\0')) throw new Error(label + ' 文件含无效字符，请另存为 UTF-8')
  const ids = new Set<string>(),
    regions = new Set<string>()
  const cues: Cue[] = [],
    rows: Markup[] = []
  let notes = 0,
    styles = 0,
    legacyCenter = 0,
    count = 0
  let language: VttDocument['language']
  // Match runs of non-empty lines by exact source offsets. No reserialization
  // of the envelope, so CRLF, BOM, STYLE, NOTE and cue IDs retain their bytes.
  for (const hit of raw.matchAll(/[^\r\n]+(?:(?:\r\n?|\n)[^\r\n]+)*/g)) {
    const block = hit[0],
      lines = block.split(splitLines),
      first = lines[0]
    count++
    if (count === 1) {
      if (
        hit.index !== 0 ||
        lines.length > 3 ||
        !/^\uFEFF?WEBVTT(?:[ \t].*)?$/.test(first) ||
        first.includes('-->')
      )
        throw new Error(label + ' WebVTT 需以 WEBVTT 标头及空行开始，暂不支持分段流标头')
      let kind = false
      for (const entry of lines.slice(1)) {
        if (!kind && /^Kind:[ \t]+(?:captions|subtitles)[ \t]*$/.test(entry)) {
          kind = true
          continue
        }
        const meta = entry.match(/^Language:[ \t]+([a-zA-Z0-9-]+)[ \t]*$/)
        if (language || !meta || !validLanguage(meta[1]))
          throw new Error(label + ' WebVTT 标头仅支持 Kind 和 Language，暂不支持分段流标头')
        language = { code: meta[1], start: block.lastIndexOf(entry) + entry.lastIndexOf(meta[1]) }
      }
      continue
    }
    try {
      if (/^NOTE(?:[ \t]|$)/.test(first)) {
        if (block.includes('-->')) formatError('NOTE 内含时间箭头，请检查空行')
        notes++
        continue
      }
      if (/^(STYLE|REGION)[ \t]*$/.test(first) && !lines[1]?.includes('-->')) {
        if (cues.length || block.includes('-->'))
          formatError('STYLE 和 REGION 应在首条字幕之前并用空行分隔')
        if (first.trim() === 'STYLE') styles++
        else readRegion(lines.slice(1), regions)
        continue
      }
      if (cues.length >= maxCues) formatError(`超过 ${maxCues} 条限制`)
      const at = first.includes('-->') ? 0 : 1
      const id = at ? first : ''
      if (at && (!id.trim() || ids.has(id))) formatError('WebVTT 编号为空或重复')
      if (id) ids.add(id)
      const rawTiming = lines[at] || ''
      const { from, to, settings, safe, legacy } = checkedTiming(rawTiming, regions)
      if (legacy) legacyCenter++
      if (to <= from || from < (cues.at(-1)?.from ?? 0)) formatError('时间码倒置或没有按开始时间排序')
      const body = lines.slice(at + 1).join('\n')
      if (!bodyOnly(body) || body.includes('-->')) formatError('缺少字幕正文，或字幕之间缺少空行')
      const problem = textError(body)
      if (problem) formatError(problem)
      checkCue(safe, body, from, to)
      const editor = splitOuter(body)
      const voices = Array.from(body.matchAll(/<v(?:\.[^\s>]+)*[ \t]+([^>\n]+)>/g), (m) => m[1].trim())
      const breaks = [...block.matchAll(/\r\n?|\n/g)]
      const br = breaks[at]
      const start = hit.index + br.index + br[0].length
      rows.push({
        ...editor,
        id,
        settings,
        voices,
        start,
        end: hit.index + block.length,
        eol: br[0],
        rawTiming,
        validationTiming: safe,
      })
      cues.push({ from, to, text: editor.original })
    } catch (err) {
      throw new Error(`${label} WebVTT 第 ${cues.length + 1} 条附近 · ${(err as Error).message}`)
    }
  }
  if (!cues.length) throw new Error(label + ' 没有可用的 WebVTT 字幕')
  return {
    format: 'vtt',
    cues,
    document: { rows, notes, styles, regions: [...regions], legacyCenter, language },
  }
}

export function readTrack(raw: string, label: string, name = ''): Track {
  if (/^\uFEFF?WEBVTT(?:[ \t\r\n]|$)/.test(raw) || /\.vtt$/i.test(name)) return readVtt(raw, label)
  return { format: 'srt', cues: readSrt(raw, label) }
}

export function vttTemplate(meta: Markup) {
  const segments = meta.original.split(marker)
  let field = 0
  return segments
    .map((s, i) => {
      const value = s.trim()
        ? s.replace(/\S[\s\S]*/u, () => `⟦译文 ${++field}⟧` + s.slice(s.trimEnd().length))
        : s
      return value + (meta.tokens[i] || '')
    })
    .join('')
}
export function vttProblem(meta: Markup | undefined, text: string): string {
  if (!meta) return ''
  if (text.includes('-->')) return 'WebVTT 正文不能包含时间箭头'
  if (/⟦(?:译文|Translation) \d+⟧/.test(text)) return '请替换每个译文占位符'
  const tokens = text.match(marker) ?? []
  if (tokens.length !== meta.tokens.length || tokens.some((v, i) => v !== meta.tokens[i]))
    return '请按新版顺序保留全部行内标记'
  if (text.replace(marker, '').includes('<')) return '请将正文中的小于号写为 &lt;'
  if (!bodyOnly(text)) return 'WebVTT 标记内需要可见的译文'
  const expected = meta.original.split(marker),
    segments = text.split(marker)
  if (expected.some((s, i) => !!s.trim() && !segments[i]?.trim())) return '请补全各段标记之间的译文'
  const rendered = renderBody(meta, text)
  if (rendered.length > maxText) return '加上外层标记后正文超过 2,000 字符'
  if (expected.some((s, i) => bodyOnly(s) && !bodyOnly(segments[i]))) return '标记间不能只保留空白'
  if (meta.voices.length > 1 && expected.some((s, i) => !bodyOnly(s) && bodyOnly(segments[i])))
    return '请把每位说话人的译文放在对应的角色标记内'
  if (text !== meta.original) {
    const parserCheck = validator.parse('WEBVTT\n\n' + meta.validationTiming + '\n' + rendered + '\n')
    if (parserCheck.errors.length || parserCheck.cues.length !== 1)
      return 'WebVTT 字符实体或行内标记无效，请检查标记及转义'
  }
  return ''
}
function renderBody(m: Markup, text: string) {
  if (text === m.original) return m.prefix + m.original + m.suffix
  // Keep padding from the source, even when approval trimmed the draft.
  // It can distinguish an inline tag from one spanning the full cue.
  const start = m.original.slice(0, m.original.length - m.original.trimStart().length)
  const end = m.original.slice(m.original.trimEnd().length)
  const content = text
    .trim()
    .replace(/<[^<>\n]+>|&(?!(?:#\d+|#x[\da-f]+|[a-z][a-z0-9]+);)/gi, (match) =>
      match === '&' ? '&amp;' : match,
    )
  return m.prefix + start + content + end + m.suffix
}
export function writeVtt(raw: string, doc: VttDocument, cues: Cue[], language?: string): string {
  if (cues.length !== doc.rows.length) throw new Error('WebVTT 交付条数不符')
  const output: string[] = []
  let end = 0
  if (language !== undefined) {
    if (!doc.language || !validLanguage(language)) throw new Error('请填写有效的译文语言代码')
    output.push(raw.slice(0, doc.language.start), language)
    end = doc.language.start + doc.language.code.length
  }
  doc.rows.forEach((meta, i) => {
    const text = cues[i].text
    const fault = textError(text) || vttProblem(meta, text)
    if (fault) throw new Error(`第 ${i + 1} 条 ${fault}`)
    const inner =
      text === meta.original
        ? raw.slice(meta.start, meta.end)
        : renderBody(meta, text).replaceAll('\n', meta.eol)
    output.push(raw.slice(end, meta.start), inner)
    end = meta.end
  })
  output.push(raw.slice(end))
  const result = output.join('')
  // An internally assembled translation may have a larger UTF-8 footprint
  // than the input. Row count, per-cue length and markup still apply.
  const roundtrip = parseVtt(result, '导出检查')
  const layout = (row: Markup) =>
    JSON.stringify([
      row.id,
      row.settings,
      ...(row.prefix.match(marker) ?? []),
      ...row.tokens,
      ...(row.suffix.match(marker) ?? []),
    ])
  if (
    roundtrip.cues.length !== cues.length ||
    roundtrip.document?.language?.code !== (language ?? doc.language?.code) ||
    roundtrip.cues.some(
      (c, i) =>
        c.from !== cues[i].from ||
        c.to !== cues[i].to ||
        layout(roundtrip.document!.rows[i]) !== layout(doc.rows[i]),
    )
  )
    throw new Error('导出 WebVTT 后条数、时间码、语言或标记发生变化')
  return result
}
export const vttSignature = (m?: Markup) =>
  m ? JSON.stringify([m.id, m.settings, m.prefix, m.suffix, m.tokens]) : undefined
