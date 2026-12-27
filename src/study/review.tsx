import { useMemo, useState } from 'preact/hooks'
import { Download, FileUp } from 'lucide-preact'
import { makeBlind, grade, ensure, faults } from './protocol.ts'
import type { Blind, Fault } from './protocol.ts'
import { readJson, json } from './io.ts'
import { readSrt, stamp } from '../srt.ts'
import { indexText } from '../presentation.ts'

export function ReviewPanel({ lock }: { lock: (v: boolean) => void }) {
  const [task, setTask] = useState<Blind | null>(null)
  const [problem, setProblem] = useState('')
  const [reviewer, setReviewer] = useState(1),
    [checks, setChecks] = useState<Record<number, Fault>>({})
  const [page, setPage] = useState(0)
  const [verified, setVerified] = useState(false),
    [submitted, setSubmitted] = useState(false)
  const [seen, setSeen] = useState<Set<number>>(new Set())
  const sources = useMemo(() => (task ? readSrt(task.source) : []), [task])
  const targets = useMemo(() => (task ? readSrt(task.target) : []), [task])
  const total = Math.ceil(sources.length / 25)
  async function select(file?: File) {
    if (!file) return
    try {
      const x = await readJson(file, 32 * 1024 * 1024)
      ensure(x?.type === 'blind', '请从 blind 文件夹选取一份盲审包')
      setTask(await makeBlind(x.key, x.source, x.target))
      setProblem('')
      setChecks({})
      setVerified(false)
      setPage(0)
      setSeen(new Set())
      setSubmitted(false)
      lock(false)
    } catch (e) {
      setProblem((e as Error).message)
    }
  }
  function update(row: number, issue?: Fault) {
    const next = { ...checks }
    if (issue) next[row] = issue
    else delete next[row]
    setChecks(next)
    lock(true)
    setVerified(false)
    setSubmitted(false)
  }
  async function submit() {
    try {
      const result = await grade(task!, reviewer, Object.values(checks))
      json(task!.key + '.qa', result)
      setSubmitted(true)
      lock(false)
    } catch (e) {
      setProblem((e as Error).message)
    }
  }
  return (
    <>
      <header class="study-title">
        <div>
          <p class="eyebrow">03 / REVIEWER</p>
          <h1>独立盲审</h1>
        </div>
        <label class="button file">
          <FileUp />
          选择盲审包
          <input
            type="file"
            aria-label="选择盲审包"
            accept=".json"
            disabled={!!task && !submitted && (Object.keys(checks).length > 0 || seen.size > 0)}
            onChange={(e) => {
              void select(e.currentTarget.files?.[0])
              e.currentTarget.value = ''
            }}
          />
        </label>
      </header>
      {problem && (
        <p class="error" role="alert">
          {problem}
        </p>
      )}
      {!task ? (
        <section class="panel">
          <h2>只需打开 blind 文件夹中的 JSON</h2>
          <p class="muted">
            每份包只提供新版原文与交付译文，不显示所用工具、译者或用时。请按统一的审校标准逐条核对。若同一句有多个问题，记录最严重的一类。完成后将不含正文的质检文件交给统计者。
          </p>
        </section>
      ) : (
        <>
          <section class="panel">
            <div class="line">
              <h2>审校单 {task.key.slice(0, 8)}</h2>
              <b>
                {sources.length} 条 · 已标记 {Object.keys(checks).length} 条
              </b>
            </div>
            <p class="muted">
              严重错误包括颠倒原意、关键数字出错、整句漏译或导致无法使用的交付问题。每条最多计错一次。
            </p>
            <div class="proof">
              {sources.slice(page * 25, (page + 1) * 25).map((c, n) => {
                const row = page * 25 + n + 1
                const current = checks[row]
                return (
                  <article>
                    <div>
                      <small class="mono">
                        {indexText(row - 1)}　{stamp(c.from)} – {stamp(c.to)}
                      </small>
                      <p dir="auto">{c.text}</p>
                      <strong dir="auto">{targets[row - 1].text}</strong>
                    </div>
                    <div>
                      <select
                        aria-label={'判定' + row}
                        value={current?.kind || ''}
                        onChange={(e) => {
                          const kind = e.currentTarget.value as Fault['kind']
                          update(
                            row,
                            kind ? { row, kind, critical: current?.critical ?? false } : undefined,
                          )
                        }}
                      >
                        <option value="">无错漏</option>
                        {faults.map((k) => (
                          <option>{k}</option>
                        ))}
                      </select>
                      <label class="strict">
                        <input
                          type="checkbox"
                          disabled={!current}
                          checked={!!current?.critical}
                          onChange={(e) =>
                            update(row, { ...current, critical: e.currentTarget.checked })
                          }
                        />
                        严重
                      </label>
                    </div>
                  </article>
                )
              })}
            </div>
            <div class="buttons">
              <button disabled={!page} onClick={() => setPage(page - 1)}>
                上一页
              </button>
              <span>
                {page + 1} / {total}
              </span>
              <button
                onClick={() => {
                  setSeen(new Set([...seen, page]))
                  lock(true)
                  setSubmitted(false)
                  if (page + 1 < total) setPage(page + 1)
                }}
              >
                {seen.has(page) ? '本页已核对' : '本页核对完毕'}
              </button>
            </div>
          </section>
          <section class="panel approval">
            <div class="line">
              <label>
                审校员编号（独立编号）
                <input
                  type="number"
                  min="1"
                  max="999"
                  value={reviewer}
                  onInput={(e) => setReviewer(+e.currentTarget.value)}
                />
              </label>
              <label class="strict">
                <input
                  type="checkbox"
                  disabled={seen.size < total}
                  checked={verified}
                  onChange={(e) => setVerified(e.currentTarget.checked)}
                />
                我独立复核了全部条目，未参与制作，不知道工具分配。
              </label>
            </div>
            <button class="primary wide" disabled={!verified || seen.size !== total} onClick={submit}>
              <Download />
              下载盲审结果
            </button>
            {submitted && <p class="note">已发起下载。确认保存后可继续选择下一份盲审包。</p>}
          </section>
        </>
      )}
    </>
  )
}
