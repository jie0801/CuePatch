// Portable, deterministic archive. Include only the source tree, examples,
// release evidence and self-contained builds. Exclude local test inputs.
import assert from 'node:assert/strict'
import { readdir, readFile, lstat, mkdir, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { zipSync, unzipSync } from 'fflate'

process.chdir(fileURLToPath(new URL('../', import.meta.url)))
const hash = (b) => createHash('sha256').update(b).digest('hex')
const folders = ['src', 'scripts', 'tests', 'docs', 'examples', 'dist']
const files = [
  'README.md',
  'README.zh-CN.md',
  'LICENSE',
  '.gitignore',
  '.prettierrc.json',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
]
const { version } = JSON.parse(await readFile('package.json', 'utf8'))
assert.match(version, /^\d+\.\d+\.\d+$/)
assert.equal(JSON.parse(await readFile('package-lock.json', 'utf8')).version, version)
async function walk(root) {
  assert.ok((await lstat(root)).isDirectory(), root)
  for (const item of await readdir(root, { withFileTypes: true })) {
    const name = root + '/' + item.name
    if (item.isDirectory()) await walk(name)
    else if (
      item.isFile() &&
      /\.(?:[cm]?js|ts|tsx|css|html|srt|vtt|md|txt|gif|png|json|csv)$/i.test(name)
    )
      files.push(name)
    else throw new Error('Unexpected item under release tree: ' + name)
  }
}
for (const root of folders) await walk(root)
const entries = Object.create(null)
for (const file of files.sort()) {
  assert.ok((await lstat(file)).isFile(), file)
  assert.ok(!file.includes('..') && !file.includes('\\') && !path.isAbsolute(file))
  const data = await readFile(file)
  if (file.endsWith('.md')) {
    for (const [, uri] of data.toString().matchAll(/\]\(([^)]+)\)/g)) {
      if (/^(https?:|#)/.test(uri)) continue
      const dest = path.posix.normalize(path.posix.join(path.posix.dirname(file), uri.split('#')[0]))
      assert.ok(files.includes(dest), file + ' has broken local link ' + dest)
    }
  }
  if (file.endsWith('.html')) {
    assert.ok(
      file === 'dist/CuePatch.html' ||
        file === 'dist/CuePatch.en.html' ||
        file === 'dist/CuePatch-Study.html',
    )
    assert.ok(data.toString().includes("connect-src 'none'"))
  }
  entries['CuePatch/' + file] = new Uint8Array(data)
}
for (const file of ['dist/CuePatch.html', 'dist/CuePatch.en.html', 'dist/CuePatch-Study.html'])
  assert.ok(entries['CuePatch/' + file])
const bytes = zipSync(entries, { level: 6, mtime: new Date(2020, 0, 1) })
const decoded = unzipSync(bytes)
assert.deepEqual(Object.keys(decoded).sort(), Object.keys(entries).sort())
for (const key in entries) assert.equal(hash(decoded[key]), hash(entries[key]))
await mkdir('test-results', { recursive: true })
const target = `test-results/CuePatch-${version}.zip`
await writeFile(target, bytes)
assert.equal(hash(await readFile(target)), hash(bytes))
console.log(JSON.stringify({ target, entries: files.length, bytes: bytes.length, sha256: hash(bytes) }))
