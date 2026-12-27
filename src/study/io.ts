import { zipSync, strToU8 } from 'fflate'
import { download, readFile } from '../presentation.ts'
import { pairFiles, ensure } from './protocol.ts'
import type { Packet, Run, Blind } from './protocol.ts'
export const fmt = (n: number | null) => (n === null ? '—' : (n * 100).toFixed(1) + '%')
export const fmtSaving = (n: number | null) => {
  if (n !== null && fmt(n) === '25.0%' && n + Number.EPSILON < 0.25) return '<25.0%'
  return fmt(n)
}
export const two = (n: number) => String(n).padStart(2, '0')
export const methodName = { usual: '常用工具', cuepatch: '译轨' }
export const json = (name: string, data: unknown) =>
  download(name + '.json', JSON.stringify(data, null, 2))
export async function readJson(f: File, limit = 8 * 1024 * 1024) {
  const s = await readFile(f, limit)
  try {
    return JSON.parse(s)
  } catch {
    throw new Error('JSON 无法读取，请选择本工具下载的原始文件')
  }
}
export function zip(name: string, files: Record<string, string>) {
  const parts = Object.fromEntries(Object.entries(files).map(([path, raw]) => [path, strToU8(raw)]))
  const data = zipSync(parts, { level: 4 })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([new Uint8Array(data)], { type: 'application/zip' }))
  a.download = name + '.zip'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
}
export function materialFiles(packet: Packet, includeConfig = false) {
  const files: Record<string, string> = {}
  packet.pairs.forEach((pair, i) => {
    for (const clip of ['A', 'B'] as const) {
      for (const f of pairFiles(pair[clip])) files[`${two(i + 1)}/${clip}/${f.name}`] = f.raw
    }
  })
  if (includeConfig) {
    const data = JSON.stringify(packet)
    ensure(
      new TextEncoder().encode(data).length <= 64 * 1024 * 1024,
      '实验包超过 64 MiB，请减少单个片段长度',
    )
    files['plan.json'] = JSON.stringify(packet.plan, null, 2)
    files['tasks.cuepack.json'] = data
  }
  return files
}
export function outputFiles(runs: Run[], blinds: Blind[]) {
  const files: Record<string, string> = {}
  for (const r of runs) files[`timing/${r.key}.time.json`] = JSON.stringify(r, null, 2)
  for (const b of blinds) files[`blind/${b.key}.blind.json`] = JSON.stringify(b)
  return files
}
export function elapsed(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(two).join(':')
}
