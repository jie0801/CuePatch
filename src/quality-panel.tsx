import { useState } from 'preact/hooks'
import { ArrowRight, Check, ClipboardCheck, Download, SlidersHorizontal, Undo2, X } from 'lucide-preact'
import type { Project } from './project.ts'
import type { Issue, Quality, Rule } from './quality.ts'
import { defaultQuality, qualityReport, rules, ranges, titles, validateQuality } from './quality.ts'
import { stamp } from './srt.ts'
import { download, indexText } from './presentation.ts'

type Inputs = {
  p: Project
  items: Issue[]
  base: string
  edit: (i: number) => void
  annotate: (i: number, rule: Rule, note?: string) => void
  configure: (q: Quality) => void
}
const numeric = [
  ['maxCps', '每秒字数', '字/秒'],
  ['maxWidth', '单行字数', '字'],
  ['maxLines', '最多行数', '行'],
  ['minMs', '最短时长', '毫秒'],
] as const
const checks = [
  ['numbers', '核对数字和百分号'],
  ['unchanged', '原文已改但译文照旧'],
  ['overlap', '检查新版时间重叠'],
] as const

function Settings({
  p,
  save,
  cancel,
}: {
  p: Project
  save: (value: Quality) => void
  cancel: () => void
}) {
  const [form, updateForm] = useState(p.quality)
  const [problem, setProblem] = useState('')
  function setForm(value: Quality) {
    setProblem('')
    updateForm(value)
  }
  function submit() {
    try {
      save(validateQuality(form))
    } catch (err) {
      setProblem((err as Error).message)
    }
  }
  return (
    <section class="qa-config">
      <h3>本项目的质检规则</h3>
      <p>
        阈值填 0 可以关闭对应提醒。按可见字符计算，不计空白和常用样式标签。请按交付要求设置单行上限。
      </p>
      <div class="qa-values">
        {numeric.map(([key, title, unit]) => (
          <label key={key}>
            <span>{title}</span>
            <div>
              <input
                type="number"
                min={0}
                max={ranges[key]}
                step={1}
                aria-label={title}
                value={Number.isFinite(form[key]) ? form[key] : ''}
                onInput={(e) => setForm({ ...form, [key]: e.currentTarget.valueAsNumber })}
              />
              <small>{unit}</small>
            </div>
          </label>
        ))}
      </div>
      <div class="qa-checks">
        {checks.map(([key, title]) => (
          <label key={key}>
            <input
              type="checkbox"
              checked={form[key]}
              onChange={(e) => setForm({ ...form, [key]: e.currentTarget.checked })}
            />
            {title}
          </label>
        ))}
      </div>
      <label for="terms">项目术语表</label>
      <textarea
        id="terms"
        rows={4}
        placeholder={'harbor = 港口 | 海港\nrescue boat = 救生艇'}
        maxLength={16000}
        value={form.glossary}
        onInput={(e) => setForm({ ...form, glossary: e.currentTarget.value })}
      />
      <p>
        每行写「原词 = 译法 | 备选」。最多 100
        个原词，不区分大小写。修改某条规则会清除该规则下的保留说明，可撤销。
      </p>
      {problem && (
        <p class="error" role="alert">
          {problem}
        </p>
      )}
      <div class="qa-foot">
        <button class="ghost" onClick={() => setForm({ ...defaultQuality })}>
          使用默认值
        </button>
        <button onClick={cancel}>取消</button>
        <button class="primary" onClick={submit}>
          应用规则
        </button>
      </div>
    </section>
  )
}
function Finding({
  p,
  item,
  edit,
  annotate,
}: Pick<Inputs, 'p' | 'edit' | 'annotate'> & { item: Issue }) {
  const [input, setInput] = useState<string | null>(null)
  const { row, rule, note, message, neighbor } = item
  const cue = p.next[row]
  const preview = (i: number) => (
    <div class="qa-preview">
      <p dir="auto">{p.next[i].text}</p>
      <strong dir="auto">{p.decisions[i].text || '还没有译文'}</strong>
    </div>
  )
  const label = indexText(row) + ' ' + titles[rule]
  return (
    <li class={note ? 'qa-handled' : ''}>
      <div class="qa-item-head">
        <span>{titles[rule]}</span>
        <b class="mono">{indexText(row)}</b>
        <small>{stamp(cue.from)}</small>
        <button class="ghost short" aria-label={'前往 ' + indexText(row)} onClick={() => edit(row)}>
          前往
          <ArrowRight />
        </button>
      </div>
      <p>{message}</p>
      {preview(row)}
      {neighbor !== undefined && (
        <details>
          <summary>和 {indexText(neighbor)} 合看数字相同，展开核对译序</summary>
          {preview(neighbor)}
        </details>
      )}
      {note ? (
        <div class="qa-reason">
          <span>保留说明　{note}</span>
          <button class="ghost short" onClick={() => annotate(row, rule)}>
            <Undo2 />
            恢复提醒
          </button>
        </div>
      ) : input === null ? (
        <button class="short" title={'注明保留原因 ' + label} onClick={() => setInput('')}>
          注明保留原因
        </button>
      ) : (
        <div class="qa-add">
          <input
            type="text"
            maxLength={180}
            aria-label="保留原因"
            value={input}
            placeholder="例如，按口播顺序移动了数字"
            onInput={(e) => setInput(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (!e.isComposing && e.key === 'Enter' && input.trim()) {
                e.preventDefault()
                annotate(row, rule, input)
              }
            }}
          />
          <button class="short" aria-label="取消说明" onClick={() => setInput(null)}>
            <X />
          </button>
          <button
            class="primary short"
            disabled={!input.trim()}
            onClick={() => annotate(row, rule, input)}
          >
            <Check />
            保留
          </button>
        </div>
      )}
    </li>
  )
}
export function QualityPanel({ p, items, base, edit, annotate, configure }: Inputs) {
  const [settings, setSettings] = useState(false)
  const [done, setDone] = useState(false)
  const [filter, setFilter] = useState<Rule | ''>('')
  const [limit, setLimit] = useState(25)
  const open = items.filter((i) => !i.note).length
  const subset = items.filter((i) => !!i.note === done)
  const visible = filter ? subset.filter((i) => i.rule === filter) : subset
  const count = p.decisions.filter((d) => !d.text.trim()).length
  function changeTab(n: boolean) {
    setDone(n)
    setFilter('')
    setLimit(25)
  }
  if (settings)
    return (
      <div class="dialog-body qa-body">
        <Settings
          p={p}
          save={(value) => {
            configure(value)
            setSettings(false)
            changeTab(false)
          }}
          cancel={() => setSettings(false)}
        />
      </div>
    )
  return (
    <div class="dialog-body qa-body">
      <div class="qa-intro">
        <div>
          <strong>检查 {p.next.length} 条字幕</strong>
          <p>{count ? `${count} 条空译只检查时间。` : '包含草稿与已复用译文。'}提醒不影响导出状态。</p>
        </div>
        <button class="short" onClick={() => setSettings(true)}>
          <SlidersHorizontal />
          规则设置
        </button>
      </div>
      <div class="qa-filters">
        <div class="toggle">
          <button aria-pressed={!done} class={!done ? 'active' : ''} onClick={() => changeTab(false)}>
            待核对 <b>{open}</b>
          </button>
          <button aria-pressed={done} class={done ? 'active' : ''} onClick={() => changeTab(true)}>
            已说明 <b>{items.length - open}</b>
          </button>
        </div>
        <select
          aria-label="筛选质检规则"
          value={filter}
          onChange={(e) => {
            setFilter(e.currentTarget.value as Rule | '')
            setLimit(25)
          }}
        >
          <option value="">全部规则</option>
          {rules.map((k) => (
            <option value={k} key={k}>
              {titles[k]} ({subset.filter((i) => i.rule === k).length})
            </option>
          ))}
        </select>
      </div>
      <ul class="qa-list" key={String(done) + filter} aria-label="质检结果">
        {visible.slice(0, limit).map((item) => (
          <Finding key={item.row + '/' + item.rule} p={p} item={item} edit={edit} annotate={annotate} />
        ))}
        {limit < visible.length && (
          <li>
            <button class="wide" onClick={() => setLimit(limit + 25)}>
              再显示 25 项
            </button>
          </li>
        )}
        {!visible.length && (
          <li class="qa-empty">
            <ClipboardCheck />
            <strong>
              {filter ? '这条规则下没有记录' : done ? '还没有保留说明' : '当前没有待核对的提醒'}
            </strong>
            {!filter && !done && <p>请另外核对语义、说话人及客户要求。</p>}
          </li>
        )}
      </ul>
      <div class="qa-foot">
        <small>
          {p.quality.maxWidth ? `每行上限 ${p.quality.maxWidth} 字` : '未设置单行上限'} ·{' '}
          {p.quality.glossary.trim() ? '已应用术语表' : '未设置术语'}
        </small>
        <button
          class="short"
          onClick={() =>
            download(
              base + '.quality.json',
              JSON.stringify({ format: 'cuepatch-quality/1', ...qualityReport(p, items) }, null, 2),
            )
          }
        >
          <Download />
          下载质检记录
        </button>
      </div>
    </div>
  )
}

export function QualitySummary({ issues, open }: { issues: Issue[]; open: () => void }) {
  const pending = issues.filter((i) => !i.note)
  const rows = new Set(pending.map((i) => i.row)).size
  return (
    <button class={`qa-summary ${pending.length ? 'qa-pending' : ''}`} onClick={open}>
      <ClipboardCheck />
      <span>
        {pending.length ? `${rows} 条有 ${pending.length} 项质检提醒` : '暂无待核对的质检提醒'}
      </span>
      <span>查看质检</span>
      <ArrowRight />
    </button>
  )
}
