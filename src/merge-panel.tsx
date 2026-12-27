import { useState, useEffect, useMemo } from 'preact/hooks'
import {
  ChevronLeft,
  ChevronRight,
  Check,
  GitMerge,
  FileUp,
  PencilLine,
  X,
  FileCheck2,
} from 'lucide-preact'
import { diffChars } from 'diff'
import { compareReviews, bulkOffers, fingerprint, manualIssue, resolveReviews } from './merge.ts'
import type { Proposal, Preview, Revision, Selection, MergeKind } from './merge.ts'
import { restore, sessionLimit } from './session.ts'
import { readFile, indexText, statusLabel } from './presentation.ts'
import { maxText, stamp } from './srt.ts'
import type { Project } from './project.ts'

type Apply = (changes: ReturnType<typeof resolveReviews>) => void
const labels: Record<MergeKind, string> = {
  offer: '对方独改',
  draft: '对方草稿',
  conflict: '双方有改动',
  cleared: '对方清空',
  reopened: '要求重审',
  unbased: '无共同底稿',
}
const shortChoice = { local: '保留当前', peer: '采用对方', manual: '已改写' }
const reason = (e: unknown) => (e instanceof Error ? e.message : '无法读取审校项目')
async function loadRevision(file: File): Promise<Revision> {
  const raw = await readFile(file, sessionLimit, true)
  const { project } = restore(raw.replace(/^\uFEFF/, ''))
  return { project, digest: await fingerprint(raw) }
}
function FileSlot({
  name,
  file,
  set,
  busy,
  optional = false,
}: {
  name: string
  file?: File
  set: (file?: File) => void
  busy: boolean
  optional?: boolean
}) {
  return (
    <div class="merge-file">
      <label class="file">
        {file ? <FileCheck2 /> : <FileUp />}
        <span>
          <b>
            {name}
            {optional && <small>选填</small>}
          </b>
          <span class="clip" title={file?.name}>
            {file?.name ?? '选择 .cuepatch.json 文件'}
          </span>
        </span>
        <input
          type="file"
          accept=".json"
          aria-label={name}
          disabled={busy}
          onChange={(e) => {
            const selected = e.currentTarget.files?.[0]
            if (selected) set(selected)
            e.currentTarget.value = ''
          }}
        />
      </label>
      {file && (
        <button class="icon" aria-label={'移除' + name} disabled={busy} onClick={() => set()}>
          <X />
        </button>
      )}
    </div>
  )
}

