// One-based selection from the UI or validated project file to array indices.
export function selectedRows(d: { picked?: number; pickedThrough?: number }): number[] {
  if (!d.picked) return []
  const start = d.picked
  return Array.from({ length: (d.pickedThrough ?? start) - start + 1 }, (_, i) => start - 1 + i)
}
