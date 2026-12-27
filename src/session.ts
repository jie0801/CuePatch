import { approve, openProject, unreferenced, selectedRows } from './project.ts'
import type { Decision, Files, Project } from './project.ts'
import { maxText } from './srt.ts'
import { validateQuality, inspectProject, qualityReport, exceptionDecision, rules } from './quality.ts'
import type { Rule } from './quality.ts'
import { vttProblem, vttSignature } from './vtt.ts'
import { parseOrigin } from './merge.ts'

export const version = 'cuepatch/6'
export const sessionLimit = 48 * 1024 * 1024

interface SavedEdit {
  origin?: Decision['origin']
  layout?: string
  row: number
  source: string
  from: number
  to: number
  text: string
  status: 'pending' | 'approved'
  picked?: number
  pickedThrough?: number
  grouped?: true
}

// Derived suggestions never cross the import boundary. A saved approval
// carries the corresponding source and timecodes so an edited file fails shut.
export function save(p: Project, current: number): string {
  const edits: SavedEdit[] = []
  p.decisions.forEach(({ text, status, picked, pickedThrough, grouped, origin }, row) => {
    if (text.length > maxText || text.includes('\r'))
      throw new Error(`第 ${row + 1} 条草稿超长或含非法换行，请先修改`)
    if (
      status === 'auto' ||
      (status === 'pending' && !text && !origin && p.matches[row].kind !== 'exact')
    )
      return
    const cue = p.next[row]
    edits.push({
      row,
      layout: vttSignature(p.vtt?.rows[row]),
      source: cue.text,
      from: cue.from,
      to: cue.to,
      text,
      status,
      picked,
      pickedThrough,
      grouped,
      origin,
    })
  })
  const data = JSON.stringify({
    format: version,
    files: p.files,
    options: p.options,
    reviewAll: p.reviewAll,
    current,
    edits,
    quality: p.quality,
    exceptions: p.decisions.flatMap((d, row) =>
      d.exceptions
        ? [
            {
              row,
              ...p.next[row],
              target: d.text,
              notes: d.exceptions,
              neighbors: d.exceptions.numbers
                ? [p.decisions[row - 1]?.text ?? null, p.decisions[row + 1]?.text ?? null]
                : undefined,
            },
          ]
        : [],
    ),
  })
  if (new TextEncoder().encode(data).length > sessionLimit)
    throw new Error('项目文件过大，请缩短译文或拆分项目')
  return data
}

export function restore(data: string): { project: Project; current: number } {
  if (new TextEncoder().encode(data).length > sessionLimit) throw new Error('项目文件超过 48 MiB')
  let value
  try {
    value = JSON.parse(data)
  } catch {
    throw new Error('无法读取项目，请选择保存的 .cuepatch.json 文件')
  }
  if (
    !value ||
    ![version, 'cuepatch/5', 'cuepatch/4', 'cuepatch/3', 'cuepatch/2', 'cuepatch/1'].includes(
      value.format,
    ) ||
    !Array.isArray(value.files) ||
    value.files.length !== 3 ||
    !Array.isArray(value.edits)
  )
    throw new Error('无法识别项目格式或版本')
  const files = value.files.map((f: unknown) => {
    if (
      !f ||
      typeof f !== 'object' ||
      !('name' in f) ||
      !('raw' in f) ||
      typeof f.name !== 'string' ||
      f.name.length > 512 ||
      typeof f.raw !== 'string'
    ) {
      throw new Error('项目中的字幕文件不完整')
    }
    return { name: f.name, raw: f.raw }
  }) as Files
  if (value.format !== 'cuepatch/1' && (typeof value.reviewAll !== 'boolean' || !value.options))
    throw new Error('保存的导入选项无效')
  const project =
    value.format !== 'cuepatch/1'
      ? openProject(files, value.reviewAll, value.options)
      : openProject(files)
  const count = project.next.length
  if (![version, 'cuepatch/5'].includes(value.format) && project.formats.includes('vtt'))
    throw new Error('旧项目格式不支持 WebVTT')
  if (
    !Number.isInteger(value.current) ||
    value.current < 0 ||
    value.current >= count ||
    value.edits.length > count
  )
    throw new Error('项目位置或进度无效')
  const seen = new Set<number>()
  for (const edit of value.edits) {
    const row = edit?.row
    const cue = project.next[row]
    if (
      !Number.isInteger(row) ||
      !cue ||
      seen.has(row) ||
      cue.text !== edit.source ||
      edit.layout !== vttSignature(project.vtt?.rows[row]) ||
      cue.from !== edit.from ||
      cue.to !== edit.to ||
      (edit.picked !== undefined &&
        (!Number.isInteger(edit.picked) || edit.picked < 1 || edit.picked > project.old.length)) ||
      (edit.pickedThrough !== undefined &&
        (![version, 'cuepatch/5', 'cuepatch/4', 'cuepatch/3'].includes(value.format) ||
          !edit.picked ||
          !Number.isInteger(edit.pickedThrough) ||
          edit.pickedThrough <= edit.picked ||
          edit.pickedThrough > project.old.length ||
          edit.pickedThrough - edit.picked > 2)) ||
      (edit.grouped !== undefined && (edit.grouped !== true || edit.picked !== undefined)) ||
      (edit.origin !== undefined && (value.format !== version || edit.grouped !== undefined)) ||
      !['pending', 'approved'].includes(edit.status) ||
      typeof edit.text !== 'string' ||
      edit.text.length > maxText ||
      edit.text.includes('\r')
    ) {
      throw new Error('复核记录与新版字幕不符，请使用原始项目文件')
    }
    seen.add(row)
    const chosen: Decision =
      edit.status === 'approved'
        ? approve(edit.text, edit.picked, edit.pickedThrough)
        : {
            text: edit.text,
            status: 'pending',
            ...(edit.picked ? { picked: edit.picked } : {}),
            ...(edit.pickedThrough ? { pickedThrough: edit.pickedThrough } : {}),
          }
    if (selectedRows(chosen).some((i) => !project.translations[i].text))
      throw new Error('手选范围中有未匹配的旧译')
    if (edit.origin !== undefined) chosen.origin = parseOrigin(edit.origin)
    project.decisions[row] = chosen
    if (chosen.status === 'approved' && vttProblem(project.vtt?.rows[row], chosen.text))
      throw new Error('已确认的译文与新版 WebVTT 标记不符')
    if (edit.grouped === true) {
      if (
        project.reviewAll ||
        !!project.vtt ||
        edit.status !== 'approved' ||
        project.matches[row].kind !== 'repeat' ||
        project.translations[row]?.text !== edit.text
      )
        throw new Error('合并复核记录不一致')
      project.decisions[row].grouped = true
    }
  }
  if ([version, 'cuepatch/5', 'cuepatch/4'].includes(value.format)) {
    project.quality = validateQuality(value.quality)
    if (!Array.isArray(value.exceptions) || value.exceptions.length > count)
      throw new Error('质检说明数量不符')
    if (value.exceptions.length) {
      const live = new Set(inspectProject(project).map((item) => item.row + '/' + item.rule))
      const used = new Set<number>()
      for (const rec of value.exceptions) {
        const i = rec?.row
        const cue = project.next[i]
        if (
          !Number.isInteger(i) ||
          !cue ||
          used.has(i) ||
          rec.from !== cue.from ||
          rec.to !== cue.to ||
          rec.text !== cue.text ||
          rec.target !== project.decisions[i].text ||
          (rec.notes?.numbers &&
            (!Array.isArray(rec.neighbors) ||
              rec.neighbors.length !== 2 ||
              rec.neighbors[0] !== (project.decisions[i - 1]?.text ?? null) ||
              rec.neighbors[1] !== (project.decisions[i + 1]?.text ?? null))) ||
          !rec.notes ||
          typeof rec.notes !== 'object' ||
          Array.isArray(rec.notes) ||
          !Object.keys(rec.notes).length
        )
          throw new Error('质检说明与对应字幕不一致')
        used.add(i)
        for (const key of Object.keys(rec.notes) as Rule[]) {
          if (!rules.includes(key) || !live.has(i + '/' + key))
            throw new Error('质检说明对应的提醒已失效')
          project.decisions[i] = exceptionDecision(project.decisions[i], key, rec.notes[key])
        }
      }
    }
  }
  return { project, current: value.current }
}

