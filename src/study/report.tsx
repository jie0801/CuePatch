import { useState } from 'preact/hooks'
import { Download, FileUp } from 'lucide-preact'
import { analyze } from './analyze.ts'
import { ensure } from './protocol.ts'
import type { Run, Review, Plan } from './protocol.ts'
import { readJson, json, methodName, fmt, fmtSaving, two } from './io.ts'
type Summary = Awaited<ReturnType<typeof analyze>>
export function ReportPanel() {
  const [report, setReport] = useState<Summary | null>(null)
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  async function collect(files: File[]) {
    if (!files.length) return
    setProblem('')
    setBusy(true)
    setReport(null)
    try {
      let plan: Plan | undefined
      const runs: Run[] = [],
        reviews: Review[] = []
      ensure(files.length <= 2401, '文件数超过上限')
      for (const file of files) {
        const data = await readJson(file)
        if (data?.format === 'cuepair/1') {
          ensure(!plan, '请选择一个方案')
          plan = data
        } else if (data?.type === 'timing') runs.push(data)
        else if (data?.type === 'review') reviews.push(data)
        else throw new Error('只能选择 plan.json、计时记录和审校结果，不要选择含正文的盲审包。')
      }
      ensure(plan, '缺少 plan.json')
      setReport(await analyze(plan, runs, reviews))
    } catch (e) {
      setProblem((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <header class="study-title">
        <div>
          <p class="eyebrow">04 / RESULTS</p>
          <h1>工时与错漏</h1>
        </div>
        {report && (
          <button onClick={() => json('results-' + report.study.slice(0, 8), report)}>
            <Download />
            下载汇总
          </button>
        )}
      </header>
      <section class="panel">
        <p>
          将同一实验的 <b>plan.json</b>、所有 <b>.time.json</b> 和 <b>.qa.json</b>{' '}
          放进同一文件夹，一次选入。新选择会替换之前的汇总。
        </p>
        <label class="button file primary wide">
          <FileUp />
          {busy ? '核对中…' : '选取方案与记录'}
          <input
            type="file"
            multiple
            disabled={busy}
            accept=".json"
            aria-label="选取方案与记录"
            onChange={(e) => {
              void collect(Array.from(e.currentTarget.files || []))
              e.currentTarget.value = ''
            }}
          />
        </label>
        {problem && (
          <p role="alert" class="error">
            {problem}
          </p>
        )}
        {!report && (
          <p class="note">
            尚无实测结果。门槛为每百条有效用时的配对降幅中位数至少
            25%，且盲审错误率、严重错误数均不增加。复用率不代替节省工时。
          </p>
        )}
      </section>
      {report && (
        <>
          <section class="panel">
            <div class="line">
              <h2 role="status">{report.verdict}</h2>
              <span class="pill">
                {report.pairs} / {report.total} 对 · {report.reviewed} 份盲审
              </span>
            </div>
            {report.blockers.length > 0 && (
              <div class="notice">{report.blockers.join('。')}。现有数字仅描述已完成的部分。</div>
            )}
            {report.sensitivity.warning && (
              <p class="notice" role="alert">
                {report.sensitivity.warning}
              </p>
            )}
            <div class="stats">
              <div>
                <small>每百条用时降幅</small>
                <b>{fmtSaving(report.saving)}</b>
              </div>
              {(['usual', 'cuepatch'] as const).map((k) => {
                const m = report.measures[k]
                return (
                  <div>
                    <small>{methodName[k]} · 盲审错误率</small>
                    <b>{m.cues ? fmt(m.faulty / m.cues) : '—'}</b>
                    <small>
                      错 {m.faulty} / {m.cues} 条，严重 {m.critical} 条
                    </small>
                  </div>
                )
              })}
            </div>
            <p class="muted">
              每位译者先取各项目降幅的中位数，再取译者之间的中位数。常规先做{' '}
              {fmtSaving(report.order.usual)}
              ，译轨先做 {fmtSaving(report.order.cuepatch)}。负值表示译轨更慢。小样本结果不能外推。
            </p>
            <p class="muted">
              两种顺序等权的降幅为 <b>{fmtSaving(report.sensitivity.balancedSaving)}</b>，纳入{' '}
              {report.sensitivity.people} 位两种顺序都完成过的译者。
              此项仅供核对顺序影响，不改变预设判定。每位译者按先后顺序分别取用时比的对数中位数，等权平均后换算降幅，再取译者间中位数。
            </p>
            {report.missing.length > 0 && (
              <details>
                <summary>缺失记录 {report.missing.length}</summary>
                {report.missing.map((r) => (
                  <p>{r}</p>
                ))}
              </details>
            )}
            <div class="table">
              <table>
                <thead>
                  <tr>
                    <th>译者</th>
                    <th>项目</th>
                    <th>先做</th>
                    <th>常规 秒/百条</th>
                    <th>译轨 秒/百条</th>
                    <th>降幅</th>
                  </tr>
                </thead>
                <tbody>
                  {report.completed.map((r) => (
                    <tr>
                      <td>P{two(r.person)}</td>
                      <td>{two(r.project)}</td>
                      <td>{methodName[r.first]}</td>
                      <td>{r.usual.toFixed(1)}</td>
                      <td>{r.cuepatch.toFixed(1)}</td>
                      <td>{fmtSaving(r.saving)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </>
  )
}
