import type { Plan, Run, Review, Method } from './protocol.ts'
import { assign, ensure, genres, integer, validateIssues, validatePlan } from './protocol.ts'

export function median(xs: number[]) {
  ensure(xs.length, '没有足够的数据')
  const data = xs.slice().sort((a, b) => a - b)
  const half = Math.floor(data.length / 2)
  return data.length % 2 ? data[half] : (data[half - 1] + data[half]) / 2
}
const center = (xs: number[]) => (xs.length ? median(xs) : null)
const code = (n: number) => typeof n === 'number' && Number.isSafeInteger(n)
interface Measure {
  runs: number
  cues: number
  faulty: number
  critical: number
  pauses: number
  attempts: number
  audited: number
  lookupCount: number
  lookupSamples: number
  corrections: number
  correctionSamples: number
}
const measure = (): Measure => ({
  runs: 0,
  cues: 0,
  faulty: 0,
  critical: 0,
  pauses: 0,
  attempts: 0,
  audited: 0,
  lookupCount: 0,
  lookupSamples: 0,
  corrections: 0,
  correctionSamples: 0,
})
interface PairValue {
  person: number
  project: number
  first: Method
  usual: number
  cuepatch: number
  saving: number
}

export async function analyze(plan: Plan, runs: Run[], reviews: Review[]) {
  await validatePlan(plan)
  const total = plan.participants * plan.projects.length
  ensure(runs.length <= total * 2 && reviews.length <= total * 2, '记录数量超过登记任务数')
  const slots = new Map<string, Run>()
  const keys = new Map<string, Run>()
  const grades = new Map<string, Review>()
  const blockers: string[] = []
  const measures = { usual: measure(), cuepatch: measure() }
  if (plan.practice) blockers.push('练习永远不进入正式结论')
  if (plan.participants < 3) blockers.push('登记译者不足 3 人')
  if (plan.projects.length < 5) blockers.push('登记独立项目不足 5 个')
  if (!genres.every((g) => plan.projects.some((p) => p.genre === g)))
    blockers.push('需同时覆盖课程、访谈、短片')
  for (const r of runs) {
    ensure(r?.type === 'timing' && r.study === plan.id, '出现其他方案或类型的计时文件')
    const a = assign(plan, r.person, r.project, r.round)
    ensure(a.method === r.method && a.clip === r.clip, '工具或素材分配与方案不一致')
    const meta = plan.projects[r.project - 1][r.clip]
    ensure(
      integer(r.activeMs, 1, 172800000) &&
        integer(r.elapsedMs, r.activeMs, 172800000) &&
        integer(r.pauses, 0, 10000) &&
        (r.pauses > 0 || r.elapsedMs === r.activeMs) &&
        code(r.driftMs) &&
        r.driftMs >= 0 &&
        integer(r.attempts, 1, 10000),
      '时间、暂停或提交次数无效',
    )
    ensure(
      (r.lookups === null || integer(r.lookups, 0, 100000)) &&
        (r.corrected === null || integer(r.corrected, 0, meta.count)),
      '附加计数越界',
    )
    const slot = [r.person, r.project, r.method].join(':')
    ensure(
      !slots.has(slot) &&
        typeof r.key === 'string' &&
        /^[a-f0-9]{32}$/.test(r.key) &&
        typeof r.output === 'string' &&
        /^[a-f0-9]{64}$/.test(r.output) &&
        !keys.has(r.key),
      '重复或无效的计时任务',
    )
    slots.set(slot, r)
    keys.set(r.key, r)
    const stats = measures[r.method]
    stats.runs++
    stats.pauses += r.pauses
    stats.attempts += r.attempts
    if (r.lookups !== null) {
      stats.lookupCount += r.lookups
      stats.lookupSamples++
    }
    if (r.corrected !== null) {
      stats.corrections += r.corrected
      stats.correctionSamples++
    }
  }
  if (runs.some((r) => r.driftMs > 3000)) blockers.push('计时期间系统时钟发生异常，需要核查')
  for (const g of reviews) {
    ensure(
      g?.type === 'review' && integer(g.reviewer, 1, 999) && !grades.has(g.key),
      '重复或无效的盲审记录',
    )
    const r = keys.get(g.key)
    ensure(r && r.output === g.output, '盲审和计时文件不对应')
    const meta = plan.projects[r.project - 1][r.clip]
    ensure(g.track === meta.track && g.inspected === meta.count, '盲审素材或条数不对应')
    validateIssues(g.issues, meta.count)
    grades.set(g.key, g)
    const m = measures[r.method]
    m.cues += g.inspected
    m.faulty += g.issues.length
    m.critical += g.issues.filter((i) => i.critical).length
    m.audited++
  }
  const completed: PairValue[] = [],
    people: { person: number; pairs: number; saving: number | null }[] = []
  const missing: string[] = []
  for (let person = 1; person <= plan.participants; person++) {
    const savings: number[] = []
    for (let project = 1; project <= plan.projects.length; project++) {
      const get = (k: Method) => slots.get([person, project, k].join(':'))
      const u = get('usual'),
        c = get('cuepatch')
      if (!u || !c) {
        missing.push(`P${person} · 项目 ${project} · 缺${!u && !c ? '两轮' : !u ? '常规轮' : '译轨轮'}`)
        continue
      }
      const seconds = (r: Run) => r.activeMs / 10 / plan.projects[project - 1][r.clip].count
      const usual = seconds(u),
        cuepatch = seconds(c),
        // Cross-multiply integer milliseconds and counts before division.
        // The largest product is well below Number.MAX_SAFE_INTEGER.
        saving =
          1 -
          (c.activeMs * plan.projects[project - 1][u.clip].count) /
            (u.activeMs * plan.projects[project - 1][c.clip].count)
      completed.push({
        person,
        project,
        usual,
        cuepatch,
        saving,
        first: u.round === 1 ? 'usual' : 'cuepatch',
      })
      savings.push(saving)
    }
    people.push({ person, pairs: savings.length, saving: center(savings) })
  }
  if (missing.length) blockers.push('缺少 ' + missing.length + ' 组完整配对')
  if (grades.size < 2 * total) blockers.push('还缺 ' + (total * 2 - grades.size) + ' 份独立盲审')
  const saving = center(people.flatMap((p) => (p.saving === null ? [] : [p.saving])))
  const { usual: u, cuepatch: c } = measures
  const quality =
    u.cues && c.cues ? c.faulty * u.cues <= u.faulty * c.cues && c.critical <= u.critical : null
  const verdict =
    blockers.length || saving === null || quality === null
      ? '证据不足'
      : saving + Number.EPSILON >= 0.25 && quality
        ? '样本达到描述性门槛'
        : '样本未达到门槛'
  const byFirst = (first: Method) =>
    center(completed.filter((p) => p.first === first).map((p) => p.saving))
  const order = { usual: byFirst('usual'), cuepatch: byFirst('cuepatch') }
  // Keep the prespecified endpoint unchanged. A secondary check gives
  // both order groups equal weight within each person on the log scale.
  const balanced = people.flatMap(({ person }) => {
    const subset = completed.filter((p) => p.person === person)
    const byOrder = (method: Method) =>
      center(subset.filter((p) => p.first === method).map((p) => Math.log(p.cuepatch / p.usual)))
    const a = byOrder('usual'),
      b = byOrder('cuepatch')
    if (a === null || b === null) return []
    const effect = -Math.expm1((a + b) / 2)
    return [Math.abs(effect) < Number.EPSILON ? 0 : effect]
  })
  const balancedSaving = center(balanced)
  const reversal = order.usual !== null && order.cuepatch !== null && order.usual * order.cuepatch < 0
  const thresholdSplit =
    saving !== null &&
    balancedSaving !== null &&
    saving + Number.EPSILON >= 0.25 !== balancedSaving + Number.EPSILON >= 0.25
  const warning = reversal
    ? '两种先后顺序下，时间差的方向相反。请检查练习和顺序影响，不能仅凭主指标认定工具提速。'
    : thresholdSplit
      ? '按两种顺序等权计算后，降幅位于 25% 门槛的另一侧。请检查结果对先后顺序的依赖。'
      : ''
  return {
    format: 'cuepair-summary/1',
    study: plan.id,
    practice: plan.practice,
    verdict,
    blockers,
    total,
    pairs: completed.length,
    reviewed: grades.size,
    saving,
    quality,
    measures,
    people,
    missing,
    completed,
    projects: plan.projects.map((p, i) => ({
      project: i + 1,
      genre: p.genre,
      saving: center(completed.filter((r) => r.project === i + 1).map((r) => r.saving)),
    })),
    order,
    sensitivity: { balancedSaving, people: balanced.length, reversal, thresholdSplit, warning },
  }
}
