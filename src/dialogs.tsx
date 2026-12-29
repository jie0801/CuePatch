import type { ComponentChildren } from 'preact'
import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import {
  X,
  FileUp,
  FolderOpen,
  FileCheck2,
  GitMerge,
  ArrowRight,
  Search,
  ShieldCheck,
  Download,
  FileJson,
  CircleAlert,
  Check,
  BookOpen,
  RotateCcw,
  ArrowDownToLine,
} from 'lucide-preact'
import { openProject, deliver, unreferenced } from './project.ts'
import type { Project, Source, Files } from './project.ts'
import { maxBytes, stamp } from './srt.ts'
import { readTrack, validLanguage } from './vtt.ts'
import { restore, sessionLimit, tally, report } from './session.ts'
import { download, indexText, readFile } from './presentation.ts'
import { CalibrationPanel } from './calibration.tsx'
import { sameClock } from './repair.ts'
import { CompareLink } from './shared.tsx'
import type { Calibration, Extract } from './repair.ts'
import type { Track } from './vtt.ts'
import { QualitySummary } from './quality-panel.tsx'
import type { Issue } from './quality.ts'

declare const NOTICES: string

export function Dialog({
  title,
  children,
  close,
}: {
  title: string
  children: ComponentChildren
  close: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => {
      el.close()
    }
  }, [])
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      aria-label={title}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div>
        <header class="dialog-title">
          <h2>{title}</h2>
          <button class="icon" onClick={close} aria-label="关闭">
            <X />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  )
}

