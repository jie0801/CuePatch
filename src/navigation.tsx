import { useState, useEffect, useMemo, useRef } from 'preact/hooks'
import {
  Search,
  SlidersHorizontal,
  ChevronLeft,
  ChevronRight,
  CheckCheck,
  ListFilter,
  ListMinus,
  LocateFixed,
  X,
} from 'lucide-preact'
import { indexText, labels, statusLabel } from './presentation.ts'
import { stamp } from './srt.ts'
import { tally } from './session.ts'
import type { Project, Status } from './project.ts'
import { unreferenced } from './project.ts'
import type { Kind } from './align.ts'

type NavProps = { p: Project; cursor: number; jump: (i: number) => void }

const pageSize = 80
export function Navigator({
  p,
  cursor,
  jump,
  openUnused,
  hide,
}: NavProps & {
  openUnused: () => void
  hide: () => void
}) {
  const [filter, setFilter] = useState<'all' | 'pending' | 'done'>('all')
  const [kind, setKind] = useState<Kind | ''>('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const ref = useRef<HTMLDivElement>(null)
  const counts = tally(p.decisions)
  const items = useMemo(() => {
    const q = query.toLowerCase().trim()
    return p.next.flatMap((cue, i) => {
      const d = p.decisions[i],
        m = p.matches[i]
      if (
        (filter === 'pending' && d.status !== 'pending') ||
        (filter === 'done' && d.status === 'pending')
      )
        return []
      if (kind && kind !== m.kind) return []
      if (q && !(indexText(i) + ' ' + cue.text + '\n' + d.text).toLowerCase().includes(q)) return []
      return [i]
    })
  }, [query, filter, kind, p.next, p.decisions])
  const position = items.indexOf(cursor)
  const pages = Math.max(1, Math.ceil(items.length / pageSize))
  const visiblePage = Math.min(page, pages - 1)
  useEffect(() => {
    if (position >= 0) setPage(Math.floor(position / pageSize))
  }, [cursor, position, filter, kind, query])
  useEffect(() => {
    const list = ref.current
    const selected = list?.querySelector<HTMLElement>('[aria-current="true"]')
    if (!list) return
    if (!selected) {
      list.scrollTop = 0
      return
    }
    const row = selected.getBoundingClientRect(),
      bounds = list.getBoundingClientRect()
    if (row.top < bounds.top || row.bottom > bounds.bottom)
      list.scrollTop += row.top - bounds.top - list.clientHeight / 3
  }, [cursor, visiblePage, position, query, filter, kind])
  function reset() {
    setFilter('all')
    setQuery('')
    setKind('')
    setPage(Math.floor(cursor / pageSize))
  }
  return (
    <>
      <div class="nav-top">
        <div class="line">
          <h2>字幕列表</h2>
          <button class="ghost short" onClick={openUnused} title="查看没有引用的旧字幕">
            <ListMinus />
            未引用旧句 {unreferenced(p).length}
          </button>
          <button class="icon mobile" onClick={hide} aria-label="关闭列表">
            <X />
          </button>
        </div>
        <div class="toggle">
          <button
            class={filter === 'all' ? 'active' : ''}
            onClick={() => {
              setFilter('all')
              setPage(0)
            }}
          >
            全部 <b>{p.next.length}</b>
          </button>
          <button
            class={filter === 'pending' ? 'active' : ''}
            onClick={() => {
              setFilter('pending')
              setPage(0)
            }}
          >
            待复核 <b>{counts.pending}</b>
          </button>
          <button
            class={filter === 'done' ? 'active' : ''}
            onClick={() => {
              setFilter('done')
              setPage(0)
            }}
          >
            已完成 <b>{p.next.length - counts.pending}</b>
          </button>
        </div>
        <div class="search-row">
          <div class="search flex1">
            <Search />
            <input
              type="search"
              aria-label="搜索字幕"
              placeholder="搜索原文、译文或编号"
              value={query}
              onInput={(e) => {
                setQuery(e.currentTarget.value)
                setPage(0)
              }}
            />
          </div>
          <label class={`button icon selector ${kind ? 'selected' : ''}`} title="按改动类型筛选">
            <SlidersHorizontal />
            <select
              aria-label="改动类型"
              value={kind}
              onChange={(e) => {
                setKind(e.currentTarget.value as Kind | '')
                setPage(0)
              }}
            >
              <option value="">全部类型</option>
              {Object.entries(labels).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
        </div>
        {kind && (
          <button class="ghost short" onClick={() => setKind('')}>
            <ListFilter />
            {labels[kind]}
            <X />
          </button>
        )}
      </div>
      <div class="rows" ref={ref}>
        {items.slice(visiblePage * pageSize, (visiblePage + 1) * pageSize).map((i) => {
          const { status, text } = p.decisions[i],
            cue = p.next[i],
            type = p.matches[i].kind
          return (
            <button key={i} class="row" aria-current={cursor === i} onClick={() => jump(i)}>
              <div class="row-meta">
                <span class={`dot ${status}`} />
                <strong class="mono">{indexText(i)}</strong>
                <time class="mono">{stamp(cue.from).slice(0, -4)}</time>
                <span class={`badge ${status}`}>
                  {status === 'pending'
                    ? type === 'exact'
                      ? '待复核'
                      : text
                        ? '草稿'
                        : labels[type]
                    : statusLabel[status]}
                </span>
              </div>
              <div dir="auto" class="clip">
                {cue.text}
              </div>
            </button>
          )
        })}
        {!items.length && (
          <div class="nothing">
            <CheckCheck />
            {filter === 'pending' && !counts.pending ? '所有字幕已复核' : '没有符合条件的字幕'}
            <button class="ghost" onClick={reset}>
              显示全部
            </button>
          </div>
        )}
      </div>
      {pages > 1 && (
        <div class="pages">
          <button disabled={!visiblePage} aria-label="上一页" onClick={() => setPage(visiblePage - 1)}>
            <ChevronLeft />
          </button>
          {visiblePage + 1} / {pages}
          <button
            disabled={visiblePage === pages - 1}
            aria-label="下一页"
            onClick={() => setPage(visiblePage + 1)}
          >
            <ChevronRight />
          </button>
        </div>
      )}
      {(position < 0 || Math.floor(position / pageSize) !== visiblePage) && (
        <button class="locate ghost" onClick={reset}>
          <LocateFixed />
          定位当前字幕 {indexText(cursor)}
        </button>
      )}
    </>
  )
}

const colors: Record<Status, string> = { pending: '#eda633', auto: '#37ad97', approved: '#5672e8' }
const timeLabel = (ms: number) => stamp(ms).slice(ms >= 3600000 ? 0 : 3, 8)
export function Timeline({ p, cursor, jump }: NavProps) {
  const counts = tally(p.decisions)
  const total = p.next.length
  const scale = useMemo(() => p.next.reduce((t, c) => Math.max(t, c.to), 1), [p.next])
  const ref = useRef<HTMLCanvasElement>(null)
  const current = p.next[cursor]
  const pos = (current.from + current.to) / 2 / scale
  useEffect(() => {
    const canvas = ref.current!
    const ctx = canvas.getContext('2d')!
    function draw() {
      const dpr = window.devicePixelRatio || 1
      const width = canvas.clientWidth
      canvas.width = Math.round(width * dpr)
      canvas.height = 36 * dpr
      ctx.scale(dpr, dpr)
      ctx.fillStyle = '#d9deea'
      for (let x = 0; x < width; x += 8) ctx.fillRect(x, 2, 1, x % 40 === 0 ? 7 : 4)
      const paint = (i: number) => {
        const { from, to } = p.next[i]
        const x = Math.floor((from * width) / scale)
        const dx = Math.max(1, Math.floor((to * width) / scale) - x - 1)
        ctx.fillStyle = colors[p.decisions[i].status]
        ctx.beginPath()
        ctx.roundRect(x, 14, dx, 17, Math.min(2.5, dx / 2))
        ctx.fill()
      }
      for (let i = 0; i < total; ++i) if (p.decisions[i].status !== 'pending') paint(i)
      for (let i = 0; i < total; ++i) if (p.decisions[i].status === 'pending') paint(i)
    }
    const observer = new ResizeObserver(draw)
    observer.observe(canvas)
    draw()
    return () => observer.disconnect()
  }, [p.next, p.decisions])
  function nearest(x: number) {
    const { left, width } = ref.current!.getBoundingClientRect()
    const ms = ((x - left) / width) * scale
    const distance = (i: number) => Math.max(0, p.next[i].from - ms, ms - p.next[i].to)
    let best = 0
    for (let i = 1; i < total && p.next[i - 1].from <= ms; i++) {
      if (distance(i) < distance(best)) best = i
    }
    return best
  }
  return (
    <section class="timeline">
      <div class="line">
        <h2>
          复核进度{' '}
          <strong class="mono">
            {total - counts.pending}
            <span> / {total}</span>
          </strong>
        </h2>
        <div class="legend">
          {(['auto', 'approved', 'pending'] as const).map((key) => (
            <span key={key}>
              <i class={`dot ${key}`} />
              {statusLabel[key]} <b>{counts[key]}</b>
            </span>
          ))}
        </div>
      </div>
      <div class="ruler">
        <canvas
          ref={ref}
          role="slider"
          tabIndex={0}
          aria-label="跳转到字幕"
          aria-valuemin={1}
          aria-valuemax={total}
          aria-valuenow={cursor + 1}
          aria-valuetext={indexText(cursor) + ' ' + stamp(current.from)}
          onClick={(e) => jump(nearest(e.clientX))}
          onMouseMove={(e) => {
            const i = nearest(e.clientX)
            e.currentTarget.title = indexText(i) + '  ' + p.next[i].text.slice(0, 100)
          }}
          onKeyDown={(e) => {
            const targets: Record<string, number> = {
              ArrowRight: cursor + 1,
              ArrowLeft: cursor - 1,
              Home: 0,
              End: total - 1,
            }
            if (Object.hasOwn(targets, e.key)) {
              e.preventDefault()
              jump(targets[e.key])
            }
          }}
        />
        <div class="playhead" style={{ left: pos * 100 + '%' }} />
      </div>
      <div class="ticks mono">
        {[0, 0.25, 0.5, 0.75, 1].map((t) => (
          <span key={t}>{timeLabel(t * scale)}</span>
        ))}
      </div>
    </section>
  )
}
