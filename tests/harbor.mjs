import { writeSrt } from '../src/srt.ts'

const context = [
  'Call the harbour master.',
  'Understood.',
  'The pumps are ready.',
  'Check the lights.',
  'Understood.',
  'Lower the rope.',
]
export const old = [
  'During the storm, the rescue boat',
  'passed the green buoy',
  'and reached the north pier at dawn.',
  ...context,
]
export const revised = [
  'During the storm,',
  'the rescue boat passed the green buoy and reached',
  'the north pier at dawn.',
  ...context,
]
export const translation = [
  '风暴中，救生艇',
  '驶过绿色浮标，',
  '黎明时抵达了北码头。',
  '请联系港务长。',
  '收到。',
  '水泵已就位。',
  '检查灯光。',
  '明白。',
  '放下绳索。',
]
export const final = [
  '风暴中，',
  '救生艇驶过绿色浮标，',
  '黎明时分抵达北码头。',
  ...translation.slice(3),
]
export function track(lines, step = 2800) {
  return writeSrt(lines.map((text, i) => ({ from: i * step, to: i * step + step - 230, text })))
}
export const harbor = [track(old), track(translation), track(revised)]
