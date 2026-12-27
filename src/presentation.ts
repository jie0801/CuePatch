import type { Kind } from './align.ts'
import type { Decision, Status } from './project.ts'

export const labels: Record<Kind, string> = {
  exact: '原文一致',
  context: '语境待核',
  moved: '顺序变化',
  repeat: '重复句',
  edited: '原文改动',
  added: '未对齐',
  merge: '合并',
  split: '拆分',
  manual: '需查找',
}
export const hints: Record<Kind, string> = {
  exact: '两版原文各出现一次，文字和相对顺序一致。请结合上下文检查译意。',
  context: '文字相同，但周围找不到足够的对应句。请核对说话人和语境。',
  moved: '文字相同，顺序有变化。请检查新语境下的译文。',
  repeat: '这句话出现多次。参考上下文，核对旧译是否适用。',
  edited: '原文有变化，请核对高亮部分，再修改译文。',
  added: '可能是新加的字幕。请补译，也可以查找旧译。',
  merge: '两条旧字幕合为一句。请检查衔接和标点。',
  split: '一条旧字幕拆成两句。只保留与本条对应的译文。',
  manual: '改动区间较长，已停止自动比对。请查找旧译或手动补译。',
}
export const statusLabel: Record<Status, string> = {
  auto: '已复用',
  approved: '已确认',
  pending: '待复核',
}
export const indexText = (i: number) => '#' + String(i + 1).padStart(3, '0')

export function nextPending(decisions: Decision[], index: number) {
  for (let d = 1; d <= decisions.length; ++d) {
    const i = (index + d) % decisions.length
    if (decisions[i].status === 'pending') return i
  }
  return -1
}

export function download(name: string, value: string, type = 'application/json') {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([value], { type: type + ';charset=utf-8' }))
  link.download = name
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}

export async function readFile(file: File, limit: number, preserveBom = false) {
  if (file.size > limit) throw new Error(`文件过大，单个文件上限 ${limit / 1048576} MiB`)
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: preserveBom }).decode(
      await file.arrayBuffer(),
    )
  } catch {
    throw new Error('无法读取，请确认文件使用 UTF-8 编码。')
  }
}
