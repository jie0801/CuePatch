import { writeSrt } from '../srt.ts'
import { makePacket } from './protocol.ts'
import type { Bundle } from './protocol.ts'

// Two separate, original practice scenes. No participant timing is bundled.
const creek = [
  ['Stay behind the yellow line.', '请站在黄线后面。'],
  ['The morning train is almost here.', '早班火车快到了。'],
  ['It stops here for six minutes.', '它会在这里停六分钟。', 'It stops here for nine minutes.'],
  ['The windows are covered in mist.', '车窗上满是雾气。'],
  ['I save a seat for my brother.', '我给弟弟留了个座位。'],
  ['He prefers the window.', '他喜欢靠窗坐。', 'He brought a map of the valley.'],
  ['We pass three stone bridges.', '我们经过三座石桥。'],
  ['The river disappears behind us.', '河流消失在身后。'],
  ['At the next bend, we slow down.', '到了下个弯道，我们慢了下来。'],
  ['The conductor checks our tickets.', '列车员检查了我们的车票。'],
  ['She smiles and says good morning.', '她笑着道了声早安。'],
  ['The hills are turning gold.', '山丘正染上一层金色。'],
]
const harbor = [
  ['Keep clear of the wooden ramp.', '请远离木跳板。'],
  ['The last ferry leaves at sunset.', '末班渡轮日落时出发。'],
  ['We carry our bags on deck.', '我们把包带上甲板。'],
  ['The crossing takes twenty minutes.', '渡河需要二十分钟。', 'The crossing takes thirty minutes.'],
  ['I wave to my sister on the pier.', '我朝码头上的姐姐挥手。'],
  ['There is a gull on the railing.', '栏杆上站着一只海鸥。'],
  ['The air smells like salt.', '空气里有股咸味。', 'A sailor rolls up a blue rope.'],
  ['The engine hums beneath us.', '脚下的引擎嗡嗡作响。'],
  ['A bell rings in the distance.', '远处传来钟声。'],
  ['We turn at the end of the bay.', '我们在海湾尽头转向。'],
  ['The first lights come on.', '第一批灯亮了。'],
  ['The harbor fades into the dark.', '港口消失在夜色中。'],
]
function track(rows: string[][]): Bundle {
  const render = (index: number) =>
    writeSrt(
      rows.map((r, i) => {
        const from = 4100 * i + (index === 2 ? 2330 : 640)
        return { text: r[index] || r[0], from, to: from + 3540 }
      }),
    )
  return [render(0), render(1), render(2)]
}
export function practice() {
  return makePacket(
    [{ genre: '短片', A: track(creek), B: track(harbor) }],
    1,
    true,
    '00000000000000000000000000000000',
  )
}
