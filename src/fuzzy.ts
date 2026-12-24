export function score(path: string, query: string): number {
  if (!query) return 1
  const text = path.toLowerCase()
  const name = path.lastIndexOf('/') + 1
  let total = 0
  for (const part of query.toLowerCase().split(/\s+/).filter(Boolean)) {
    const inName = text.indexOf(part, name)
    if (inName >= 0) {
      total += 100 + part.length * 4 - (inName - name) - (text.length - name) * 0.1 + (inName === name ? 30 : 0)
      continue
    }
    const anywhere = text.lastIndexOf(part)
    if (anywhere >= 0) {
      total += 50 + part.length * 2
      continue
    }
    let at = -1
    let points = 0
    let run = 0
    for (const ch of part) {
      const next = text.indexOf(ch, at + 1)
      if (next < 0) return 0
      run = next === at + 1 ? run + 1 : 0
      points += run * 2 + (next === name || /[/._-]/.test(text[next - 1] ?? '/') ? 4 : 0)
      at = next
    }
    total += 1 + points
  }
  return total - text.length * 0.02
}

export function rank(paths: string[], query: string, limit = 60): string[] {
  const clean = query.trim()
  if (!clean) return paths.slice(0, limit)
  const scored: [string, number][] = []
  for (const p of paths) {
    const s = score(p, clean)
    if (s > 0) scored.push([p, s])
  }
  return scored
    .sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)
    .slice(0, limit)
    .map(s => s[0])
}

export function patch(before: string, after: string): { from: number; to: number; insert: string } | null {
  if (before === after) return null
  let from = 0
  const most = Math.min(before.length, after.length)
  while (from < most && before[from] === after[from]) from++
  let tail = 0
  while (tail < most - from && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++
  return { from, to: before.length - tail, insert: after.slice(from, after.length - tail) }
}
