import type { Decision, Project } from './project.ts'
import { textError } from './srt.ts'
import { vttProblem } from './vtt.ts'
import { exceptionDecision } from './quality.ts'

// The fingerprint identifies the selected file for later reconciliation.
// It does not establish authorship or prove that this is a common ancestor.
export interface ReviewOrigin {
  peer: string
  base?: string
  choice: 'peer' | 'manual' | 'reopen'
  conflict: boolean
  revised?: true
}
export interface Revision {
  project: Project
  digest: string
}
export async function fingerprint(data: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(data))
  return Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('')
}
function digestOk(value: unknown) {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
}
export function parseOrigin(value: unknown): ReviewOrigin {
  const v = value as ReviewOrigin
  if (
    !v ||
    typeof v !== 'object' ||
    Array.isArray(v) ||
    !digestOk(v.peer) ||
    (v.base !== undefined && !digestOk(v.base)) ||
    !['peer', 'manual', 'reopen'].includes(v.choice) ||
    (v.choice === 'reopen' && (!v.base || !v.conflict)) ||
    typeof v.conflict !== 'boolean' ||
    (!v.base && !v.conflict) ||
    (v.revised !== undefined && v.revised !== true)
  )
    throw new Error('审校合并来源无效')
  return {
    peer: v.peer,
    ...(v.base ? { base: v.base } : {}),
    choice: v.choice,
    conflict: v.conflict,
    ...(v.revised ? { revised: true } : {}),
  }
}
function settings(p: Project) {
  const c = p.options.calibration
  return JSON.stringify([
    p.options.line,
    p.reviewAll,
    c?.mode,
    c?.tolerance,
    c?.start?.source,
    c?.start?.translation,
    c?.end?.source,
    c?.end?.translation,
  ])
}
function compatible(local: Project, revision: Revision, label: string) {
  const other = revision.project
  if (!digestOk(revision.digest)) throw new Error(label + '的文件指纹无效')
  for (const [i, name] of ['旧版原文', '旧版译文', '新版原文'].entries()) {
    if (local.files[i].raw !== other.files[i].raw || local.formats[i] !== other.formats[i])
      throw new Error(label + '的' + name + '与当前项目不同，请使用同一份原始项目的副本')
  }
  if (settings(other) !== settings(local) || local.decisions.length !== other.decisions.length)
    throw new Error(label + '的取行、校准或逐条复核设置与当前项目不同')
}
function state(d: Decision) {
  return JSON.stringify([
    d.status,
    d.picked,
    d.pickedThrough,
    d.grouped,
    d.origin,
    d.exceptions && Object.entries(d.exceptions).sort(([a], [b]) => a.localeCompare(b)),
  ])
}
export type MergeKind = 'offer' | 'draft' | 'conflict' | 'cleared' | 'reopened' | 'unbased'
export interface Proposal {
  i: number
  local: Decision
  peer: Decision
  base?: Decision
  kind: MergeKind
  conflict: boolean
  issue: string
}
export interface Preview {
  local: Project
  peer: string
  base?: string
  proposals: Proposal[]
  keptLocal: number
  localRows: number[]
  sameText: number
  metadataRows: number[]
  differentQuality: boolean
}
export type Selection = { side: 'local' | 'peer' } | { side: 'manual'; text: string }

