import { align } from './align.ts'
import type { Match } from './align.ts'
import { stamp, textError, writeSrt } from './srt.ts'
import { readTrack, vttProblem, writeVtt } from './vtt.ts'
import type { VttDocument } from './vtt.ts'
import type { ReviewOrigin } from './merge.ts'
import type { Cue } from './srt.ts'
import { selectedLines, calibrate } from './repair.ts'
import type { Options, Mapping } from './repair.ts'
import { defaultQuality } from './quality.ts'
import type { Quality, Exceptions } from './quality.ts'
import { selectedRows } from './reference-range.ts'
export { selectedRows }

export interface Source {
  name: string
  raw: string
}
export type Files = [Source, Source, Source]
export type Status = 'auto' | 'pending' | 'approved'
export interface Decision {
  text: string
  status: Status
  origin?: ReviewOrigin
  /** One-based, inclusive old reference selected for the draft. */
  picked?: number
  pickedThrough?: number
  grouped?: true
  exceptions?: Exceptions
}
export interface Project {
  files: Files
  old: Cue[]
  translations: Cue[]
  next: Cue[]
  matches: Match[]
  unused: number[]
  decisions: Decision[]
  options: Options
  reviewAll: boolean
  mapping?: Mapping
  originalTranslations: Cue[]
  quality: Quality
  formats: ('srt' | 'vtt')[]
  vtt?: VttDocument
  oldVtt?: VttDocument
  formatReview: string[]
}

export function openProject(
  files: Files,
  reviewEveryCue = false,
  options: Options = { line: 'both' },
): Project {
  const tracks = files.map((f, i) => readTrack(f.raw, ['旧原文', '旧译文', '新原文'][i], f.name))
  const formats = tracks.map((t) => t.format)
  const [old, sourceTranslations, next] = tracks.map((t) => t.cues)
  const [oldVtt, transVtt, vtt] = tracks.map((t) => t.document)
  if (!options || !['first', 'second', 'both'].includes(options.line)) throw new Error('导入设置无效')
  if (
    options.line !== 'both' &&
    transVtt?.rows.some((row) => row.voices.length > 1 || row.tokens.length)
  )
    throw new Error('旧译含行内标记或多位说话人，不能直接抽取单行')
  const originalTranslations = selectedLines(sourceTranslations, options.line)
  const mapping = options.calibration
    ? calibrate(old, originalTranslations, options.calibration)
    : undefined
  const reviewAll = reviewEveryCue || !!mapping || new Set(formats).size > 1
  const translations = mapping
    ? old.map((cue, i) => {
        const k = mapping.mapping[i]
        return { ...cue, text: k === null ? '' : originalTranslations[k].text }
      })
    : originalTranslations
  if (old.length !== translations.length) {
    throw new Error(
      `旧原文 ${old.length} 条，旧译文 ${translations.length} 条。请使用条数和时间码一致的旧版文件。`,
    )
  }
  const seen = new Set<string>()
  old.forEach(({ from, to }, i) => {
    const cue = translations[i]
    if (cue.from !== from || cue.to !== to) {
      throw new Error(
        `旧版第 ${i + 1} 条时间码不一致。原文 ${stamp(from)} – ${stamp(to)}，译文 ${stamp(cue.from)} – ${stamp(cue.to)}。请先校准旧译。`,
      )
    }
    const key = from + '/' + to
    if (seen.has(key)) throw new Error(`旧版第 ${i + 1} 条时间码与前面完全重复，无法唯一对应旧译。`)
    seen.add(key)
  })
  if (old.every((cue, i) => cue.text === translations[i].text)) {
    throw new Error('旧原文与旧译文的正文完全相同，请核对是否选错文件。')
  }
  const matches = align(old, next)
  const used = new Set(matches.flatMap((m) => m.old))
  const unused = old.flatMap((_, i) => (used.has(i) ? [] : [i]))
  const formatReview = matches.map((m, i) => {
    const row = vtt?.rows[i]
    if (row?.tokens.length) return '请核对行内标记和说话人，按原顺序保留标记'
    const k = m.old[0]
    if (k === undefined || !formats.includes('vtt')) return ''
    const a = oldVtt?.rows[k]
    const index = mapping ? mapping.mapping[k] : k
    const b = index === null ? undefined : transVtt?.rows[index]
    const voices = (meta?: typeof row) => JSON.stringify(meta?.voices ?? [])
    if (voices(a) !== voices(row) || voices(a) !== voices(b))
      return '新旧说话人标注不同，请核对角色与语气'
    if (a?.tokens.length || b?.tokens.length) return '旧译或旧原文含行内标记，请核对格式'
    return vttProblem(row, translations[k].text)
  })
  const decisions = matches.map<Decision>((m, i) =>
    m.kind === 'exact'
      ? { text: translations[m.old[0]].text, status: reviewAll || formatReview[i] ? 'pending' : 'auto' }
      : { text: '', status: 'pending' },
  )
  return {
    files,
    old,
    translations,
    next,
    matches,
    unused,
    decisions,
    options,
    mapping,
    reviewAll,
    originalTranslations,
    quality: { ...defaultQuality },
    formats,
    vtt,
    oldVtt,
    formatReview,
  }
}

export function unreferenced(p: Project): number[] {
  const picked = new Set(p.decisions.flatMap(selectedRows))
  return p.unused.filter((i) => !picked.has(i))
}

export function approve(text: string, picked?: number, pickedThrough?: number): Decision {
  const error = textError(text)
  if (error) throw new Error(error)
  return {
    text: text.trim(),
    status: 'approved',
    ...(picked ? { picked } : {}),
    ...(pickedThrough ? { pickedThrough } : {}),
  }
}

export function deliver(p: Project, language?: string): string {
  const target = p.next.map((cue, i) => {
    const choice = p.decisions[i]
    if (!choice || choice.status === 'pending') throw new Error(`第 ${i + 1} 条还需确认`)
    if (choice.status === 'auto') {
      const m = p.matches[i]
      if (
        p.reviewAll ||
        p.formatReview[i] ||
        m.kind !== 'exact' ||
        p.translations[m.old[0]].text !== choice.text
      ) {
        throw new Error(`第 ${i + 1} 条自动复用状态异常`)
      }
    }
    return { ...cue, text: choice.text }
  })
  if (p.vtt?.language && !language) throw new Error('请先指定 WebVTT 译文语言代码')
  return p.vtt ? writeVtt(p.files[2].raw, p.vtt, target, language) : writeSrt(target)
}
