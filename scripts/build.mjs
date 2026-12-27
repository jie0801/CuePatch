import { build } from 'esbuild'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

process.chdir(fileURLToPath(new URL('../', import.meta.url)))
const read = (file) => readFile(file, 'utf8')
const license = await read('LICENSE')
const dependencies = JSON.parse(await read('package.json')).dependencies
const notices = await Promise.all(
  Object.keys(dependencies).map(
    async (pkg) =>
      pkg +
      ' ' +
      dependencies[pkg] +
      '\n' +
      (await read('node_modules/' + pkg + (pkg === 'webvtt-parser' ? '/LICENSE.md' : '/LICENSE'))),
  ),
)
const files = await Promise.all(
  ['lighthouse.v1.en.srt', 'lighthouse.v1.zh.srt', 'lighthouse.v2.en.srt'].map(async (name) => ({
    name,
    raw: await read('examples/' + name),
  })),
)
for (const study of [false, true]) {
  const { outputFiles } = await build({
    entryPoints: [study ? 'src/study/index.tsx' : 'src/app.tsx'],
    bundle: true,
    minify: true,
    write: false,
    charset: 'utf8',
    target: 'es2022',
    define: { DEMO_FILES: JSON.stringify(files), NOTICES: JSON.stringify(notices.join('\n\n')) },
  })
  const js = outputFiles[0].text.replace(/<\/script/gi, '<\\/script')
  const css =
    (await read('src/style.css')) +
    (study
      ? await read('src/study/study.css')
      : (await read('src/quality.css')) + (await read('src/merge.css')))
  const html = `<!doctype html>
<!-- CuePatch
${license}-->
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; connect-src 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>${study ? '译轨 · 效率实验' : '译轨 · CuePatch'}</title>
<style>${css}</style>
</head>
<body><div id="app"></div><script>${js}</script></body>
</html>`
  await mkdir('dist', { recursive: true })
  const dest = study ? 'dist/CuePatch-Study.html' : 'dist/CuePatch.html'
  await writeFile(dest, html)
  console.log(`${dest}   ${(Buffer.byteLength(html) / 1024).toFixed(1)} KiB`)
}
