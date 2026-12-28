import { render } from 'preact'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { diffChars, diffWordsWithSpace } from 'diff'
import {
  FolderOpen,
  Save,
  Download,
  CircleHelp,
  ChevronDown,
  ChevronUp,
  ChevronsRight,
  Clock3,
  MoveRight,
  Check,
  Search,
  CornerDownRight,
  Undo2,
  Redo2,
  List,
  ShieldCheck,
  CheckCheck,
  ClipboardCheck,
  ArrowRight,
  X,
  TextQuote,
  Languages,
  ChevronRight,
} from 'lucide-preact'
import { approve, openProject, selectedRows } from './project.ts'
import { useReferences, referenceLabel } from './references.tsx'
import type { Project, Decision, Files } from './project.ts'
import { save, tally } from './session.ts'
import { stamp, maxText, textError } from './srt.ts'
import { vttProblem, vttTemplate } from './vtt.ts'
import { statusLabel, indexText, hints, labels, nextPending, download } from './presentation.ts'
import { Dialog, ImportPanel, ExportPanel, Library, Help } from './dialogs.tsx'
import { Navigator, Timeline } from './navigation.tsx'
import { repeatGroups } from './repeats.ts'
import type { RepeatGroup } from './repeats.ts'
import { QualityPanel } from './quality-panel.tsx'
import { MergePanel } from './merge-panel.tsx'
import {
  exceptionDecision,
  textMetrics,
  reconfigure,
  adjacentRevocations,
  createInspector,
} from './quality.ts'
import type { Quality, Rule } from './quality.ts'

declare const DEMO_FILES: Files
type Modal =
  'import' | 'export' | 'help' | 'unused' | 'library' | 'groups' | 'mapping' | 'quality' | 'merge'
const titles = {
  import: '导入文件',
  export: '导出',
  help: '使用指南',
  unused: '查找旧译',
  library: '查找旧译',
  groups: '同轴重复句复核',
  mapping: '旧版校准记录',
  quality: '交付质检',
  merge: '合并审校稿',
}
type Change = {
  i: number
  before: Decision
  after: Decision
  typing: boolean
  rest?: Change[]
  quality?: { before: Quality; after: Quality }
}
const first = (p: Project) =>
  Math.max(
    0,
    p.decisions.findIndex((d) => d.status === 'pending'),
  )

function Logo() {
  return (
    <div class="logo" aria-label="译轨 CuePatch">
      <svg viewBox="0 0 36 36" fill="none" aria-hidden="true">
        <path d="M5 6H31Q34 6 34 9V26Q34 29 31 29H17L10 34V29H5Q2 29 2 26V9Q2 6 5 6Z" fill="#6880ff" />
        <path d="M9 14H14M19 14H27M9 21H21" stroke="#fff" stroke-width="3" stroke-linecap="round" />
        <path d="M26 21H27" stroke="#83ffe0" stroke-width="3" stroke-linecap="round" />
      </svg>
      <b>译轨</b>
      <span>CuePatch</span>
    </div>
  )
}

function highlight(before: string, after: string) {
  // Keep a continuous excerpt intact across line breaks. Otherwise the diff
  // can pair a repeated word with its earlier occurrence in deleted context.
  const at = before.replaceAll('\n', ' ').indexOf(after.replaceAll('\n', ' '))
  if (at >= 0 && after.length && after.length < before.length) {
    const end = at + after.length
    return {
      old: (
        <>
          {at > 0 && <del>{before.slice(0, at)}</del>}
          {before.slice(at, end)}
          {end < before.length && <del>{before.slice(end)}</del>}
        </>
      ),
      next: after,
    }
  }
  const compare = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(before + after)
    ? diffChars
    : diffWordsWithSpace
  const parts = compare(before, after, { maxEditLength: 160 })
  if (!before || !parts) return { old: before, next: after }
  return {
    old: parts
      .filter((p) => !p.added)
      .map((p, i) => (p.removed ? <del key={i}>{p.value}</del> : p.value)),
    next: parts
      .filter((p) => !p.removed)
      .map((p, i) => (p.added ? <ins key={i}>{p.value}</ins> : p.value)),
  }
}

