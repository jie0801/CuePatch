// Regenerate the three local review files from our fictional lighthouse example.
import { readFileSync, writeFileSync } from 'node:fs'
import { openProject, approve } from '../src/project.ts'
import type { Files, Project } from '../src/project.ts'
import { readSrt } from '../src/srt.ts'
import { save } from '../src/session.ts'

const files = ['lighthouse.v1.en.srt', 'lighthouse.v1.zh.srt', 'lighthouse.v2.en.srt'].map((name) => ({
  name,
  raw: readFileSync('examples/' + name, 'utf8'),
})) as Files
const base = openProject(files)
const reference = readSrt(readFileSync('examples/expected.zh.srt', 'utf8'))
base.decisions = reference.map((c) => approve(c.text))
const local: Project = structuredClone(base),
  peer: Project = structuredClone(base)
local.decisions[4] = approve('以前我们常比谁先爬上楼。')
local.decisions[6] = approve('我一拧钥匙，黄铜齿轮就转了起来。')
peer.decisions[2] = approve('灯每十二秒闪一下。')
peer.decisions[6] = approve('我转了一下钥匙，黄铜齿轮随之转动。')
peer.decisions[7] = approve('听仔细了。')
peer.decisions[9] = { text: '夜空晴朗时，', status: 'pending' }
peer.decisions[13] = { ...peer.decisions[13], status: 'pending' }
for (const [name, p] of Object.entries({ base, local, peer })) {
  const path = 'examples/review.' + name + '.cuepatch.json'
  writeFileSync(path, save(p, 6))
  console.log(path)
}
