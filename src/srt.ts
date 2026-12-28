import { parse } from '@plussub/srt-vtt-parser'

export interface Cue {
  from: number
  to: number
  text: string
}
export const maxBytes = 4 * 1024 * 1024
export const maxCues = 12000
export const maxText = 2000

export function stamp(ms: number, decimal = '.'): string {
  const two = (num: number) => String(Math.floor(num)).padStart(2, '0')
  return (
    two(ms / 3600000) +
    ':' +
    two((ms / 60000) % 60) +
    ':' +
    two((ms / 1000) % 60) +
    decimal +
    String(ms % 1000).padStart(3, '0')
  )
}

const timing = /^(\d{2}:[0-5]\d:[0-5]\d)[,.](\d{3})[ \t]*-->[ \t]*(\d{2}:[0-5]\d:[0-5]\d)[,.](\d{3})$/
const timingLike = /^\s*\d+:\d+.*-->/m
export function textError(text: string): string {
  if (!text.replace(/[\s\u200B-\u200F\u2060]/gu, '')) return '译文不能为空'
  if (text.length > maxText) return `每条字幕最多 ${maxText} 个字符`
  if (/[\0\r]/.test(text)) return '含无效控制字符'
  if (
    text
      .trim()
      .split('\n')
      .some((line) => !line.trim())
  )
    return '请移除译文中间的空行，以免断开字幕'
  if (timingLike.test(text)) return '正文里出现时间码，请检查字幕之间的空行'
  return ''
}

export function readSrt(raw: string, label = '字幕'): Cue[] {
  const fail = (i: number, reason: string): never => {
    throw new Error(i >= 0 ? label + ' · ' + `第 ${i + 1} 条 · ${reason}` : label + ' · ' + reason)
  }
  if (typeof raw !== 'string' || !raw.trim()) return fail(-1, '文件为空')
  if (new TextEncoder().encode(raw).length > maxBytes) return fail(-1, '超过 4 MiB 限制')
  if (raw.includes('\0')) return fail(-1, '请先另存为 UTF-8 编码')
  const blocks = raw
    .replace(/\r\n?/g, '\n')
    .trim()
    .split(/\n(?:[ \t]*\n)+/)
  if (blocks.length > maxCues) return fail(-1, `超过 ${maxCues} 条限制`)

  // Validate before parsing. The library accepts incomplete cues and silently
  // treats a dot in SRT as whole milliseconds rather than a decimal separator.
  const canonical = blocks.map((block, i) => {
    const lines = block.split('\n')
    const at = /^\d+$/.test(lines[0].trim()) ? 1 : 0
    const match = lines[at]?.trim().match(timing)
    if (!match) return fail(i, '时间码有误，应为 00:00:01,000 --> 00:00:03,500')
    const body = lines
      .slice(at + 1)
      .join('\n')
      .trim()
    if (!body) return fail(i, '缺少正文')
    const error = textError(body)
    if (error) return fail(i, error)
    return `${i + 1}\n${match[1]},${match[2]} --> ${match[3]},${match[4]}\n${body}`
  })
  const { entries } = parse(canonical.join('\n\n'))
  if (entries.length !== blocks.length) return fail(-1, '解析条数异常')
  return entries.map(({ from, to, text }, i) => {
    if (to <= from) return fail(i, '结束时间应晚于开始时间')
    if (i && entries[i - 1].from > from) return fail(i, '请按开始时间排序')
    return { from, to, text }
  })
}

export function writeSrt(cues: Cue[]): string {
  return cues
    .map(({ from, to, text }, i) => {
      const error = textError(text)
      if (error) throw new Error(`第 ${i + 1} 条 ${error}`)
      return `${i + 1}\n${stamp(from, ',')} --> ${stamp(to, ',')}\n${text.trim()}\n`
    })
    .join('\n')
    .replaceAll('\n', '\r\n')
}
