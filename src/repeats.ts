import { sameClock } from './repair.ts'
import type { Project } from './project.ts'

export interface RepeatGroup {
  source: string
  translation: string
  rows: number[]
}
// Only group exact, fully stable occurrences. A group is a review shortcut,
// never an automatic change. A draft or a different old rendering vetoes it.
export function repeatGroups(p: Project): RepeatGroup[] {
  if (p.reviewAll || p.vtt || !sameClock(p.old, p.next)) return []
  const groups = new Map<string, number[]>()
  const fold = (s: string) => s.normalize('NFC')
  for (const row of p.old) {
    const source = fold(row.text)
    if (!groups.has(source)) groups.set(source, [])
  }
  p.old.forEach((c, i) => groups.get(fold(c.text))!.push(i))
  const newCounts = new Map<string, number>()
  for (const c of p.next) {
    const k = fold(c.text)
    newCounts.set(k, (newCounts.get(k) || 0) + 1)
  }
  const results: RepeatGroup[] = []
  for (const [source, rows] of groups) {
    if (rows.length < 2 || newCounts.get(source) !== rows.length) continue
    const translation = p.translations[rows[0]].text
    if (
      !translation ||
      !rows.every(
        (i) =>
          p.matches[i].kind === 'repeat' &&
          p.matches[i].old[0] === i &&
          fold(p.next[i].text) === source &&
          p.translations[i].text === translation &&
          p.decisions[i].status === 'pending' &&
          !p.decisions[i].text &&
          !p.decisions[i].origin &&
          !p.decisions[i].picked,
      )
    )
      continue
    results.push({ source, translation, rows })
  }
  return results
}
