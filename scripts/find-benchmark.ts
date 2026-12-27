import assert from 'node:assert/strict'
import { align } from '../src/align.ts'
import type { Match } from '../src/align.ts'
import type { Cue } from '../src/srt.ts'
import { buildFinder } from '../src/suggestions.ts'

// Designed source labels, never volunteer data. A variable-length transcript
// mixes recuts, modified numbers, dialogue, material without a predecessor.
const seed = 91317
let rng = seed
function pick(line: string) {
  const choices = line.split('|')
  rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0
  return choices[rng % choices.length]
}
const old: Cue[] = [],
  next: Cue[] = []
type Type = 'fragment' | 'revision' | 'three' | 'chinese' | 'unrelated' | 'repeated'
const truth: { span: number[]; type: Type }[] = []
function put(list: Cue[], text: string) {
  const from = list.length * (list === old ? 2400 : 1860)
  list.push({ from, to: from + 1750, text })
}
function add(type: Type, text: string, ...span: number[]) {
  put(next, text)
  truth.push({ span, type })
}
for (let k = 0; k < 180; k++) {
  const i = old.length
  const place = pick(
    'quarry|carriage|landing|southern quay|lighthouse|signal hut|railway station|silo|depot|junction|ridge|cove|riverbank',
  )
  const person = pick('Amal|Rae|June|Cristina|Jeff|Sven|Imani|Alain|Jae|Toni|Jules|Camille|Bo')
  const gear = pick(
    'lamp|radio|green flag|old rope|package|supply box|chart|spare engine|red cable|paint|pump',
  )
  const num = 1000 + k
  if (k % 5 === 0) {
    put(old, `The night before ${person} arrived at the ${place},`)
    put(old, `the ${gear} from unit ${num} was sent by mistake.`)
    add('fragment', `The night before ${person} arrived`, i)
    add('fragment', `at the ${place}, the ${gear} from unit ${num}`, i, i + 1)
    add('fragment', 'was sent by mistake.', i + 1)
  } else if (k % 5 === 1) {
    put(old, `Check your inventory. ${person} has taken ${num} pairs of`)
    put(old, `gloves and a ${gear} to the ${place} again.`)
    add('revision', `${person} has taken ${num + 200} pairs of gloves and a ${gear}`, i, i + 1)
    add(
      'unrelated',
      pick(
        'No cars beyond this point.|I can already smell the flowers.|Hunger made them nervous.|Please make sure the children are asleep.|How quickly the sun sets here.',
      ),
    )
  } else if (k % 5 === 2) {
    put(old, `${num}号船从北岸出发，`)
    put(old, `驶过浮标，在黄昏前进入${num + 7}号船闸。`)
    add('chinese', `北岸出发驶过浮标在黄昏前进入${num + 7}号船闸`, i, i + 1)
    add('unrelated', pick('早晨的商店还未开门。|这道题还有别的解法吗？|风沙很大，别忘了带眼镜。'))
  } else if (k % 5 === 3) {
    put(old, `A note from ${person} says the ${gear}`)
    put(old, `will reach the ${place}`)
    put(old, `on service number ${num}. Bring the map!`)
    add('three', `the ${gear} will reach the ${place} on service number ${num}`, i, i + 1, i + 2)
  } else {
    for (const track of [old, next]) put(track, `Inspection ${num} by ${person}.`)
    truth.push({ type: 'fragment', span: [i] })
    put(old, 'All right.')
    add('repeated', 'All right.', i + 1)
  }
}
const matches = align(old, next)
const finder = buildFinder(old, next, matches)
const result: Record<
  string,
  { pending: number; previous: number; first: number; top3: number; shown: number }
> = Object.create(null)
let auto = 0,
  wrongAuto = 0
const same = (a: number[], b: number[]) => a.length === b.length && a.every((x, i) => x === b[i])
assert.equal(truth.length, next.length)
truth.forEach(({ span, type }, i) => {
  if (matches[i].kind === 'exact') {
    auto++
    if (!same(span, matches[i].old)) wrongAuto++
    return
  }
  const m = (result[type] ??= { pending: 0, previous: 0, first: 0, top3: 0, shown: 0 })
  const options = finder.suggest(i)
  if (
    process.argv.includes('--inspect') &&
    span.length &&
    (!options.length || !same(options[0].old, span))
  )
    console.error(
      JSON.stringify({ i, want: span, got: options.map((c) => c.old), phrase: next[i].text }),
    )
  m.pending++
  m.previous += Number(!!span.length && same(span, matches[i].old))
  m.first += Number(!!options.length && same(span, options[0].old))
  m.top3 += Number(options.some(({ old }) => same(span, old)))
  m.shown += Number(!!options.length)
})
assert.equal(wrongAuto, 0)

function large(style: 'rare' | 'repeat' | 'edited') {
  const base = Array.from({ length: 12000 }, (_, i) => ({
    text:
      style === 'repeat'
        ? 'Signal repeated across the cabin.'
        : `The service code is ${100013 * i + 23}. Proceed along the western bank to berth ${i + 1}.`,
    from: i * 2100,
    to: i * 2100 + 1650,
  }))
  const changed = base.map((c) => ({
    ...c,
    text:
      style === 'repeat'
        ? 'repeated across the cabin'
        : c.text.slice(4, -8).replace('western', style === 'edited' ? 'eastern' : 'western'),
  }))
  const m: Match[] = base.map(() => ({ kind: 'manual', old: [] }))
  const start = performance.now()
  const f = buildFinder(base, changed, m)
  const buildMs = performance.now() - start
  const samples = [],
    trials = 400
  let first = 0
  for (let k = 0; k < trials; k++) {
    const row = (k * 1193 + 500) % base.length
    const tick = performance.now()
    const hits = f.suggest(row)
    samples.push(performance.now() - tick)
    if (hits.length && same(hits[0].old, [row])) first++
  }
  samples.sort((a, b) => a - b)
  assert.equal(first, trials, 'Search lost the known row in the 12,000-cue ' + style + ' test')
  const ms = (n: number) => Number(n.toFixed(3))
  return {
    style,
    rows: base.length,
    buildMs: ms(buildMs),
    postingBytes: f.indexBytes,
    trials,
    first,
    p50: ms(samples[200]),
    p95: ms(samples[380]),
    worst: ms(samples.at(-1)!),
  }
}
assert.equal(result.unrelated.shown, 0, 'Unrelated addition should not show a guessed fragment')
for (const category of ['fragment', 'chinese', 'three', 'revision', 'repeated']) {
  assert.equal(result[category].top3, result[category].pending, 'Regression in ' + category)
}
console.log(
  JSON.stringify(
    {
      seed,
      old: old.length,
      revised: next.length,
      auto,
      wrongAuto,
      result,
      search: [large('rare'), large('repeat'), large('edited')],
    },
    null,
    2,
  ),
)
