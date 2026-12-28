import { build } from 'esbuild'
import { englishEditor } from './english.mjs'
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
for (const edition of ['zh', 'en', 'study']) {
  const study = edition === 'study'
  const english = edition === 'en'
  const files = await Promise.all(
    [
      'lighthouse.v1.en.srt',
      english ? 'lighthouse.v1.es.srt' : 'lighthouse.v1.zh.srt',
      'lighthouse.v2.en.srt',
    ].map(async (name) => ({
      name,
      raw: await read('examples/' + name),
    })),
  )

  const { outputFiles } = await build({
    entryPoints: [study ? 'src/study/index.tsx' : 'src/app.tsx'],
    plugins: english ? [englishEditor(JSON.parse(await read('src/en.json')))] : [],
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
      : (await read('src/quality.css')) + (await read('src/merge.css')) + (await read('src/locale.css')))
  const description = english
    ? 'Reuse translations after a video recut. Compare SRT or WebVTT files and review changes in your browser. Try an 18-cue example.'
    : '视频重剪后复用旧译。用浏览器对比 SRT 和 WebVTT 字幕，找出改词、拆并和重复句。打开即可试用 18 条示例。'
  const html = `<!doctype html>
<!-- CuePatch
${license}-->
<html lang="${english ? 'en' : 'zh-CN'}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; connect-src 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">${
    study
      ? ''
      : `
<meta name="description" content="${description}">
<meta property="og:title" content="${english ? 'CuePatch · Reuse subtitles after a recut' : '译轨 CuePatch · 重剪后，旧译跟上了吗？'}">
<meta property="og:description" content="${description}">
<meta property="og:image" content="https://jie0801.github.io/CuePatch/${english ? 'en/' : ''}preview.png">
<link rel="alternate" hreflang="en" href="https://jie0801.github.io/CuePatch/en/">
<link rel="alternate" hreflang="zh-CN" href="https://jie0801.github.io/CuePatch/">`
  }
<title>${english ? 'CuePatch · Subtitle revision' : study ? '译轨 · 效率实验' : '译轨 · CuePatch'}</title>
<style>${css}</style>
</head>
<body><div id="app"></div><script>${js}</script></body>
</html>`
  await mkdir('dist', { recursive: true })
  const dest = english
    ? 'dist/CuePatch.en.html'
    : study
      ? 'dist/CuePatch-Study.html'
      : 'dist/CuePatch.html'
  await writeFile(dest, html)
  console.log(`${dest}   ${(Buffer.byteLength(html) / 1024).toFixed(1)} KiB`)
}
