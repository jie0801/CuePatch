import { useMemo, useRef, useState } from 'preact/hooks'
import {
  ArrowLeftRight,
  ArrowRight,
  Check,
  Copy,
  Download,
  FileCheck2,
  FileUp,
  ShieldCheck,
  Star,
  RotateCcw,
} from 'lucide-preact'
import { compareTracks, groupNames, groups, payload, rowLabel, timing, changeReport } from './compare.ts'
import type { Difference, Comparison } from './compare.ts'
import { Dialog, ImportPanel, subtitleSlot } from './dialogs.tsx'
import type { Load, Slot } from './dialogs.tsx'
import type { Files } from './project.ts'
import { openProject } from './project.ts'
import { maxBytes } from './srt.ts'
import { download, readFile, indexText } from './presentation.ts'
import { Language, Logo, demoURL, highlight, isOnline, repository } from './shared.tsx'

type Pair = [Slot | undefined, Slot | undefined]
const titles = ['旧版原文', '新版原文']
const pageSize = 25

function Share() {
  const [state, setState] = useState<'ready' | 'copied' | 'manual'>('ready')
  async function copy() {
    try {
      // The public example only. Never include a query, file, name or result.
      await navigator.clipboard.writeText(demoURL)
      setState('copied')
    } catch {
      setState('manual')
    }
  }
  return (
    <>
      <button
        class="cp-copy"
        onClick={copy}
        onBlur={() => setState((s) => (s === 'copied' ? 'ready' : s))}
      >
        {state === 'copied' ? <Check /> : <Copy />}
        {state === 'copied' ? '已复制' : '复制示例链接'}
      </button>
      {state === 'manual' && (
        <Dialog title="复制示例链接" close={() => setState('ready')}>
          <div class="dialog-body">
            <p>手动复制此链接。它只会打开公开示例，不含你的文件。</p>
            <input
              class="cp-manual"
              aria-label="示例链接"
              value={demoURL}
              readOnly
              autoFocus
              onFocus={(e) => e.currentTarget.select()}
              onClick={(e) => e.currentTarget.select()}
            />
          </div>
        </Dialog>
      )}
    </>
  )
}

function DifferenceRow({ row, before, after }: { row: Difference; before: Slot; after: Slot }) {
  const { old, next } = row
  const changed =
    next !== undefined &&
    old.length &&
    (row.kind === 'edited' || row.kind === 'merge' || row.kind === 'split' || row.kind === 'markup')
      ? highlight(old.map((i) => payload(before, i)).join(' '), payload(after, next))
      : null
  function side(track: Slot, ids: number[], previous: boolean) {
    return (
      <div class="cp-side">
        <b class="cp-side-label">{titles[previous ? 0 : 1]}</b>
        {!ids.length && <span class="cp-empty">—</span>}
        {ids.map((i, k) => (
          <div class="cp-time" key={i}>
            <strong>{indexText(i)}</strong> {timing(track, i)}
            {!changed && <p dir="auto">{payload(track, i)}</p>}
            {changed && k === ids.length - 1 && (
              <p dir="auto">{previous ? changed.old : changed.next}</p>
            )}
          </div>
        ))}
      </div>
    )
  }
  return (
    <div class="cp-row">
      <div class="cp-tag" data-kind={row.kind}>
        {rowLabel(row)}
      </div>
      {side(before, old, true)}
      {side(after, next === undefined ? [] : [next], false)}
    </div>
  )
}

function Results({ before, after, result }: { before: Slot; after: Slot; result: Comparison }) {
  const [group, setGroup] = useState(
    () => groups.find((g) => g !== 'same' && result[g].length) ?? 'same',
  )
  const [page, setPage] = useState(0)
  const top = useRef<HTMLDivElement>(null)
  const rows = result[group]
  const pages = Math.ceil(rows.length / pageSize)
  function move(n: number) {
    setPage(n)
    top.current?.focus({ preventScroll: true })
    top.current?.scrollIntoView({ block: 'start' })
  }
  return (
    <div class="cp-results" ref={top} tabIndex={-1}>
      <div class="cp-tabs" role="group" aria-label="差异分类">
        {groups.map((g) => (
          <button
            key={g}
            disabled={!result[g].length}
            aria-pressed={g === group}
            onClick={() => {
              setGroup(g)
              setPage(0)
            }}
          >
            {groupNames[g]} <b>{result[g].length}</b>
          </button>
        ))}
      </div>
      <div class="cp-caption" role="status">
        {group === 'unused'
          ? '这些旧句没有对应的新句，可能已删除，也可能改动较大。'
          : group === 'timing'
            ? '正文相同，开始或结束时间有变化。'
            : group === 'same'
              ? '正文和时间均相同。对比不检查文件头、样式表和编号。'
              : '按新版顺序显示。拆分、合并和重复句的对应关系需要人工核对。'}
      </div>
      <div class="cp-labels">
        <span>类型</span>
        <span>旧版原文</span>
        <span>新版原文</span>
      </div>
      {rows.slice(page * pageSize, (page + 1) * pageSize).map((row, i) => (
        <DifferenceRow key={i} row={row} before={before} after={after} />
      ))}
      {pages > 1 && (
        <div class="cp-pages">
          <button disabled={!page} onClick={() => move(page - 1)}>
            上一页
          </button>
          {page + 1} / {pages}
          <button disabled={page + 1 >= pages} onClick={() => move(page + 1)}>
            下一页
          </button>
        </div>
      )}
    </div>
  )
}