function App() {
  const [p, setP] = useState(() => openProject(DEMO_FILES))
  const [demo, setDemo] = useState(true)
  const [cursor, setCursor] = useState(() => first(p))
  const [modal, setModal] = useState<Modal | null>(null)
  const [mergeDirty, markMerge] = useState(false)
  function closeModal() {
    if (modal === 'merge' && mergeDirty && !confirm('放弃尚未应用的审校选择？当前稿不会改变。')) return
    markMerge(false)
    setModal(null)
  }
  const scan = useMemo(() => createInspector(), [p.next])
  const issues = modal === 'export' || modal === 'quality' ? scan(p) : []
  const [message, setMessage] = useState('')
  const [saved, setSaved] = useState(p.decisions)
  const [savedQuality, setSavedQuality] = useState(p.quality)
  const dirty =
    savedQuality !== p.quality ||
    p.decisions.some(
      (d, i) =>
        d.text !== saved[i]?.text ||
        d.status !== saved[i]?.status ||
        d.picked !== saved[i]?.picked ||
        d.pickedThrough !== saved[i]?.pickedThrough ||
        d.exceptions !== saved[i]?.exceptions ||
        d.origin !== saved[i]?.origin ||
        d.grouped !== saved[i]?.grouped,
    )
  const [showList, setShowList] = useState(false)
  const [session, setSession] = useState(0)
  const [composition, setComposition] = useState(false)
  const past = useRef<Change[]>([])
  const future = useRef<Change[]>([])
  const input = useRef<HTMLTextAreaElement>(null)
  const main = useRef<HTMLElement>(null)
  const cue = p.next[cursor],
    decision = p.decisions[cursor],
    match = p.matches[cursor]
  const reference = useReferences(p, cursor)
  const { oldText, oldTranslation } = reference
  const canFill =
    !!oldTranslation.trim() &&
    !reference.issue &&
    !(
      oldTranslation === decision.text &&
      decision.picked === reference.picked &&
      decision.pickedThrough === reference.through
    )
  function fillReference() {
    if (canFill) fill(oldTranslation, reference.picked, reference.through)
  }
  const comparison = useMemo(() => highlight(oldText, cue.text), [oldText, cue.text])
  const base =
    p.files[2].name
      .replace(/\.(srt|vtt)$/i, '')
      .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
      .slice(0, 120) || 'subtitle'
  const name = demo ? '灯塔值夜人' : base
  const counts = tally(p.decisions)
  const groups = useMemo(() => repeatGroups(p), [p])
  const layout = p.vtt?.rows[cursor]
  const template = layout?.tokens.length ? vttTemplate(layout) : ''
  const problem = textError(decision.text) || vttProblem(layout, decision.text)
  const previousVoices = reference.rows.flatMap((i) => p.oldVtt?.rows[i].voices ?? [])
  const { chars } = textMetrics(decision.text)
  const duration = (cue.to - cue.from) / 1000
  const pending = decision.status === 'pending'
  const changed = match.kind === 'edited'
  useEffect(() => {
    if (!message) return
    const id = setTimeout(() => setMessage(''), 3300)
    return () => clearTimeout(id)
  }, [message])
  useEffect(() => {
    document.title = (dirty ? '* ' : '') + name + ' · 译轨 CuePatch'
    if (!dirty && !mergeDirty) return
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault()
      e.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty, name, mergeDirty])
  function load(project: Project, current = first(project), isDemo = false) {
    if (dirty && !confirm('此项目有未保存的改动。放弃这些改动并打开其他项目？')) return
    setP(project)
    setCursor(current)
    setModal(null)
    setDemo(isDemo)
    setShowList(false)
    setSession((s) => s + 1)
    setSaved(project.decisions)
    setSavedQuality(project.quality)
    past.current = []
    future.current = []
    main.current!.scrollTop = 0
    setMessage(`比对完成，共 ${project.next.length} 条字幕`)
  }
  function jump(i: number) {
    if (i < 0 || i >= p.next.length) return
    setCursor(i)
    setShowList(false)
    if (past.current.length) past.current[past.current.length - 1].typing = false
    if (main.current) main.current.scrollTop = 0
  }
  function apply(i: number, d: Decision, rest: Change[] = [], back = false, quality?: Quality) {
    setP((prev) => {
      const decisions = prev.decisions.slice()
      decisions[i] = d
      for (const part of rest) decisions[part.i] = back ? part.before : part.after
      return { ...prev, decisions, quality: quality ?? prev.quality }
    })
  }
  function update(d: Decision, typing = false) {
    if (decision.origin)
      d = {
        ...d,
        origin: d.text === decision.text ? decision.origin : { ...decision.origin, revised: true },
      }
    const stack = past.current,
      last = stack.at(-1)
    const step = { i: cursor, before: decision, after: d, typing }
    const rest = adjacentRevocations(p, [step])
    if (last && last.i === cursor && typing && last.typing) {
      last.after = d
      if (rest.length) last.rest = [...(last.rest || []), ...rest]
    } else stack.push({ ...step, rest })
    if (stack.length > 200) stack.shift()
    future.current = []
    apply(cursor, d, rest)
  }
  function travel(back: boolean) {
    const step = (back ? past : future).current.pop()
    if (!step) return
    step.typing = false
    ;(back ? future : past).current.push(step)
    apply(
      step.i,
      back ? step.before : step.after,
      step.rest,
      back,
      back ? step.quality?.before : step.quality?.after,
    )
    jump(step.i)
  }
  function batch(changes: Change[], quality?: Quality) {
    const [primary, ...rest] = changes
    if (!primary) return
    rest.push(...adjacentRevocations(p, changes))
    past.current.push({
      ...primary,
      rest,
      quality: quality ? { before: p.quality, after: quality } : undefined,
    })
    if (past.current.length > 200) past.current.shift()
    future.current = []
    apply(primary.i, primary.after, rest, false, quality)
  }
  function annotate(i: number, rule: Rule, note?: string) {
    const before = p.decisions[i]
    batch([{ i, before, after: exceptionDecision(before, rule, note), typing: false }])
  }
  function applyReview(changes: Change[]) {
    if (!changes.length) return
    // A combined session may be larger than either input. Validate its
    // serialized size before applying any changes or clearing undo history.
    const decisions = p.decisions.slice()
    for (const step of [...changes, ...adjacentRevocations(p, changes)]) decisions[step.i] = step.after
    save({ ...p, decisions }, changes[0].i)
    batch(changes)
    markMerge(false)
    setModal(null)
    jump(changes[0].i)
    setMessage(`已带入 ${changes.length} 条审校修改，等待本地复核。可整批撤销。`)
    focusEditor()
  }
  function configure(q: Quality) {
    const change = reconfigure(p, q)
    if (!change.changed.length) return
    const steps = change.decisions.flatMap((after, i) =>
      i === cursor || after !== p.decisions[i]
        ? [{ i, before: p.decisions[i], after, typing: false }]
        : [],
    )
    batch(steps, change.quality)
  }
  function acceptGroup(group: RepeatGroup) {
    if (!groups.includes(group)) return
    const changes = group.rows.map((i) => ({
      i,
      before: p.decisions[i],
      after: { ...approve(group.translation), grouped: true as const },
      typing: false,
    }))
    batch(changes)
    setMessage(`已人工确认 ${changes.length} 条同轴重复句，可以整组撤销。`)
    if (group.rows.includes(cursor)) {
      const other = p.decisions.findIndex((d, i) => d.status === 'pending' && !group.rows.includes(i))
      if (other >= 0) jump(other)
    }
    if (groups.length === 1) setModal(null)
  }
  function focusEditor() {
    requestAnimationFrame(() => {
      const editor = input.current,
        pane = main.current
      if (!editor || !pane) return
      editor.focus({ preventScroll: true })
      const panel = editor.closest('.translation')!
      const area = pane.getBoundingClientRect()
      const pastBottom = panel.getBoundingClientRect().bottom - area.bottom + 6
      const beforeEditor = editor.getBoundingClientRect().top - area.top - 38
      pane.scrollTop += Math.max(0, Math.min(pastBottom, beforeEditor))
    })
  }
  function fill(text: string, picked?: number, pickedThrough?: number) {
    if (textError(text)) {
      setMessage(textError(text))
      return
    }
    if (decision.text && decision.text !== text && !confirm('用这份旧译替换当前内容？替换后可撤销。'))
      return
    update({ text, status: 'pending', picked, pickedThrough })
    setModal(null)
    focusEditor()
  }
  function review() {
    if (!pending || composition || problem) return
    const approved = approve(decision.text, decision.picked, decision.pickedThrough)
    if (approved.text === decision.text && decision.exceptions) approved.exceptions = decision.exceptions
    update(approved)
    const next = nextPending(p.decisions, cursor)
    if (next === cursor || next < 0) {
      setMessage('复核完成，可以导出译文了。')
      input.current?.blur()
    } else {
      jump(next)
      focusEditor()
    }
  }
  function skip() {
    const next = nextPending(p.decisions, cursor)
    if (next < 0) {
      setModal('export')
      return
    }
    if (next === cursor) {
      setMessage('只剩当前这一条待复核。')
      return
    }
    jump(next)
  }
  function saveFile() {
    try {
      download(base + '.cuepatch.json', save(p, cursor))
      setSaved(p.decisions)
      setSavedQuality(p.quality)
      setMessage('已发起项目下载，请妥善保管 JSON 文件。')
    } catch (err) {
      alert((err as Error).message)
    }
  }
  // A fast Ctrl+Enter after an input event must see the current draft,
  // even if the browser has not painted a new frame yet.
  useLayoutEffect(() => {
    function keys(e: KeyboardEvent) {
      if (modal || e.isComposing || composition) return
      if (e.key === 'Escape') setShowList(false)
      if (e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        e.preventDefault()
        jump(cursor + (e.key === 'ArrowDown' ? 1 : -1))
      }
      if (e.key === 'Enter' && e.altKey) {
        if (e.ctrlKey || e.metaKey || e.shiftKey || showList || e.target instanceof HTMLInputElement)
          return
        e.preventDefault()
        if (e.repeat || !pending) return
        if (decision.text) {
          setMessage('已有译文，快捷键不会覆盖。需要替换时请点「带入旧译」。')
        } else if (!canFill) {
          setMessage(reference.issue || '没有可带入的旧译，请手动输入或查找。')
        } else fillReference()
        return
      }
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !e.repeat && !e.shiftKey) {
        e.preventDefault()
        if (!showList) review()
      }
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  })
  return (
    <div class="shell">
      <header class="topbar">
        <Logo />
        {location.protocol === 'https:' && (
          <a
            class="locale-link"
            href={document.documentElement.lang === 'en' ? '../' : './en/'}
            target="_blank"
            rel="noopener noreferrer"
          >
            {document.documentElement.lang === 'en' ? <span lang="zh-CN">中文</span> : 'English'}
          </a>
        )}
        <div class="project">
          <span title={p.files[2].name} class="clip">
            {name}
          </span>
          {demo && <b>示例项目</b>}
          {dirty && <i class="dirty" title="有未保存的改动" aria-label="有未保存的改动" />}
        </div>
        <div class="actions">
          <button class="icon" aria-label="使用指南" title="使用指南" onClick={() => setModal('help')}>
            <CircleHelp />
          </button>
          <button onClick={() => setModal('import')} aria-label="导入文件">
            <FolderOpen />
            <span>导入文件</span>
          </button>
          <button onClick={saveFile} aria-label="保存项目">
            <Save />
            <span>保存项目</span>
          </button>
          <button onClick={() => setModal('quality')} aria-label="交付质检" title="交付质检">
            <ClipboardCheck />
            <span>质检</span>
          </button>
          <button class="primary" onClick={() => setModal('export')}>
            <Download />
            导出
          </button>
        </div>
      </header>
      <div class="body">
        {showList && <div class="shade" onClick={() => setShowList(false)} />}
        <aside class={showList ? 'show' : ''}>
          <Navigator
            key={session}
            p={p}
            cursor={cursor}
            jump={jump}
            openUnused={() => {
              setShowList(false)
              setModal('unused')
            }}
            hide={() => setShowList(false)}
          />
          <div class="privacy">
            <ShieldCheck />
            本地处理 · 字幕不会上传
            <a href="https://github.com/jie0801/CuePatch" target="_blank" rel="noopener noreferrer">
              GitHub ↗
            </a>
          </div>
        </aside>
        <main ref={main}>
          <div class="desk">
            <div class="mobile mobile-strip">
              <button onClick={() => setShowList(true)}>
                <List />
                字幕列表
              </button>
              <span class="clip">
                {name}
                {demo ? ' · 示例项目' : ''}
              </span>
            </div>
            <Timeline p={p} cursor={cursor} jump={jump} />
            {groups.length > 0 && (
              <div class="suggest">
                <span>发现 {groups.length} 组同轴重复句，旧译相同。</span>
                <button class="short" onClick={() => setModal('groups')}>
                  按组复核
                </button>
              </div>
            )}
            {p.mapping && (
              <div class="suggest">
                <span>旧译已校准 · 逐条复核 · {p.mapping.unmatched.length} 条缺译</span>
                <button class="short" onClick={() => setModal('mapping')}>
                  查看校准
                </button>
              </div>
            )}
            <article>
              <header class="cue-head">
                <h2 class="mono">{indexText(cursor)}</h2>
                <span class={`badge ${match.kind === 'exact' ? 'auto' : 'pending'}`}>
                  {reference.alternate && !match.old.length ? '待核参考' : labels[match.kind]}
                </span>
                <div class="timecode mono">
                  <Clock3 />
                  {stamp(cue.from)}
                  <MoveRight />
                  {stamp(cue.to)}
                  <span>{duration.toFixed(2)} s</span>
                </div>
                <div class="paging">
                  <button
                    class="icon"
                    title="上一条 (Alt + ↑)"
                    aria-label="上一条"
                    disabled={cursor === 0}
                    onClick={() => jump(cursor - 1)}
                  >
                    <ChevronUp />
                  </button>
                  <button
                    class="icon"
                    title="下一条 (Alt + ↓)"
                    aria-label="下一条"
                    disabled={cursor === p.next.length - 1}
                    onClick={() => jump(cursor + 1)}
                  >
                    <ChevronDown />
                  </button>
                </div>
              </header>
              <div class="source">
                <div class="line source-title">
                  <h3>
                    <TextQuote />
                    原文对照
                  </h3>
                  {reference.rows.length > 0 && (
                    <span class="source-info mono" title={reference.title}>
                      {reference.alternate ? '参考旧句' : '关联旧句'} {referenceLabel(reference.rows)}
                    </span>
                  )}
                </div>
                {reference.tabs}
                {layout && (
                  <div class="vtt-strip">
                    <b>WebVTT</b>
                    {layout.id && <span title="新版字幕编号">{layout.id}</span>}
                    {previousVoices.length > 0 &&
                      previousVoices.join('/') !== layout.voices.join('/') && (
                        <span>旧角色 {previousVoices.join(' / ')}</span>
                      )}
                    {layout.voices.length > 0 && <span>说话人 {layout.voices.join(' / ')}</span>}
                    {(layout.settings || layout.prefix) && (
                      <details>
                        <summary>定位与样式</summary>
                        <code>{layout.rawTiming}</code>
                        {layout.prefix && (
                          <code>
                            {layout.prefix}…{layout.suffix}
                          </code>
                        )}
                      </details>
                    )}
                  </div>
                )}
                <div class="compare">
                  <div>
                    <span>旧版</span>
                    <p dir="auto">{oldText ? comparison.old : <em>未找到对应原文</em>}</p>
                  </div>
                  <div>
                    <span>新版</span>
                    <p dir="auto">{comparison.next}</p>
                  </div>
                </div>
                <div class="tip">
                  {p.formatReview[cursor] ? (
                    p.formatReview[cursor]
                  ) : reference.reason ? (
                    reference.reason
                  ) : changed ? (
                    <>
                      <span class="tip-sign">±</span>
                      {demo && cursor === 2 && pending
                        ? '点「带入旧译」，把“八”改成“十二”，再确认。'
                        : '请核对原文中标出的改动'}
                    </>
                  ) : (
                    hints[match.kind]
                  )}
                </div>
              </div>
              <div class="translation">
                <div class="line">
                  <h3>
                    <Languages />
                    译文复核
                  </h3>
                  <button class="ghost short" onClick={() => setModal('library')}>
                    <Search />
                    {match.kind === 'repeat' ? '查看同文旧译' : '查找旧译'}
                  </button>
                </div>
                {reference.issue && <p class="reference-issue">{reference.issue}</p>}
                {template && (
                  <div class="vtt-template">
                    <span>按原顺序保留标记，替换各段正文。</span>
                    <button
                      class="short"
                      disabled={template.length > maxText}
                      onClick={() => fill(template)}
                    >
                      插入标记框架
                    </button>
                  </div>
                )}
                {oldTranslation.trim() && (
                  <div class="reference">
                    <span>旧译</span>
                    <p dir="auto">{oldTranslation}</p>
                    <button
                      class="ghost short"
                      onClick={fillReference}
                      disabled={!canFill}
                      aria-label="带入旧译"
                      aria-keyshortcuts="Alt+Enter"
                      title="将旧译放入草稿，空白草稿可按 Alt + Enter"
                    >
                      <CornerDownRight />
                      带入旧译
                      {pending && !decision.text && <kbd aria-hidden="true">Alt ↵</kbd>}
                    </button>
                  </div>
                )}
                <div class="edit-label">
                  <label for="edit">新版译文</label>
                  <span class={`state ${decision.status}`}>
                    <i class={`dot ${decision.status}`} />
                    {statusLabel[decision.status]}
                  </span>
                  {decision.picked && (
                    <span class="source-info">手选 {referenceLabel(selectedRows(decision))}</span>
                  )}
                  {decision.origin && (
                    <span
                      class="source-info merge-credit"
                      title={'对方项目 SHA-256 ' + decision.origin.peer}
                    >
                      {decision.origin.choice === 'manual'
                        ? '合并改写'
                        : decision.origin.choice === 'reopen'
                          ? '审校重审'
                          : '审校稿'}{' '}
                      · {decision.origin.peer.slice(0, 8)}
                      {decision.origin.revised ? ' · 已再改' : ''}
                    </span>
                  )}
                  <div class="undo">
                    <button
                      class="icon"
                      disabled={!past.current.length}
                      onClick={() => travel(true)}
                      title="撤销上一次修改"
                      aria-label="撤销"
                    >
                      <Undo2 />
                    </button>
                    <button
                      class="icon"
                      disabled={!future.current.length}
                      onClick={() => travel(false)}
                      title="重做"
                      aria-label="重做"
                    >
                      <Redo2 />
                    </button>
                  </div>
                </div>
                <div class={`editor ${problem && decision.text ? 'invalid' : ''}`}>
                  <textarea
                    ref={input}
                    id="edit"
                    key={session + '-' + cursor}
                    dir="auto"
                    value={decision.text}
                    style={
                      decision.text.split('\n').length >= 3
                        ? { minHeight: `${Math.min(6, decision.text.split('\n').length)}lh` }
                        : undefined
                    }
                    onCompositionStart={() => setComposition(true)}
                    onCompositionEnd={() => setComposition(false)}
                    onInput={(e) =>
                      update(
                        {
                          text: e.currentTarget.value,
                          status: 'pending',
                          picked: e.currentTarget.value ? decision.picked : undefined,
                          pickedThrough: e.currentTarget.value ? decision.pickedThrough : undefined,
                        },
                        true,
                      )
                    }
                    maxLength={maxText}
                    placeholder={
                      oldTranslation ? '输入新版译文，或先带入旧译再修改…' : '在这里输入译文…'
                    }
                  />
                  <div class="metrics">
                    {problem && decision.text ? (
                      <span role="alert">{problem}</span>
                    ) : (
                      <span>
                        {chars} 字　·　{(chars / duration).toFixed(1)} 字/秒
                      </span>
                    )}
                    <span>{decision.text.split('\n').length} 行</span>
                  </div>
                </div>
                <div class="bottom">
                  {counts.pending === 0 ? (
                    <span class="finished">
                      <CheckCheck />
                      全部复核完成
                    </span>
                  ) : (
                    <span class="remains">
                      还剩 <b>{counts.pending}</b> 条待复核
                    </span>
                  )}
                  {pending && (
                    <button class="ghost" onClick={skip}>
                      暂时跳过
                      <ChevronsRight />
                    </button>
                  )}
                  {pending ? (
                    <button class="primary confirm" disabled={!!problem || composition} onClick={review}>
                      <Check />
                      确认并继续 <kbd>Ctrl ↵</kbd>
                    </button>
                  ) : counts.pending > 0 ? (
                    <button class="primary" onClick={skip}>
                      下一条待复核
                      <ArrowRight />
                    </button>
                  ) : (
                    <button class="primary" onClick={() => setModal('export')}>
                      <Download />
                      导出译文
                    </button>
                  )}
                </div>
              </div>
            </article>
            <section class="context">
              <span>上下文</span>
              <div>
                {[cursor - 1, cursor + 1]
                  .filter((i) => p.next[i])
                  .map((i) => (
                    <button key={i} onClick={() => jump(i)}>
                      <span class="mono">{indexText(i)}</span>
                      <span class="clip" dir="auto">
                        {p.next[i].text}
                      </span>
                      <ChevronRight />
                    </button>
                  ))}
              </div>
            </section>
          </div>
        </main>
      </div>
      {message && (
        <div class="toast" role="status">
          {message}
          <button class="icon" aria-label="关闭提示" onClick={() => setMessage('')}>
            <X />
          </button>
        </div>
      )}
      {modal && (
        <Dialog title={titles[modal]} close={closeModal}>
          {modal === 'import' && (
            <ImportPanel load={load} demo={DEMO_FILES} dirty={dirty} merge={() => setModal('merge')} />
          )}
          {modal === 'merge' && (
            <MergePanel p={p} apply={applyReview} mark={markMerge} saveFile={saveFile} />
          )}
          {modal === 'export' && (
            <ExportPanel
              p={p}
              issues={issues}
              base={base}
              resume={() => {
                setModal(null)
                jump(first(p))
              }}
              saveFile={saveFile}
              showQuality={() => setModal('quality')}
            />
          )}
          {modal === 'help' && <Help p={p} />}
          {modal === 'quality' && (
            <QualityPanel
              p={p}
              items={issues}
              base={base}
              edit={(i) => {
                setModal(null)
                jump(i)
                focusEditor()
              }}
              configure={configure}
              annotate={annotate}
            />
          )}
          {modal === 'groups' && (
            <div class="dialog-body">
              <p class="subtle">
                这里的重复原文在两版中出现的位置和时间都一致，同组的旧译完全相同。请先核对语境。有歧义时关闭此窗逐条修改。
              </p>
              <div class="review-groups">
                {groups.slice(0, 60).map((g) => (
                  <div key={g.rows[0]}>
                    <p dir="auto">{g.source}</p>
                    <b dir="auto">{g.translation}</b>
                    <details>
                      <summary>出现 {g.rows.length} 次，查看上下文</summary>
                      {g.rows.map((i) => (
                        <button
                          key={i}
                          class="ghost"
                          onClick={() => {
                            jump(i)
                            setModal(null)
                          }}
                        >
                          <small>
                            {indexText(i)} · {stamp(p.next[i].from)}
                          </small>
                          <span>
                            {p.next[i - 1]?.text} <strong>{p.next[i].text}</strong> {p.next[i + 1]?.text}
                          </span>
                        </button>
                      ))}
                    </details>
                    <button class="primary" onClick={() => acceptGroup(g)}>
                      确认本组 {g.rows.length} 条
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
          {modal === 'mapping' && p.mapping && (
            <div class="dialog-body">
              <p>
                转换倍率 {p.mapping.scale.toFixed(6)}，偏移 {p.mapping.offset.toFixed(1)} ms，最大误差{' '}
                {p.mapping.residual.toFixed(1)} ms。
              </p>
              <p>缺少旧译的原文 {p.mapping.unmatched.length} 条</p>
              <div class="fit-preview">
                {p.mapping.unmatched.map((i) => (
                  <p>
                    {indexText(i)}　{p.old[i].text}
                  </p>
                ))}
              </div>
              <p>未对齐旧译 {p.mapping.extra.length} 条</p>
              <div class="fit-preview">
                {p.mapping.extra.map((i) => (
                  <p>
                    {indexText(i)}　{p.originalTranslations[i].text}
                  </p>
                ))}
              </div>
              <p class="subtle">这些内容保存在项目和复核记录里。可复制需要的文本到译文区。</p>
            </div>
          )}
          {(modal === 'unused' || modal === 'library') && (
            <Library
              p={p}
              initial={modal === 'unused' ? 'unused' : 'all'}
              keyword={
                modal === 'library' && match.kind === 'repeat' ? cue.text.replace(/\s+/g, ' ') : ''
              }
              select={fill}
            />
          )}
        </Dialog>
      )}
    </div>
  )
}

render(<App />, document.getElementById('app')!)
