import { readSrt, writeSrt } from '../srt.ts'
import { openProject } from '../project.ts'
import { overlapProblem } from './overlap.ts'
import type { Cue } from '../srt.ts'
import type { Files } from '../project.ts'

export const studyVersion = 'cuepair/1'
export const productVersion = '0.6.0'
const legacyVersions = ['0.5.0', '0.4.0', '0.3.0', '0.2.0']
export const genres = ['课程', '访谈', '短片'] as const
export type Genre = (typeof genres)[number]
export const tools = ['usual', 'cuepatch'] as const
export type Method = (typeof tools)[number]
export type Clip = 'A' | 'B'
export type Bundle = [string, string, string] // no original filenames
export type Pair = { genre: Genre; A: Bundle; B: Bundle }
export interface Meta {
  id: string
  bundle: string
  count: number
  characters: number
  touched: number
  track: string
}
export interface ProjectMeta {
  genre: Genre
  A: Meta
  B: Meta
}
export interface Plan {
  format: typeof studyVersion
  version: string
  practice: boolean
  nonce: string
  participants: number
  projects: ProjectMeta[]
  id: string
}
export type Packet = { plan: Plan; pairs: Pair[] }
export interface Assignment {
  person: number
  project: number
  round: 1 | 2
  method: Method
  clip: Clip
}
export interface Timing {
  activeMs: number
  elapsedMs: number
  pauses: number
  driftMs: number
}
export interface Run extends Assignment, Timing {
  type: 'timing'
  study: string
  key: string
  output: string
  lookups: number | null
  corrected: number | null
  attempts: number
}
export interface Blind {
  type: 'blind'
  key: string
  source: string
  target: string
}
export const faults = ['漏译', '误译', '术语或数字', '时轴或格式'] as const
export type Fault = { row: number; kind: (typeof faults)[number]; critical: boolean }
export type Review = {
  type: 'review'
  key: string
  reviewer: number
  output: string
  track: string
  issues: Fault[]
  inspected: number
}
export function ensure(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new Error(reason)
}
export function integer(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
}
export const randomCode = () => crypto.randomUUID().replaceAll('-', '')
export async function digest(value: unknown) {
  const data = new TextEncoder().encode(JSON.stringify(value))
  const h = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(h), (byte) => byte.toString(16).padStart(2, '0')).join('')
}
export const pairFiles = (b: Bundle) =>
  b.map((raw, i) => ({ name: ['1-old.srt', '2-translation.srt', '3-new.srt'][i], raw })) as Files
export function mark(text: string) {
  return text.normalize('NFC').replace(/\s+/g, '').toLowerCase()
}
export async function describe(b: Bundle): Promise<Meta> {
  ensure(
    Array.isArray(b) && b.length === 3 && b.every((x) => typeof x === 'string'),
    '片段必须有三份 SRT',
  )
  const p = openProject(pairFiles(b))
  ensure(!p.formats.includes('vtt'), '本轮计时实验只接受 SRT')
  const lines = p.next.map((c) => mark(c.text))
  return {
    id: await digest(lines),
    bundle: await digest(b),
    count: p.next.length,
    characters: lines.reduce((n, s) => n + Array.from(s).length, 0),
    touched: p.matches.filter((r) => r.kind !== 'exact').length,
    track: await digest(p.next),
  }
}
export function pairProblem(a: Meta, b: Meta): string {
  const ratio = (x: number, y: number) => Math.min(x, y) / Math.max(x, y, 1)
  if (a.id === b.id) return '两个片段的新版原文相同'
  if (ratio(a.count, b.count) < 0.8) return '两个片段的条数相差过大'
  if (ratio(a.characters, b.characters) < 0.75) return '两个片段的正文长度相差过大'
  if (Math.abs(a.touched / a.count - b.touched / b.count) > 0.1 + 1e-9)
    return '两段待核比例相差超过 10 个百分点'
  return ''
}
export async function makePacket(
  pairs: Pair[],
  participants: number,
  practice = false,
  nonce = randomCode(),
): Promise<Packet> {
  ensure(integer(participants, 1, 20) && integer(pairs.length, 1, 30), '项目或参与者数量无效')
  const projects: ProjectMeta[] = []
  for (const { A, B, genre } of pairs) {
    ensure(genres.includes(genre), '项目类别无效')
    const [a, b] = await Promise.all([describe(A), describe(B)])
    const problem = pairProblem(a, b)
    ensure(!problem, problem)
    projects.push({ A: a, B: b, genre })
  }
  const data = {
    format: studyVersion,
    version: productVersion,
    participants,
    practice,
    nonce,
    projects,
  } as const
  const plan = { ...data, id: await digest(data) }
  await validatePlan(plan)
  if (!practice) {
    const overlap = overlapProblem(pairs)
    ensure(!overlap, overlap)
  }
  return { plan, pairs }
}
export async function validatePlan(plan: Plan) {
  ensure(
    plan?.format === studyVersion && [productVersion, ...legacyVersions].includes(plan.version),
    '实验版本不符',
  )
  const { format, version, participants, practice, nonce, projects, id } = plan
  ensure(
    integer(participants, 1, 20) &&
      typeof practice === 'boolean' &&
      typeof nonce === 'string' &&
      /^[0-9a-f]{32}$/.test(nonce),
    '实验编号或参与者数无效',
  )
  ensure(Array.isArray(projects) && integer(projects.length, 1, 30), '实验项目数无效')
  ensure(
    id === (await digest({ format, version, participants, practice, nonce, projects })),
    '方案内容与登记编号不一致',
  )
  const clips = new Set<string>()
  for (const p of projects) {
    ensure(p && genres.includes(p.genre), '项目类别不符')
    for (const clip of [p.A, p.B]) {
      ensure(
        clip &&
          /^[0-9a-f]{64}$/.test(clip.id) &&
          /^[0-9a-f]{64}$/.test(clip.track) &&
          /^[0-9a-f]{64}$/.test(clip.bundle) &&
          integer(clip.count, 1, 12000) &&
          integer(clip.characters, 1, 24000000) &&
          integer(clip.touched, 0, clip.count),
        '片段指标不完整',
      )
      ensure(!clips.has(clip.id), '发现重复片段，请使用不同内容')
      clips.add(clip.id)
    }
    const issue = pairProblem(p.A, p.B)
    ensure(!issue, issue)
  }
}
export async function validatePacket(data: Packet) {
  await validatePlan(data.plan)
  ensure(
    data.plan.version === productVersion,
    '请用与登记方案相同版本的工作台和计时工具执行实验。已完成的旧版数据仍可在汇总页读取。',
  )
  const p = await makePacket(data.pairs, data.plan.participants, data.plan.practice, data.plan.nonce)
  ensure(p.plan.id === data.plan.id, '素材与方案不一致')
  return p
}