export type Load = (p: Project, current?: number, demo?: boolean) => void
export type Slot = Track & { file: Source; count: number; first: string }
export function subtitleSlot(file: Source, label: string): Slot {
  const track = readTrack(file.raw, label, file.name)
  return { file, ...track, count: track.cues.length, first: track.cues[0].text }
}
export function ImportPanel({
  load,
  demo,
  dirty,
  merge,
  prefill,
}: {
  load: Load
  demo: Files
  dirty: boolean
  merge?: () => void
  prefill?: [Slot, Slot]
}) {
  const captions = ['旧版原文', '旧版译文', '新版原文']
  const [slots, setSlots] = useState<(Slot | undefined)[]>([prefill?.[0], undefined, prefill?.[1]])
  const form = useRef<HTMLDivElement>(null)
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const [reviewEveryCue, setReviewEveryCue] = useState(false)
  const [hover, setHover] = useState(-1)
  const [line, setLine] = useState<Extract>('both')
  const [calibration, setCalibration] = useState<Calibration>()
  const split = slots[1]?.cues.every((c) => c.text.split('\n').length === 2)
  const mixed = new Set(slots.flatMap((s) => (s ? [s.format] : []))).size > 1
  async function choose(file: File | undefined, i: number) {
    if (busy || !file) return
    setBusy(true)
    setProblem('')
    if (i === 0 || i === 1) setCalibration(undefined)
    if (i === 1) setLine('both')
    if (i >= 0) setSlots((s) => s.map((f, k) => (k === i ? undefined : f)))
    try {
      if (i < 0) {
        const raw = await readFile(file, sessionLimit)
        if (!form.current?.isConnected) return
        const { project, current } = restore(raw)
        load(project, current)
      } else {
        const raw = await readFile(file, maxBytes, true)
        if (!form.current?.isConnected) return
        const slot = subtitleSlot({ raw, name: file.name }, captions[i])
        setSlots((s) => s.map((f, k) => (k === i ? slot : f)))
      }
    } catch (error) {
      setProblem((error as Error).message)
    } finally {
      setBusy(false)
    }
  }
  function start() {
    try {
      const p = openProject(slots.map((s) => s!.file) as Files, reviewEveryCue, {
        line,
        ...(calibration ? { calibration } : {}),
      })
      load(p)
    } catch (error) {
      setProblem((error as Error).message)
    }
  }
  return (
    <div class="dialog-body" ref={form}>
      {prefill ? (
        <p class="subtle">已带入两版原文。选择与旧版原文对应的译文即可继续。</p>
      ) : (
        <p class="subtle">
          选取或拖入 3 份 UTF-8 字幕，支持 SRT 和 WebVTT。新旧原文需使用同一语种。 <CompareLink />
        </p>
      )}
      {dirty && <p class="notice">当前有未保存的修改。打开其他项目之前，请先保存项目。</p>}
      <div class="slots">
        {slots.map((slot, i) => (
          <label
            key={i}
            class={`slot ${slot ? 'loaded' : ''} ${hover === i ? 'over' : ''}`}
            onDragOver={(e) => {
              e.preventDefault()
              setHover(i)
            }}
            onDragLeave={() => setHover(-1)}
            onDrop={(e) => {
              e.preventDefault()
              setHover(-1)
              void choose(e.dataTransfer?.files[0], i)
            }}
          >
            <input
              type="file"
              disabled={busy}
              aria-label={captions[i]}
              accept=".srt,.vtt"
              onChange={(e) => {
                void choose(e.currentTarget.files?.[0], i)
                e.currentTarget.value = ''
              }}
            />
            <span class="slot-icon">{slot ? <FileCheck2 /> : <FileUp />}</span>
            <div class="flex1">
              <strong>
                {i + 1}. {captions[i]}
              </strong>
              <div class="clip" title={slot?.file.name}>
                {slot
                  ? `${slot.file.name} · ${slot.count} 条`
                  : ['例　旧版英文字幕', '例　对应的中文译稿', '例　重新剪辑后的英文字幕'][i]}
              </div>
              {slot && <div class="clip">{slot.first}</div>}
            </div>
            <span class="link">{slot ? '更换' : '选择文件'}</span>
          </label>
        ))}
      </div>
      {slots.some((s) => s?.format === 'vtt') && (
        <p class="notice">
          交付格式跟随新版原文。
          {mixed ? '混合格式将逐条复核。' : '保留 WebVTT 编号、时间、定位、样式和注释。'}
        </p>
      )}
      {split && slots[1] && (
        <div class="extract">
          <label>
            旧译每条有两行
            <select
              aria-label="旧译取行"
              value={line}
              onChange={(e) => {
                setLine(e.currentTarget.value as Extract)
                setCalibration(undefined)
                setProblem('')
              }}
            >
              <option value="both">保留两行</option>
              <option value="first">仅取第一行</option>
              <option value="second">仅取第二行</option>
            </select>
          </label>
          <small>只有确认是双语轨时才选取单行。首句预览</small>
          <p dir="auto">
            {line === 'both' ? slots[1].first : slots[1].first.split('\n')[line === 'first' ? 0 : 1]}
          </p>
        </div>
      )}
      {slots[0] && slots[1] && !sameClock(slots[0].cues, slots[1].cues) && (
        <CalibrationPanel
          key={line}
          old={slots[0].cues}
          translations={slots[1].cues}
          line={line}
          onSelect={(cfg) => {
            setCalibration(cfg)
            setProblem('')
          }}
        />
      )}
      <label class="strict">
        <input
          type="checkbox"
          checked={reviewEveryCue || !!calibration || mixed}
          disabled={!!calibration || mixed}
          onChange={(e) => setReviewEveryCue(e.currentTarget.checked)}
        />
        逐条确认所有字幕，匹配的旧译只填入草稿
      </label>
      {problem && (
        <p role="alert" class="error">
          <CircleAlert />
          {problem}
        </p>
      )}
      <button class="primary wide" disabled={busy || !slots.every(Boolean)} onClick={start}>
        开始比对
        <ArrowRight />
      </button>
      <div class="dialog-foot import-options">
        <label class="button ghost file">
          <FolderOpen />
          恢复项目
          <input
            type="file"
            disabled={busy}
            aria-label="恢复项目"
            accept=".json"
            onChange={(e) => {
              void choose(e.currentTarget.files?.[0], -1)
              e.currentTarget.value = ''
            }}
          />
        </label>
        {merge && (
          <button class="ghost" disabled={busy} onClick={merge}>
            <GitMerge />
            合并审校稿
          </button>
        )}
        <button class="ghost" disabled={busy} onClick={() => load(openProject(demo), undefined, true)}>
          <RotateCcw />
          重开示例
        </button>
      </div>
      <small class="local">
        <ShieldCheck />
        仅在此浏览器内处理，文件不会上传。
      </small>
    </div>
  )
}