// All rows are fixed by the same three raw inputs. The shared file is
// explicit. Without it there is no safe way to infer which side changed.
export function compareReviews(local: Project, peer: Revision, base?: Revision): Preview {
  compatible(local, peer, '对方项目')
  if (base) compatible(local, base, '共同底稿')
  let sameText = 0
  const localRows: number[] = []
  const metadataRows: number[] = [],
    proposals: Proposal[] = []
  for (const [i, ours] of local.decisions.entries()) {
    const theirs = peer.project.decisions[i]
    const original = base?.project.decisions[i]
    const reopen =
      original &&
      original.status !== 'pending' &&
      theirs.status === 'pending' &&
      original.text === theirs.text &&
      ours.status !== 'pending'
    if (ours.text === theirs.text && !reopen) {
      sameText++
      if (state(ours) !== state(theirs)) metadataRows.push(i)
      continue
    }
    if (original && theirs.text === original.text && !reopen) {
      localRows.push(i)
      continue
    }
    const changedHere = !original || ours.text !== original.text || state(ours) !== state(original)
    const issue = theirs.text
      ? textError(theirs.text) || vttProblem(local.vtt?.rows[i], theirs.text)
      : ''
    const kind: MergeKind = !original
      ? 'unbased'
      : reopen
        ? 'reopened'
        : !theirs.text
          ? 'cleared'
          : changedHere
            ? 'conflict'
            : theirs.status !== 'approved' || issue
              ? 'draft'
              : 'offer'
    proposals.push({
      i,
      local: ours,
      peer: theirs,
      base: original,
      kind,
      issue,
      conflict: changedHere || kind === 'cleared' || kind === 'reopened',
    })
  }
  return {
    local,
    peer: peer.digest,
    base: base?.digest,
    proposals,
    keptLocal: localRows.length,
    localRows,
    sameText,
    metadataRows,
    differentQuality: JSON.stringify(local.quality) !== JSON.stringify(peer.project.quality),
  }
}

export function bulkOffers(plan: Preview, selected: Map<number, Selection>, side: 'local' | 'peer') {
  const copy = new Map(selected)
  for (const proposal of plan.proposals) {
    if (proposal.kind === 'offer' && !copy.has(proposal.i)) copy.set(proposal.i, { side })
  }
  return copy
}
export function manualIssue(plan: Preview, row: number, text: string) {
  return textError(text) || vttProblem(plan.local.vtt?.rows[row], text)
}
// Plans are immutable snapshots of the currently open Preact project.
// Validate the full transaction before mutating a single local decision.
export function resolveReviews(local: Project, plan: Preview, selected: Map<number, Selection>) {
  if (local !== plan.local) throw new Error('当前项目有变化，请重新比较')
  if (selected.size !== plan.proposals.length) throw new Error('请先逐条处理剩余差异')
  const changes: { i: number; before: Decision; after: Decision; typing: false }[] = []
  for (const item of plan.proposals) {
    const { i } = item
    const choice = selected.get(i)
    if (!choice || !['local', 'peer', 'manual'].includes(choice.side))
      throw new Error('缺少第 ' + (i + 1) + ' 条的取舍')
    if (local.decisions[i] !== item.local) throw new Error('当前译文已变化，请重新比较')
    if (choice.side === 'local') continue
    const reopen = choice.side === 'peer' && item.kind === 'reopened'
    const text =
      choice.side === 'manual' ? choice.text.trim() : reopen ? item.local.text : item.peer.text
    const err = choice.side === 'manual' ? manualIssue(plan, i, text) : item.issue
    if (err) throw new Error('第 ' + (i + 1) + ' 条 · ' + err)
    if (choice.side === 'manual' && text === item.local.text) continue
    const origin = parseOrigin({
      peer: plan.peer,
      base: plan.base,
      choice: reopen ? 'reopen' : choice.side,
      conflict: item.conflict,
    })
    // A request to recheck the line never overwrites the local wording,
    // even if the peer returned the opening snapshot unchanged.
    const after: Decision = { ...(reopen ? item.local : {}), text, status: 'pending', origin }
    delete after.grouped
    changes.push({ i, before: item.local, after, typing: false })
  }
  const edited = new Set(changes.filter((c) => c.before.text !== c.after.text).map((c) => c.i))
  for (const c of changes) {
    if (c.after.exceptions?.numbers && (edited.has(c.i - 1) || edited.has(c.i + 1)))
      c.after = exceptionDecision(c.after, 'numbers')
  }
  return changes
}
