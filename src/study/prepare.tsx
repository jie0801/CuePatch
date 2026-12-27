import { useState } from 'preact/hooks'
import { Download, Plus, Trash2 } from 'lucide-preact'
import { describe, ensure, genres, makePacket, pairProblem } from './protocol.ts'
import type { Genre, Pair, Bundle, Meta } from './protocol.ts'
import { readFile } from '../presentation.ts'
import { maxBytes, readSrt } from '../srt.ts'
import { overlapProblem } from './overlap.ts'
import { fmt, materialFiles, two, zip } from './io.ts'

type Pick = { name: string; raw: string }
const roles = ['旧版原文', '旧版译文', '新版原文']
type Item = { pair: Pair; A: Meta; B: Meta }
export function Prepare() {
  const [items, setItems] = useState<Item[]>([])
  const [picks, setPicks] = useState<(Pick | undefined)[]>(Array(6).fill(undefined))
  const [kind, setKind] = useState<Genre>('课程')
  const [n, setN] = useState(3),
    [problem, setProblem] = useState('')
  const [consent, setConsent] = useState(false),
    [busy, setBusy] = useState(false)
  const [issued, setIssued] = useState('')
  async function handle(idx: number, file?: File) {
    if (!file) return
    setBusy(true)
    setProblem('')
    try {
      const raw = await readFile(file, maxBytes)
      readSrt(raw, roles[idx % 3])
      setPicks((s) => s.map((p, i) => (i === idx ? { raw, name: file.name } : p)))
    } catch (e) {
      setPicks((s) => s.map((p, i) => (i === idx ? undefined : p)))
      setProblem((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  async function add() {
    setBusy(true)
    setProblem('')
    try {
      const b = (i: number) => picks.slice(i, i + 3).map((p) => p!.raw) as Bundle
      const pair = { genre: kind, A: b(0), B: b(3) }
      const [A, B] = await Promise.all([describe(pair.A), describe(pair.B)])
      const problem = pairProblem(A, B)
      ensure(!problem, problem)
      ensure(
        !items.some((x) => [x.A.id, x.B.id].some((h) => h === A.id || h === B.id)),
        '此片段已经登记，请改用独立项目',
      )
      const overlap = overlapProblem([...items.map((x) => x.pair), pair])
      ensure(!overlap, overlap)
      setItems([...items, { pair, A, B }])
      setPicks(Array(6).fill(undefined))
      setIssued('')
    } catch (e) {
      setProblem((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  async function issue() {
    setBusy(true)
    setProblem('')
    try {
      const pack = await makePacket(
        items.map((x) => x.pair),
        n,
        false,
      )
      zip('cuepair-' + pack.plan.id.slice(0, 8), materialFiles(pack, true))
      setIssued(pack.plan.id.slice(0, 8))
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
          <p class="eyebrow">02 / COORDINATOR</p>
          <h1>登记正式实验</h1>
        </div>
        <span class="pill">已登记 {items.length} 个项目</span>
      </header>
      {problem && (
        <p role="alert" class="error">
          {problem}
        </p>
      )}
      <div class="study-grid setup">
        <section class="panel">
          <h2>项目 {two(items.length + 1)} · 配对素材</h2>
          <p class="muted">
            从同一真实修订项目中选两个互不重叠、难度接近的片段。旧译和旧原文应同轴。系统检查条数、字符量、待核比例和新版原文的连续重复。题材难度与片段独立性仍需人工确认。
          </p>
          <label>
            项目类别
            <select
              aria-label="项目类别"
              value={kind}
              onChange={(e) => setKind(e.currentTarget.value as Genre)}
            >
              {genres.map((g) => (
                <option>{g}</option>
              ))}
            </select>
          </label>
          <div class="columns">
            {['A', 'B'].map((clip, j) => (
              <div class="pick-block">
                <b>片段 {clip}</b>
                {roles.map((role, i) => {
                  const idx = 3 * j + i
                  return (
                    <label class="button file choose" title={picks[idx]?.name}>
                      <b>{role}</b>
                      <small class="clip">{picks[idx]?.name || '选择 SRT'}</small>
                      <input
                        type="file"
                        aria-label={clip + role}
                        accept=".srt"
                        disabled={busy}
                        onChange={(e) => {
                          void handle(idx, e.currentTarget.files?.[0])
                          e.currentTarget.value = ''
                        }}
                      />
                    </label>
                  )
                })}
              </div>
            ))}
          </div>
          <button
            class="wide"
            disabled={busy || !picks.every(Boolean) || items.length >= 30}
            onClick={add}
          >
            <Plus />
            核对并加入项目
          </button>
        </section>
        <section class="panel">
          <h2>试验分配</h2>
          <label>
            译者人数
            <select
              aria-label="译者人数"
              value={n}
              onChange={(e) => {
                setN(+e.currentTarget.value)
                setIssued('')
              }}
            >
              {Array.from({ length: 20 }, (_, i) => (
                <option value={i + 1}>{i + 1} 人</option>
              ))}
            </select>
          </label>
          {!items.length && (
            <p class="note">
              至少 3 位独立译者、5 个项目，包含课程、访谈和短片。可以提前试跑，但不能据此宣布达标。
            </p>
          )}
          <div class="project-list">
            {items.map((x, i) => (
              <div class="line">
                <div class="flex1">
                  <b>
                    {two(i + 1)} · {x.pair.genre}
                  </b>
                  <small>
                    A {x.A.count} 条 / 待核 {fmt(x.A.touched / x.A.count)}　B {x.B.count} 条 / 待核{' '}
                    {fmt(x.B.touched / x.B.count)}
                  </small>
                </div>
                <button
                  class="icon"
                  aria-label={'移除项目' + (i + 1)}
                  onClick={() => {
                    setItems(items.filter((y) => y !== x))
                    setIssued('')
                  }}
                >
                  <Trash2 />
                </button>
              </div>
            ))}
          </div>
          <label class="strict">
            <input
              type="checkbox"
              checked={consent}
              onChange={(e) => setConsent(e.currentTarget.checked)}
            />
            素材已获授权，未用于调参，片段彼此独立且难度可比。
          </label>
          <button
            class="wide primary"
            disabled={!consent || busy || !items.length || !!issued}
            onClick={issue}
          >
            <Download />
            生成统一任务包
          </button>
          {issued && (
            <p role="status" class="note">
              方案 {issued} 已生成。请让所有译者使用同一个包，并各自使用不同的 P 编号。
            </p>
          )}
          <p class="muted">
            压缩包含字幕全文。组织者保留 plan.json，译者打开
            tasks.cuepack.json。每次重新生成都会更改分配和方案编号，旧记录不可混用。
          </p>
        </section>
      </div>
    </>
  )
}