export function MergePanel({
  p,
  apply,
  mark,
  saveFile,
}: {
  p: Project
  apply: Apply
  mark: (dirty: boolean) => void
  saveFile: () => void
}) {
  const [base, setBase] = useState<File>()
  const [peer, setPeer] = useState<File>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [plan, setPlan] = useState<Preview>()
  async function compare() {
    if (!peer || busy) return
    setBusy(true)
    setError('')
    let at = '对方项目'
    try {
      // Sequential loads keep the peaks of the two parses apart.
      const theirs = await loadRevision(peer)
      at = '共同底稿'
      const original = base ? await loadRevision(base) : undefined
      at = ''
      setPlan(compareReviews(p, theirs, original))
    } catch (e) {
      setError((at ? at + ' · ' : '') + reason(e))
    } finally {
      setBusy(false)
    }
  }
  if (plan)
    return (
      <Resolver
        current={p}
        plan={plan}
        apply={apply}
        mark={mark}
        peerName={peer!.name}
        baseName={base?.name}
        back={() => setPlan(undefined)}
      />
    )
  return (
    <div class="dialog-body merge-intro">
      <div class="line">
        <b>当前稿</b>
        <span class="clip">
          {p.files[2].name} · {p.next.length} 条
        </span>
        <button class="short" onClick={saveFile}>
          保存当前稿
        </button>
      </div>
      <p class="subtle">选择同一项目的审校副本。当前未保存的修改也会参与比较。应用前可以逐条预览。</p>
      <FileSlot
        name="对方项目"
        file={peer}
        set={(file) => {
          setPeer(file)
          setError('')
        }}
        busy={busy}
      />
      <FileSlot
        name="共同底稿"
        optional
        file={base}
        set={(file) => {
          setBase(file)
          setError('')
        }}
        busy={busy}
      />
      <p class="subtle">
        共同底稿是双方开始修改前保存的同一份项目。只有确认选对底稿时，才建议批量选择对方独改的译文。没有底稿时，每处正文差异都要手选。
      </p>
      <p class="notice">
        只带入译文，继续使用当前质检规则。对方的确认、旧句选择和质检说明不会转入。采用的译文须在本机复核。
      </p>
      {error && (
        <p class="error" role="alert">
          {error}
        </p>
      )}
      <button class="primary wide" disabled={!peer || busy} onClick={compare}>
        <GitMerge />
        {busy ? '正在核对…' : '比较审校稿'}
      </button>
    </div>
  )
}
function compareText(item: Proposal) {
  const a = item.local.text,
    b = item.peer.text
  const diff = diffChars(a, b, { maxEditLength: 180 })
  return {
    local: !a
      ? '（空白）'
      : !diff
        ? a
        : diff
            .filter((d) => !d.added)
            .map((d, k) => (d.removed ? <mark key={k}>{d.value}</mark> : d.value)),
    peer: !b
      ? '（清空译文）'
      : !diff
        ? b
        : diff
            .filter((d) => !d.removed)
            .map((d, k) => (d.added ? <mark key={k}>{d.value}</mark> : d.value)),
  }
}
type Tab = 'all' | 'unresolved' | 'conflict'
function Resolver({
  current,
  plan,
  apply,
  mark,
  back,
  peerName,
  baseName,
}: {
  current: Project
  plan: Preview
  peerName: string
  baseName?: string
  apply: Apply
  mark: (dirty: boolean) => void
  back: () => void
}) {
  const { local: p, proposals: rows } = plan
  const [choices, setChoices] = useState(new Map<number, Selection>())
  const [active, setActive] = useState(rows.find((r) => r.kind !== 'offer')?.i ?? rows[0]?.i ?? -1)
  const [tab, setTab] = useState<Tab>('all')
  const [editing, setEditing] = useState<string>()
  const [error, setError] = useState('')
  const busy = editing !== undefined
  const dirty = busy || choices.size > 0
  useEffect(() => {
    mark(dirty)
    return () => mark(false)
  }, [dirty, mark])
  const counts = useMemo(() => {
    const actionable = rows.filter((r) => r.kind === 'offer' && !choices.has(r.i)).length
    const imported = Array.from(choices.values()).filter((c) => c.side !== 'local').length
    return {
      actionable,
      imported,
      unresolved: rows.length - choices.size,
      conflict: rows.filter((r) => r.conflict).length,
    }
  }, [rows, choices])
  const visible = useMemo(
    () =>
      rows.filter((r) =>
        tab === 'unresolved' ? !choices.has(r.i) : tab === 'conflict' ? r.conflict : true,
      ),
    [tab, rows, choices],
  )
  const idx = Math.max(
    0,
    visible.findIndex((v) => v.i === active),
  )
  const item = visible[idx]
  const diff = useMemo(() => (item ? compareText(item) : undefined), [item])
  const sel = item && choices.get(item.i)
  const cue = item && p.next[item.i]
  const manualError = busy && item ? manualIssue(plan, item.i, editing) : ''
  const offset = Math.max(0, Math.min(visible.length - 8, idx - 3))
  function move(index: number) {
    if (busy || !visible[index]) return
    setActive(visible[index].i)
    setError('')
  }
  function next(nextChoices: Map<number, Selection>) {
    setEditing(undefined)
    setChoices(nextChoices)
    setError('')
    const rest = visible
      .slice(idx)
      .concat(visible.slice(0, idx))
      .find((r) => !nextChoices.has(r.i))
    if (rest) setActive(rest.i)
    else if (tab !== 'all') setTab('all')
  }
  function choose(choice: Selection) {
    if (item) next(new Map(choices).set(item.i, choice))
  }
  function reset() {
    if (!dirty || confirm('放弃本次未应用的选择，返回选文件？')) back()
  }
  function commit() {
    try {
      apply(resolveReviews(current, plan, choices))
    } catch (e) {
      setError(reason(e))
    }
  }
  return (
    <div class="dialog-body merge-preview">
      <div class="line merge-title">
        <div>
          <b>{rows.length} 处需取舍</b>
          <span>
            仅当前改动 {plan.keptLocal} · 正文相同 {plan.sameText}
          </span>
        </div>
        <button class="short" onClick={reset}>
          重新选文件
        </button>
      </div>
      {!plan.base && <p class="notice">没有共同底稿，无法判断谁先修改。每处正文差异都需逐条选择。</p>}
      {plan.differentQuality && (
        <p class="notice">双方质检设置不同。应用时保留当前设置并重新计算提醒。</p>
      )}
      <details class="merge-source">
        <summary>
          对方稿 <bdi>{peerName}</bdi>
          {baseName && (
            <>
              {' '}
              · 底稿 <bdi>{baseName}</bdi>
            </>
          )}
        </summary>
        <p>
          对方项目 <code>{plan.peer}</code>
        </p>
        {plan.base && (
          <p>
            共同底稿 <code>{plan.base}</code>
          </p>
        )}
        <p>SHA-256 仅用来核对文件，不能证明作者或底稿关系。下列同文条目沿用当前状态、来源和质检说明。</p>
        <div class="merge-indices">
          同文但状态、说明或来源不同的 {plan.metadataRows.length} 条　
          {plan.metadataRows.map(indexText).join('、') || '无'}
        </div>
        {plan.localRows.length > 0 && (
          <div class="merge-indices">只有当前稿修改　{plan.localRows.map(indexText).join('、')}</div>
        )}
      </details>
      {rows.length > 0 && (
        <>
          {counts.actionable > 0 && (
            <div class="merge-bulk">
              <span>对方已确认且仅对方修改</span>
              <button
                disabled={busy}
                class="short"
                onClick={() => next(bulkOffers(plan, choices, 'peer'))}
              >
                选中 {counts.actionable} 条独改
              </button>
              <button
                disabled={busy}
                class="short ghost"
                onClick={() => next(bulkOffers(plan, choices, 'local'))}
              >
                独改项保留当前
              </button>
            </div>
          )}
          <div class="merge-grid">
            <nav aria-label="审校差异导航" class="merge-nav">
              <select
                disabled={busy}
                aria-label="筛选审校差异"
                value={tab}
                onChange={(e) => {
                  setTab(e.currentTarget.value as Tab)
                  setActive(-1)
                }}
              >
                <option value="all">所有差异 · {rows.length}</option>
                <option value="unresolved">未选择 · {counts.unresolved}</option>
                <option value="conflict">冲突与重审 · {counts.conflict}</option>
              </select>
              <div class="merge-list">
                {visible.slice(offset, offset + 8).map((r, k) => {
                  const picked = choices.get(r.i)
                  return (
                    <button
                      key={r.i}
                      disabled={busy}
                      aria-label={'审校差异 ' + (r.i + 1)}
                      aria-current={item?.i === r.i ? 'true' : undefined}
                      onClick={() => move(offset + k)}
                    >
                      <span class="mono">{indexText(r.i)}</span>
                      <span class={picked ? 'picked' : r.conflict ? 'attention' : ''}>
                        {picked?.side === 'peer' && r.kind === 'reopened'
                          ? '重审当前稿'
                          : picked
                            ? shortChoice[picked.side]
                            : labels[r.kind]}
                      </span>
                    </button>
                  )
                })}
              </div>
              <div class="line">
                <button
                  class="icon"
                  aria-label="上条差异"
                  disabled={busy || idx <= 0}
                  onClick={() => move(idx - 1)}
                >
                  <ChevronLeft />
                </button>
                <small>
                  {item ? idx + 1 : 0} / {visible.length}
                </small>
                <button
                  class="icon"
                  aria-label="下条差异"
                  disabled={busy || idx + 1 >= visible.length}
                  onClick={() => move(idx + 1)}
                >
                  <ChevronRight />
                </button>
              </div>
            </nav>
            {item ? (
              <section class="merge-detail" key={item.i} aria-label={'第 ' + (item.i + 1) + ' 条差异'}>
                <div class="line">
                  <b class="mono">{indexText(item.i)}</b>
                  <small class="mono">
                    {stamp(cue.from)} – {stamp(cue.to)}
                  </small>
                  <b class={item.conflict ? 'attention' : ''}>{labels[item.kind]}</b>
                </div>
                <p dir="auto" class="merge-cue">
                  {cue.text}
                </p>
                {p.vtt?.rows[item.i].voices.length ? (
                  <small>新版角色 {p.vtt.rows[item.i].voices.join(' / ')}</small>
                ) : null}
                {item.base && (
                  <div class="merge-original">
                    <small>共同底稿</small>
                    <p dir="auto">{item.base.text || '（空白）'}</p>
                  </div>
                )}
                {(['local', 'peer'] as const).map((side) => (
                  <div
                    key={side}
                    class={'merge-side merge-' + side + (sel?.side === side ? ' selected' : '')}
                  >
                    <div class="line">
                      <b>
                        {side === 'local' ? '当前稿' : '对方稿'} · {statusLabel[item[side].status]}
                      </b>
                      <button
                        class="short"
                        aria-pressed={sel?.side === side}
                        disabled={busy || (side === 'peer' && !!item.issue)}
                        onClick={() => choose({ side })}
                      >
                        {sel?.side === side && <Check />}
                        {side === 'local'
                          ? '保留当前'
                          : item.kind === 'reopened'
                            ? '重审当前稿'
                            : item.peer.text
                              ? '采用对方'
                              : '清空并重审'}
                      </button>
                    </div>
                    <p dir="auto">{diff?.[side]}</p>
                  </div>
                ))}
                {item.kind === 'reopened' && (
                  <p class="subtle">对方将此条改回待审。选择重审会保留当前译文和手选参考。</p>
                )}
                {item.issue && (
                  <p role="alert" class="error">
                    {item.issue}。可保留当前稿或手动改写。
                  </p>
                )}
                {busy ? (
                  <div class="merge-compose">
                    <textarea
                      aria-label="合并后的译文"
                      dir="auto"
                      value={editing}
                      maxLength={maxText}
                      onInput={(e) => setEditing(e.currentTarget.value)}
                    />
                    {manualError && (
                      <p role="alert" class="error">
                        {manualError}
                      </p>
                    )}
                    <div class="line">
                      <button class="short" onClick={() => setEditing(undefined)}>
                        取消改写
                      </button>
                      <button
                        class="primary short"
                        disabled={!!manualError}
                        onClick={() =>
                          choose(
                            editing.trim() === item.local.text
                              ? { side: 'local' }
                              : { side: 'manual', text: editing.trim() },
                          )
                        }
                      >
                        记下改写
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    {sel?.side === 'manual' && (
                      <div class="merge-original">
                        <small>手动改写</small>
                        <p dir="auto">{sel.text}</p>
                      </div>
                    )}
                    <div class="line">
                      <button
                        class="short ghost"
                        onClick={() =>
                          setEditing(
                            sel?.side === 'manual' ? sel.text : item.local.text || item.peer.text,
                          )
                        }
                      >
                        <PencilLine />
                        手动改写
                      </button>
                      {sel && (
                        <button
                          class="short ghost"
                          onClick={() => {
                            const next = new Map(choices)
                            next.delete(item.i)
                            setChoices(next)
                            setError('')
                          }}
                        >
                          撤回选择
                        </button>
                      )}
                    </div>
                  </>
                )}
              </section>
            ) : (
              <p class="subtle">当前筛选下没有差异。</p>
            )}
          </div>
          {error && (
            <p role="alert" class="error">
              {error}
            </p>
          )}
          <div class="merge-foot">
            <span aria-live="polite">
              <b>还需选择 {counts.unresolved} 条</b>
              <small>应用后进入待复核，可整批撤销。</small>
            </span>
            <button
              class="primary"
              disabled={busy || counts.unresolved > 0 || counts.imported === 0}
              onClick={commit}
            >
              <GitMerge />
              应用 {counts.imported} 条修改
            </button>
          </div>
          {!counts.imported && !counts.unresolved && (
            <p class="subtle">已全部保留当前稿，无须应用。可关闭窗口。</p>
          )}
        </>
      )}
      {!rows.length && <p class="subtle">对方没有需要带入的正文修改。当前项目保持原样。</p>}
    </div>
  )
}