export function Compare({ demo, open }: { demo: Files; open: Load }) {
  function example(): Pair {
    return [subtitleSlot(demo[0], titles[0]), subtitleSlot(demo[2], titles[1])]
  }
  const [[before, after], setFiles] = useState<Pair>(example)
  const [sample, setSample] = useState(true)
  const [hover, setHover] = useState(-1)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [importing, setImporting] = useState(false)
  const [version, setVersion] = useState(0)
  const result = useMemo(
    () => (before && after ? compareTracks(before, after) : undefined),
    [before, after],
  )
  function replace(pair: Pair, demoMode = false) {
    setFiles(pair)
    setSample(demoMode)
    setVersion((v) => v + 1)
    setError('')
  }
  async function choose(files: FileList | null | undefined, i: number) {
    if (busy || !files?.length) return
    const incoming = Array.from(files)
    if (incoming.length > 2) {
      replace([undefined, undefined])
      setError('一次最多选择两份字幕。')
      return
    }
    const pair: Pair = sample || incoming.length === 2 ? [undefined, undefined] : [before, after]
    pair[i] = undefined
    replace([...pair])
    setBusy(true)
    try {
      for (const [n, f] of incoming.entries()) {
        const k = incoming.length === 2 ? n : i
        const raw = await readFile(f, maxBytes, true)
        pair[k] = subtitleSlot({ raw, name: f.name }, titles[k])
      }
      setFiles(pair)
    } catch (err) {
      setFiles(pair)
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div class="cp-page">
      <div class="cp-header">
        <div class="cp-wrap">
          <Logo />
          <Language compare />
          <a class="cp-repo" href={repository} target="_blank" rel="noopener noreferrer">
            <Star /> GitHub ↗
          </a>
          {isOnline && <Share />}
        </div>
      </div>
      <div class="cp-wrap cp-body">
        <div class="cp-heading">
          <h1>SRT 与 WebVTT 字幕对比</h1>
          {sample ? (
            <span class="cp-sample">示例项目</span>
          ) : (
            <button class="ghost" disabled={busy} onClick={() => replace(example(), true)}>
              <RotateCcw />
              重开示例
            </button>
          )}
        </div>
        <div class="cp-intro">
          <p>选取或拖入同一语言的两版字幕，找出改词、拆并和调时。</p>
          <span>
            <ShieldCheck />
            本地处理 · 字幕不会上传
          </span>
        </div>
        <div class="cp-pair">
          {[before, after].map((slot, i) => (
            <label
              key={i}
              class={'cp-file ' + (hover === i ? 'cp-over' : '')}
              onDragOver={(e) => {
                e.preventDefault()
                setHover(i)
              }}
              onDragLeave={() => setHover(-1)}
              onDrop={(e) => {
                e.preventDefault()
                setHover(-1)
                void choose(e.dataTransfer?.files, i)
              }}
            >
              <input
                type="file"
                multiple
                accept=".srt,.vtt"
                aria-label={titles[i]}
                disabled={busy}
                onChange={(e) => {
                  void choose(e.currentTarget.files, i)
                  e.currentTarget.value = ''
                }}
              />
              <span class="cp-icon">{slot ? <FileCheck2 /> : <FileUp />}</span>
              <span class="cp-file-info">
                <strong>
                  {titles[i]} {slot && <small>· {slot.count} 条</small>}
                </strong>
                <span class="clip" title={slot?.file.name}>
                  {slot ? slot.file.name : '选择 UTF-8 字幕文件'}
                </span>
              </span>
              <b>{slot ? '更换' : '选择文件'}</b>
            </label>
          ))}
          <button
            class="cp-swap"
            title="交换新旧版本"
            aria-label="交换新旧版本"
            disabled={busy || sample || (!before && !after)}
            onClick={() => replace([after, before])}
          >
            <ArrowLeftRight />
          </button>
        </div>
        {error && (
          <p class="error" role="alert">
            {error}
          </p>
        )}
        {!result && (
          <div class="cp-wait" role="status">
            {busy
              ? '正在读取字幕…'
              : before || after
                ? '再选一份字幕即可开始对比。'
                : '选择两份字幕开始对比。'}
          </div>
        )}
        {before && after && result && (
          <>
            <div class="cp-tools">
              <p>
                <strong>{result.check.length}</strong> / {after.count} 条新版字幕需查看
                {result.unused.length > 0 && (
                  <span class="cp-unique"> · 旧版未配对 {result.unused.length}</span>
                )}
              </p>
              <button
                title="报告包含字幕正文和时间码"
                onClick={() =>
                  download('CuePatch-diff.txt', changeReport(before, after, result), 'text/plain')
                }
              >
                <Download />
                下载差异报告
              </button>
              <button
                class="primary"
                onClick={() => (sample ? open(openProject(demo), undefined, true) : setImporting(true))}
              >
                {sample ? '试用旧译复核' : '添加旧译复核'}
                <ArrowRight />
              </button>
            </div>
            <Results key={version} before={before} after={after} result={result} />
            <p class="cp-foot">
              仅比较字幕正文、时间与逐条设置。差异报告含原文，请谨慎分享。译文复核会另行检查语境和格式。
            </p>
            {importing && (
              <Dialog title="导入文件" close={() => setImporting(false)}>
                <ImportPanel load={open} demo={demo} dirty={false} prefill={[before, after]} />
              </Dialog>
            )}
          </>
        )}
      </div>
    </div>
  )
}