export function ExportPanel({
  p,
  issues,
  base,
  resume,
  saveFile,
  showQuality,
}: {
  p: Project
  base: string
  resume: () => void
  saveFile: () => void
  showQuality: () => void
  issues: Issue[]
}) {
  const { auto, approved, pending } = tally(p.decisions)
  const [problem, setProblem] = useState('')
  const [language, setLanguage] = useState('')
  const needsLanguage = !!p.vtt?.language
  return (
    <div class="dialog-body">
      <div class={`result ${pending ? '' : 'done'}`}>
        {pending ? <CircleAlert /> : <Check />}
        <div>
          <h3>{pending ? `还有 ${pending} 条待复核` : '全部字幕已就绪'}</h3>
          <p>
            共 {p.next.length} 条，自动复用 {auto} 条，人工确认 {approved} 条。
          </p>
        </div>
      </div>
      <p class="subtle">
        {p.vtt
          ? `导出 WebVTT，保留新版编号、时间码、定位和标记，含 ${p.vtt.notes} 段注释、${p.vtt.styles} 段样式、${p.vtt.regions.length} 个区域。`
          : '仅导出 UTF-8 译文。保留新版时间码，按顺序重新编号。'}
      </p>
      {!!p.vtt?.legacyCenter && (
        <p class="notice">
          保留 {p.vtt.legacyCenter} 处旧式 align:middle。交付前请用目标播放器检查居中效果。
        </p>
      )}
      {needsLanguage && (
        <label class="vtt-language">
          <b>译文语言代码</b>
          <input
            aria-label="译文语言代码"
            value={language}
            maxLength={63}
            spellcheck={false}
            placeholder="例如 zh-Hans"
            onInput={(e) => setLanguage(e.currentTarget.value.trim())}
          />
          <small>替换新版标头中的 Language 字段（{p.vtt?.language?.code}）。每次下载前填写。</small>
          {language && !validLanguage(language) && (
            <small class="error">请用有效的语言代码，如 zh、zh-Hant 或 fr。</small>
          )}
        </label>
      )}
      <QualitySummary issues={issues} open={showQuality} />
      {pending > 0 && (
        <button class="primary wide" onClick={resume}>
          继续复核
          <ArrowRight />
        </button>
      )}
      <button
        class={pending ? 'wide' : 'primary wide'}
        disabled={pending > 0 || (needsLanguage && !validLanguage(language))}
        onClick={() => {
          try {
            download(
              base + (p.vtt ? '.translated.vtt' : '.translated.srt'),
              deliver(p, needsLanguage ? language : undefined),
              p.vtt ? 'text/vtt' : 'text/plain',
            )
          } catch (error) {
            setProblem((error as Error).message)
          }
        }}
      >
        <Download />
        {p.vtt ? '下载译文 WebVTT' : '下载译文 SRT'}
      </button>
      {problem && (
        <p class="error" role="alert">
          {problem}
        </p>
      )}
      <hr />
      <button class="file-action" aria-label="保存项目" onClick={saveFile}>
        <FileJson />
        <span>
          <b>保存项目</b>
          <small>包含原始文件和草稿，可恢复进度</small>
        </span>
        <ArrowDownToLine />
      </button>
      <button
        class="file-action"
        aria-label="下载复核记录"
        onClick={() => download(base + '.review.json', report(p))}
      >
        <BookOpen />
        <span>
          <b>下载复核记录</b>
          <small>JSON · 匹配依据、译文状态和未引用旧句</small>
        </span>
        <ArrowDownToLine />
      </button>
    </div>
  )
}

