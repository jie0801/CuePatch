import { useEffect, useRef, useState } from 'preact/hooks'
import {
  Download,
  Play,
  Pause,
  FolderOpen,
  CheckCircle2,
  ArrowRight,
  Timer as TimerIcon,
  SquareArrowOutUpRight,
} from 'lucide-preact'
import { readFile } from '../presentation.ts'
import { assign, digest, ensure, makeBlind, randomCode, TaskClock, validatePacket } from './protocol.ts'
import type { Run, Packet, Blind } from './protocol.ts'
import { readJson, zip, elapsed, two, materialFiles, outputFiles, methodName } from './io.ts'
import { practice } from './practice.ts'

export function Timer({ lock }: { lock: (v: boolean) => void }) {
  const [packet, setPacket] = useState<Packet | null>(null)
  const [problem, setProblem] = useState('')
  const [person, setPerson] = useState(1),
    [project, setProject] = useState(1)
  const [stage, setStage] = useState<'ready' | 'active' | 'paused' | 'done' | 'round'>('ready')
  const [ms, setMs] = useState(0)
  const [consent, setConsent] = useState(false)
  const [runs, setRuns] = useState<Run[]>([])
  const [blinds, setBlinds] = useState<Blind[]>([])
  const [lookup, setLookup] = useState(''),
    [corrections, setCorrections] = useState('')
  const [busy, setBusy] = useState(false)
  const [downloaded, setDownloaded] = useState(false)
  const attempts = useRef(0)
  const clock = useRef(new TaskClock())
  const plan = packet?.plan
  const round = runs.length === 0 ? 1 : 2
  const a = plan && assign(plan, person, project, round)
  const live = stage === 'active' || stage === 'paused'
  useEffect(() => {
    void practice()
      .then(setPacket)
      .catch((e) => setProblem(e.message))
  }, [])
  useEffect(() => {
    if (stage !== 'active') return
    const t = setInterval(() => setMs(clock.current.sample().activeMs), 200)
    return () => clearInterval(t)
  }, [stage])
  function init(p: Packet) {
    setPacket(p)
    setProblem('')
    setConsent(false)
    setProject(1)
    setPerson(1)
    setStage('ready')
    setDownloaded(false)
    setRuns([])
    setBlinds([])
    setMs(0)
    setLookup('')
    setCorrections('')
    lock(false)
  }
  async function select(f: File | undefined) {
    if (!f) return
    setBusy(true)
    try {
      init(await validatePacket(await readJson(f, 64 * 1024 * 1024)))
    } catch (e) {
      setProblem((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  function start() {
    setMs(0)
    attempts.current = 0
    setProblem('')
    setStage('active')
    clock.current = new TaskClock()
    clock.current.start()
    lock(true)
  }
  function pause() {
    if (stage === 'paused') {
      clock.current.resume()
      setStage('active')
    } else {
      clock.current.pause()
      setStage('paused')
      setMs(clock.current.sample().activeMs)
    }
  }
  async function submit(file: File | undefined) {
    if (!file || busy || stage !== 'active' || !a || !packet) return
    attempts.current++
    const time = clock.current.sample()
    setBusy(true)
    try {
      const source = packet.pairs[project - 1][a.clip][2]
      const key = randomCode()
      const blind = await makeBlind(key, source, await readFile(file, 4 * 1024 * 1024))
      const output = await digest(blind.target)
      const row: Run = {
        type: 'timing',
        key,
        study: packet.plan.id,
        output,
        ...a,
        ...time,
        lookups: null,
        corrected: null,
        attempts: attempts.current,
      }
      setRuns([...runs, row])
      setBlinds([...blinds, blind])
      setMs(time.activeMs)
      setStage('round')
      setProblem('')
    } catch (e) {
      setProblem((e as Error).message + '。修正后再次提交，计时仍在继续。')
    } finally {
      setBusy(false)
    }
  }
  function finishRound() {
    try {
      const i = runs.length - 1
      const value = (s: string, limit: number) => {
        if (!s.trim()) return null
        ensure(/^\d+$/.test(s) && Number(s) <= limit, '次数有误，请输入范围内的整数或留空')
        return Number(s)
      }
      const r = runs[i]
      const updated = {
        ...r,
        lookups: value(lookup, 100000),
        corrected:
          r.method === 'cuepatch' ? value(corrections, plan!.projects[project - 1][r.clip].count) : null,
      }
      setRuns(runs.map((x, k) => (k === i ? updated : x)))
      setLookup('')
      setCorrections('')
      setStage(runs.length === 2 ? 'done' : 'ready')
      setMs(0)
      setProblem('')
    } catch (e) {
      setProblem((e as Error).message)
    }
  }
  function exportZip() {
    if (!plan) return
    zip((plan.practice ? 'practice-' : '') + `P${two(person)}-${two(project)}`, {
      ...outputFiles(runs, blinds),
      ...(plan.practice ? { 'plan.json': JSON.stringify(plan) } : {}),
    })
    setDownloaded(true)
    lock(false)
  }
  const done = stage === 'done'
  if (!packet || !plan || !a) return <section>{problem || '读取本地练习中…'}</section>
  return (
    <>
      <header class="study-title">
        <div>
          <p class="eyebrow">01 / PARTICIPANT</p>
          <h1>两轮工作计时</h1>
        </div>
        <span class={plan.practice ? 'pill warn' : 'pill'}>
          {plan.practice ? '练习模式 · 不计入正式结果' : `正式实验 · ${plan.id.slice(0, 8)}`}
        </span>
      </header>
      {problem && (
        <p role="alert" class="error">
          {problem}
        </p>
      )}
      <div class="study-grid">
        <section class="panel">
          <h2>实验素材</h2>
          <p class="muted">
            {plan.practice
              ? '两段独立的中英字幕，各 12 条。先下载并解压，计时前请勿查看正文。'
              : '使用组织者提供的素材包。请按分配的参与者编号、项目编号完成两轮，勿提前阅读内容。'}
          </p>
          <div class="buttons">
            <label class="button file">
              <FolderOpen />
              打开正式任务包
              <input
                type="file"
                aria-label="打开正式任务包"
                accept=".json"
                disabled={busy || live || runs.length > 0}
                onChange={(e) => {
                  void select(e.currentTarget.files?.[0])
                  e.currentTarget.value = ''
                }}
              />
            </label>
            <button disabled={live} onClick={() => zip('CuePatch-inputs', materialFiles(packet))}>
              <Download />
              下载素材
            </button>
          </div>
          <div class="columns">
            <label>
              参与者
              <select
                aria-label="参与者"
                value={person}
                disabled={live || runs.length > 0}
                onChange={(e) => setPerson(+e.currentTarget.value)}
              >
                {Array.from({ length: plan.participants }, (_, i) => (
                  <option value={i + 1}>P{two(i + 1)}</option>
                ))}
              </select>
            </label>
            <label>
              项目
              <select
                aria-label="项目"
                value={project}
                disabled={live || runs.length > 0}
                onChange={(e) => setProject(+e.currentTarget.value)}
              >
                {plan.projects.map((p, i) => (
                  <option value={i + 1}>
                    {two(i + 1)} · {p.genre}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div class="schedule">
            {([1, 2] as const).map((n) => {
              const task = assign(plan, person, project, n)
              return (
                <div class={runs.length >= n ? 'complete' : n === round ? 'current' : ''}>
                  <span class="num">{runs.length >= n ? <CheckCircle2 /> : n}</span>
                  <div class="flex1">
                    <b>{methodName[task.method]}</b>
                    <small>
                      文件夹 {two(project)} / {task.clip} · {plan.projects[project - 1][task.clip].count}{' '}
                      条
                    </small>
                  </div>
                  <span>
                    {runs.length >= n ? elapsed(runs[n - 1].activeMs) : n === round ? '本轮' : '下一轮'}
                  </span>
                </div>
              )
            })}
          </div>
          <p class="note">
            开始前打开两个编辑器的空白窗口。计时包含选取素材、比对、修改、检查和导出。只在处理无关事务时暂停。切换窗口不会暂停。
          </p>
          <a href="./CuePatch.html" target="_blank" rel="noopener">
            <SquareArrowOutUpRight />
            另开译轨工作台
          </a>
        </section>
        <section class="panel timing">
          {done ? (
            <>
              <CheckCircle2 class="hero-check" />
              <h2>本项目的两轮已完成</h2>
              <p class="muted">
                压缩包分为两个文件夹。将 timing 交给统计者，只把 blind
                交给独立审校者。盲审包包含字幕全文，请按授权范围保管。
              </p>
              <button class="primary wide" onClick={exportZip}>
                <Download />
                下载本次记录
              </button>
              <button
                class="wide"
                disabled={!downloaded}
                onClick={() => {
                  init(packet)
                  setPerson(person)
                  setProject(Math.min(project + 1, plan.projects.length))
                }}
              >
                进入下一项目
              </button>
            </>
          ) : stage === 'round' ? (
            <>
              <h2>本轮已交付</h2>
              <div class="clock">{elapsed(runs[runs.length - 1].activeMs)}</div>
              <p class="muted">补充操作次数，无法准确回忆可留空。此时已停止计时。</p>
              <label>
                查找旧译次数
                <input
                  type="number"
                  min="0"
                  placeholder="未知"
                  value={lookup}
                  onInput={(e) => setLookup(e.currentTarget.value)}
                />
              </label>
              {runs.at(-1)?.method === 'cuepatch' && (
                <label>
                  手动纠正的自动复用条数
                  <input
                    type="number"
                    min="0"
                    placeholder="未知"
                    value={corrections}
                    onInput={(e) => setCorrections(e.currentTarget.value)}
                  />
                </label>
              )}
              <button class="primary wide" onClick={finishRound}>
                {runs.length === 1 ? '准备第二轮' : '完成记录'}
                <ArrowRight />
              </button>
            </>
          ) : (
            <>
              <div class="timer-label">
                <TimerIcon />第 {round} 轮 · {methodName[a.method]} · {two(project)}/{a.clip}
              </div>
              <div class="clock">{elapsed(ms)}</div>
              <p class="muted">
                {live
                  ? stage === 'paused'
                    ? '暂停中，请停止编辑。'
                    : '计时中。用指定工具把旧译迁移到新版，导出单语译文，然后在这里选取 SRT 交付。'
                  : '按下开始后，使用指定工具处理当前文件夹内的三份字幕。请保留新版时间码。'}
              </p>
              {!live && !runs.length && (
                <label class="strict">
                  <input
                    type="checkbox"
                    checked={consent}
                    onChange={(e) => setConsent(e.currentTarget.checked)}
                  />
                  我自愿参加，素材已获授权，并了解本地记录用途。
                </label>
              )}
              {!live ? (
                <button class="primary wide" disabled={!consent || busy} onClick={start}>
                  <Play />
                  开始第 {round} 轮
                </button>
              ) : (
                <>
                  <label class="button file primary wide">
                    <CheckCircle2 />
                    交付译文 SRT
                    <input
                      type="file"
                      aria-label="交付译文 SRT"
                      accept=".srt"
                      disabled={busy || stage === 'paused'}
                      onChange={(e) => {
                        void submit(e.currentTarget.files?.[0])
                        e.currentTarget.value = ''
                      }}
                    />
                  </label>
                  <button class="wide" onClick={pause} disabled={busy}>
                    {stage === 'paused' ? <Play /> : <Pause />}
                    {stage === 'paused' ? '恢复计时' : '暂停计时'}
                  </button>
                </>
              )}
              <small>
                仅记录时长、暂停、提交及自报次数。不监听按键或其他软件。未下载的进度会随关页丢失。
              </small>
            </>
          )}
        </section>
      </div>
    </>
  )
}
