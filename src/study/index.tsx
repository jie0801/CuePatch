import { render } from 'preact'
import { useState, useEffect } from 'preact/hooks'
import { ShieldCheck, Timer as Clock, Files, ClipboardCheck, ChartColumn } from 'lucide-preact'
import { Timer } from './timer.tsx'
import { ReviewPanel } from './review.tsx'
import { Prepare } from './prepare.tsx'
import { ReportPanel } from './report.tsx'
import { productVersion } from './protocol.ts'

declare const NOTICES: string
const steps = [
  { label: '工作计时', icon: Clock },
  { label: '登记素材', icon: Files },
  { label: '独立盲审', icon: ClipboardCheck },
  { label: '汇总结果', icon: ChartColumn },
]
function Study() {
  const [view, setView] = useState(0)
  const [locked, setLocked] = useState(false)
  useEffect(() => {
    if (!locked) return
    function prevent(e: BeforeUnloadEvent) {
      e.preventDefault()
      e.returnValue = true
    }
    window.addEventListener('beforeunload', prevent)
    return () => window.removeEventListener('beforeunload', prevent)
  }, [locked])
  return (
    <div class="research">
      <header class="topbar">
        <div class="logo">
          <Clock />
          <b>译轨</b>
          <span>效率实验</span>
        </div>
        <div class="seal">
          <ShieldCheck />
          本机处理，无自动上传
        </div>
      </header>
      <div class="study-body">
        <nav>
          {steps.map(({ label, icon: Icon }, i) => (
            <button aria-current={view === i} disabled={locked && view !== i} onClick={() => setView(i)}>
              <Icon />
              {label}
            </button>
          ))}
        </nav>
        <div hidden={view !== 0}>
          <Timer lock={setLocked} />
        </div>
        <div hidden={view !== 1}>
          <Prepare />
        </div>
        <div hidden={view !== 2}>
          <ReviewPanel lock={setLocked} />
        </div>
        <div hidden={view !== 3}>
          <ReportPanel />
        </div>
        <footer>
          译轨 {productVersion} · 本地对照实验　实验参与自愿，请使用经授权的材料。
          <details>
            <summary>开源许可</summary>
            <pre>{NOTICES}</pre>
          </details>
        </footer>
      </div>
    </div>
  )
}
render(<Study />, document.getElementById('app')!)