export function Library({
  p,
  initial,
  select,
  keyword,
}: {
  p: Project
  initial: 'unused' | 'all'
  select: (s: string, picked: number) => void
  keyword: string
}) {
  const [query, setQuery] = useState(keyword)
  const [all, setAll] = useState(initial === 'all')
  const [limit, setLimit] = useState(50)
  const unused = unreferenced(p)
  const ids = all ? p.old.map((_, i) => i) : unused
  const normalize = (s: string) => s.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase()
  const needle = normalize(query)
  const filtered = needle
    ? ids.filter((i) => normalize(p.old[i].text + '\n' + p.translations[i].text).includes(needle))
    : ids
  return (
    <div class="dialog-body">
      <div class="toggle">
        <button class={all ? 'active' : ''} onClick={() => setAll(true)}>
          全部旧句 {p.old.length}
        </button>
        <button class={!all ? 'active' : ''} onClick={() => setAll(false)}>
          未引用 {unused.length}
        </button>
      </div>
      <p class="subtle">未引用的旧句可能被删除或重写。带入旧译只会填入草稿，仍需确认。</p>
      <div class="search">
        <Search />
        <input
          type="search"
          aria-label="搜索旧句"
          placeholder="搜索旧原文或旧译"
          value={query}
          onInput={(e) => {
            setQuery(e.currentTarget.value)
            setLimit(50)
          }}
        />
      </div>
      <div class="library">
        {filtered.slice(0, limit).map((i) => (
          <div key={i}>
            <div class="flex1">
              <small class="mono">
                {indexText(i)}　{stamp(p.old[i].from)}
              </small>
              <p dir="auto">{p.old[i].text}</p>
              <b dir="auto">{p.translations[i].text}</b>
            </div>
            <button
              class="ghost"
              disabled={!p.translations[i].text}
              onClick={() => select(p.translations[i].text, i + 1)}
            >
              带入旧译
            </button>
          </div>
        ))}
        {!filtered.length && <p class="subtle">没有符合条件的旧句。</p>}
        {filtered.length > limit && (
          <button class="wide" onClick={() => setLimit(limit + 50)}>
            显示更多
          </button>
        )}
      </div>
    </div>
  )
}

export function Help({ p }: { p: Project }) {
  return (
    <div class="dialog-body help">
      <h3>从旧译到新版字幕</h3>
      <ol>
        <li>
          点击「导入文件」，分别选择旧原文、旧译文和新原文。每份最多 4 MiB、12,000
          条。旧版错轴可预览校准结果，应用后必须逐条复核。双语旧译每条均为两行时可以指定取哪一行。
        </li>
        <li>
          自动复用要求原文唯一、相同且顺序无冲突。若字幕有增删或改动，还需有邻近的对应句。请抽查语境、样式与阅读速度。候选旧句仅供参考。
        </li>
        <li>
          检查改动，输入译文，也可先带入旧译。确认后自动跳至下一条待复核字幕。编辑已完成的译文会重新打开复核。
        </li>
        <li>
          重切的原文可参考最多三条连续旧句。点击候选只切换对照，带入后才更改草稿。相似文字可能对应别的场景，请按本句重新取舍。没有参考时可手动搜索。
        </li>
        <li>
          离开前点「保存项目」。本页不会自动存盘。下次在「导入文件」里选「恢复项目」。项目和复核记录含字幕原文，请妥善保管。
        </li>
        <li>
          多人审校时，先保存一份共同底稿，双方分别修改副本。打开自己的副本，在「导入文件 →
          合并审校稿」中选对方的项目和共同底稿。逐条决定冲突，应用后本地复核。
        </li>
        <li>
          「质检」可核对数字、术语、时间、阅读速度和沿用旧译的改词。点击「前往」修改或写下保留原因。项目里会保存说明。修改译文会让该条的说明失效。请另行核对语义。
        </li>
        <li>
          全部完成后点击「导出」下载 SRT 或 WebVTT。格式跟随新版。WebVTT
          整句说话人会保留，多人对白和行内标记可以插入框架后逐段翻译。质检提醒不限制交付。
        </li>
      </ol>
      <p>
        <kbd>Alt</kbd> + <kbd>Enter</kbd>　带入当前旧译，限空白待审稿
      </p>
      <p>
        <kbd>Ctrl</kbd> + <kbd>Enter</kbd>　确认并继续
      </p>
      <p>
        <kbd>Alt</kbd> + <kbd>↑</kbd> / <kbd>↓</kbd>　上一条 / 下一条
      </p>
      <h3>当前项目</h3>
      {p.files.map((f, i) => (
        <p class="wrap" key={i}>
          {['旧版原文', '旧版译文', '新版原文'][i]}　{f.name}
        </p>
      ))}
      <details>
        <summary>开源许可 · CuePatch 0.6</summary>
        <pre>{NOTICES}</pre>
      </details>
    </div>
  )
}