export function tally(decisions: Decision[]) {
  const counts = { pending: 0, auto: 0, approved: 0 }
  for (const d of decisions) counts[d.status]++
  return counts
}

// Audit reports also work in the middle of a review and are intentionally
// distinct from a resumable project. Numbers in this report are one-based.
export function report(p: Project) {
  function reference(k: number) {
    return {
      number: k + 1,
      ...p.old[k],
      translation: p.translations[k].text,
      originalTranslationNumber: p.mapping
        ? p.mapping.mapping[k] === null
          ? null
          : p.mapping.mapping[k]! + 1
        : k + 1,
    }
  }
  return JSON.stringify(
    {
      format: 'cuepatch-review/1',
      inputs: p.files.map((f) => f.name),
      formats: p.formats,
      webvtt: p.vtt
        ? {
            notes: p.vtt.notes,
            styles: p.vtt.styles,
            regions: p.vtt.regions,
            legacyCenter: p.vtt.legacyCenter,
            sourceLanguage: p.vtt.language?.code,
          }
        : undefined,
      options: p.options,
      reviewAll: p.reviewAll,
      calibration: p.mapping
        ? {
            scale: p.mapping.scale,
            offset: p.mapping.offset,
            maxError: p.mapping.residual,
            missing: p.mapping.unmatched.map((i) => i + 1),
            unassigned: p.mapping.extra.map((i) => ({ number: i + 1, ...p.originalTranslations[i] })),
          }
        : undefined,
      summary: tally(p.decisions),
      mergedRows: p.decisions.flatMap((d, row) => (d.origin ? [row + 1] : [])),
      quality: qualityReport(p),
      rows: p.next.map((cue, i) => ({
        number: i + 1,
        startMs: cue.from,
        endMs: cue.to,
        source: cue.text,
        kind: p.matches[i].kind,
        webvtt: p.vtt
          ? {
              id: p.vtt.rows[i].id,
              settings: p.vtt.rows[i].settings,
              voices: p.vtt.rows[i].voices,
              review: p.formatReview[i],
            }
          : undefined,
        references: p.matches[i].old.map(reference),
        decision: p.decisions[i],
        manualReferences: selectedRows(p.decisions[i]).map(reference),
        manualReference: p.decisions[i].picked ? reference(p.decisions[i].picked! - 1) : undefined,
      })),
      unreferenced: unreferenced(p).map((i) => ({
        number: i + 1,
        ...p.old[i],
        translation: p.translations[i].text,
      })),
    },
    null,
    2,
  )
}
