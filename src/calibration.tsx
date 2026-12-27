import { useMemo, useState } from 'preact/hooks'
import { Check, CircleAlert, AlignHorizontalSpaceAround } from 'lucide-preact'
import { calibrate, defaults, driftRange, selectedLines } from './repair.ts'
import type { Calibration, Extract, Mapping } from './repair.ts'
import type { Cue } from './srt.ts'
import { stamp } from './srt.ts'
import { indexText } from './presentation.ts'

export function CalibrationPanel({
  old,
  translations,
  line,
  onSelect,
}: {
  old: Cue[]
  translations: Cue[]
  line: Extract
  onSelect: (config: Calibration | undefined) => void
}) {
  const [active, setActive] = useState(false)
  const [settings, setSettings] = useState(() => defaults(old, translations))
  const [accepted, setAccepted] = useState(false)
  const [page, setPage] = useState(0)
  const stats = useMemo(() => driftRange(old, translations), [old, translations])
  const preview = useMemo((): { fit?: Mapping; problem?: string; target?: Cue[] } => {
    if (!active) return {}
    try {
      const target = selectedLines(translations, line)
      return { fit: calibrate(old, target, settings), target }
    } catch (e) {
      return { problem: (e as Error).message }
    }
  }, [active, old, translations, settings, line])
  const change = (partial: Partial<Calibration>) => {
    setSettings({ ...settings, ...partial })
    setAccepted(false)
    onSelect(undefined)
    setPage(0)
  }
  function anchor(key: 'start' | 'end') {
    const pair = settings[key]
    const name = key === 'start' ? '首个' : '第二个'
    const fields = ['source', 'translation'] as const
    return (
      <div class="anchors">
        {fields.map((k) => {
          const list = k === 'source' ? old : translations
          const index = pair[k] - 1
          return (
            <label>
              {name}锚点 · {k === 'source' ? '原文' : '译文'}
              <input
                type="number"
                min="1"
                max={list.length}
                value={pair[k] || ''}
                onInput={(e) => change({ [key]: { ...pair, [k]: +e.currentTarget.value } })}
              />
              <small title={list[index]?.text} class="clip">
                {list[index]?.text || '请输入有效条号'}
              </small>
            </label>
          )
        })}
      </div>
    )
  }
  const { fit, problem, target } = preview
  return (
    <section class="calibrate">
      <div class="line">
        <strong>
          <AlignHorizontalSpaceAround />
          旧版时间码未对齐
        </strong>
        <button
          class="ghost short"
          onClick={() => {
            setActive(!active)
            change({})
          }}
        >
          {active ? '取消校准' : '诊断与校准'}
        </button>
      </div>
      {stats ? (
        <small>
          按行比较起点偏移（原文减译文） · 中位 {stats.median} ms，范围 {stats.min} 至 {stats.max} ms
        </small>
      ) : (
        <small>
          原文 {old.length} 条，译文 {translations.length} 条。请核对缺失和多余的句子。
        </small>
      )}
      {active && (
        <>
          <div class="anchors">
            <label>
              校准方式
              <select
                value={settings.mode}
                onChange={(e) => change({ mode: e.currentTarget.value as Calibration['mode'] })}
              >
                <option value="same">按原时间找缺句</option>
                <option value="offset">单点 · 固定偏移</option>
                <option value="linear">两点 · 线性漂移</option>
              </select>
            </label>
            <label>
              容差（毫秒）
              <input
                type="number"
                min="0"
                max="100"
                value={settings.tolerance}
                onInput={(e) => change({ tolerance: +e.currentTarget.value })}
              />
            </label>
          </div>
          {settings.mode !== 'same' && anchor('start')}
          {settings.mode === 'linear' && anchor('end')}
          {problem && (
            <p class="error">
              <CircleAlert />
              {problem}
            </p>
          )}
          {fit && target && (
            <>
              <b>
                匹配 {old.length - fit.unmatched.length} / {old.length} 条 · 最大误差{' '}
                {fit.residual.toFixed(1)} ms
              </b>
              <small>
                将旧译时间 × {fit.scale.toFixed(6)}，再加 {fit.offset.toFixed(1)} ms。新版时间不变。
              </small>
              {!!fit.unmatched.length && (
                <p class="notice">
                  没有旧译的原文 {fit.unmatched.slice(0, 16).map(indexText).join('、')}，会留空待译。
                </p>
              )}
              {!!fit.extra.length && (
                <details>
                  <summary>{fit.extra.length} 条旧译没有对应原文，保留在记录中</summary>
                  <div class="fit-preview">
                    {fit.extra.slice(0, 80).map((i) => (
                      <p>
                        {indexText(i)} {target[i].text}
                      </p>
                    ))}
                  </div>
                </details>
              )}
              <div class="fit-preview">
                {fit.mapping.slice(page * 16, (page + 1) * 16).map((t, k) => {
                  const i = page * 16 + k
                  return (
                    <div>
                      <small class="mono">
                        {indexText(i)} {stamp(old[i].from)}　←　
                        {t !== null ? indexText(t) + ' ' + stamp(target[t].from) : '无匹配'}
                      </small>
                      <p dir="auto">{old[i].text}</p>
                      <strong dir="auto">{t !== null ? target[t].text : '需补译'}</strong>
                    </div>
                  )
                })}
              </div>
              {old.length > 16 && (
                <div class="line">
                  <button disabled={!page} onClick={() => setPage(page - 1)}>
                    前 16 条
                  </button>
                  <small>
                    第 {page + 1} / {Math.ceil(old.length / 16)} 页
                  </small>
                  <button disabled={(page + 1) * 16 >= old.length} onClick={() => setPage(page + 1)}>
                    后 16 条
                  </button>
                </div>
              )}
              <label class="strict">
                <input
                  type="checkbox"
                  checked={accepted}
                  onChange={(e) => {
                    setAccepted(e.currentTarget.checked)
                    onSelect(e.currentTarget.checked ? settings : undefined)
                  }}
                />
                确认使用预览对应关系。所有字幕只生成草稿，必须逐条复核。
              </label>
              {accepted && (
                <small>
                  <Check />
                  已选用校准。原始文件保持不变。
                </small>
              )}
            </>
          )}
        </>
      )}
    </section>
  )
}