// One random seed per study. Across people and projects, alternate the order
// and independently rotate the tool assigned to A. No participant sees a clip twice.
export function assign(plan: Plan, person: number, project: number, round: 1 | 2): Assignment {
  ensure(
    integer(person, 1, plan.participants) &&
      integer(project, 1, plan.projects.length) &&
      [1, 2].includes(round),
    '任务编号无效',
  )
  const seed = parseInt(plan.nonce.slice(0, 2), 16)
  const index = (seed + person + project + round - 1) % 2
  // Before 0.6 the person term cancelled out for the clip seen first.
  // Retain old assignments when loading previously completed studies.
  if (!legacyVersions.includes(plan.version)) {
    const clip =
      ((seed >> 1) + Math.floor((person - 1) / 2) + Math.floor((project - 1) / 2) + round - 1) % 2
    return { person, project, round, method: tools[index], clip: clip === 0 ? 'A' : 'B' }
  }
  const aMethod = ((seed >> 1) + person + Math.floor((project - 1) / 2)) % 2
  return { person, project, round, method: tools[index], clip: index === aMethod ? 'A' : 'B' }
}
export function normalizedOutput(raw: string, source: Cue[]) {
  const target = readSrt(raw, '提交的译文')
  ensure(target.length === source.length, '成品条数与新版不一致，计时继续')
  ensure(!target.every((c, i) => c.text === source[i].text), '成品与新版原文完全一致，请核对文件')
  target.forEach((t, i) =>
    ensure(
      t.from === source[i].from && t.to === source[i].to,
      `第 ${i + 1} 条时间码不一致，请修正后再交付`,
    ),
  )
  return writeSrt(target)
}
export async function makeBlind(key: string, source: string, output: string): Promise<Blind> {
  ensure(typeof key === 'string' && /^[0-9a-f]{32}$/.test(key), '盲审编号无效')
  const cues = readSrt(source)
  return { type: 'blind', key, source: writeSrt(cues), target: normalizedOutput(output, cues) }
}
export async function grade(blind: Blind, reviewer: number, issues: Fault[]): Promise<Review> {
  ensure(integer(reviewer, 1, 999), '审校编号无效')
  const { source, target, key } = await makeBlind(blind.key, blind.source, blind.target)
  const cues = readSrt(source)
  validateIssues(issues, cues.length)
  return {
    type: 'review',
    key,
    reviewer,
    inspected: cues.length,
    output: await digest(target),
    track: await digest(cues),
    issues,
  }
}
export function validateIssues(issues: Fault[], count: number) {
  ensure(Array.isArray(issues) && issues.length <= count, '质检条数无效')
  const marked = new Set<number>()
  for (const f of issues) {
    ensure(
      f &&
        integer(f.row, 1, count) &&
        faults.includes(f.kind) &&
        typeof f.critical === 'boolean' &&
        !marked.has(f.row),
      '质检标记重复或越界',
    )
    marked.add(f.row)
  }
}

// Measures actual task time, including thought and switches to an external editor.
// A manual pause is the only way to stop the active clock.
export class TaskClock {
  origin = 0
  wall = 0
  pausedAt: number | null = null
  excluded = 0
  pauses = 0
  running = false
  start(now = performance.now(), wall = Date.now()) {
    ensure(!this.running, '计时已开始')
    this.origin = now
    this.wall = wall
    this.running = true
  }
  pause(now = performance.now()) {
    ensure(this.running && this.pausedAt === null, '无法暂停')
    this.pauses++
    this.pausedAt = now
  }
  resume(now = performance.now()) {
    ensure(this.running && this.pausedAt !== null, '计时没有暂停')
    this.excluded += now - this.pausedAt
    this.pausedAt = null
  }
  sample(now = performance.now(), wall = Date.now()): Timing {
    ensure(this.running, '尚未开始')
    const elapsedMs = Math.round(now - this.origin)
    const activeMs = Math.round((this.pausedAt ?? now) - this.origin - this.excluded)
    return {
      elapsedMs,
      activeMs,
      pauses: this.pauses,
      driftMs: Math.round(Math.abs(wall - this.wall - elapsedMs)),
    }
  }
}
