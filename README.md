# CuePatch · 译轨

**Video re-edited? Keep the subtitles you already translated.**

[**Try the live demo**](https://jie0801.github.io/CuePatch/en/) · [Download the offline editor](https://github.com/jie0801/CuePatch/releases/latest/download/CuePatch.en.html) · [中文说明](README.zh-CN.md)

CuePatch compares two cuts of your source subtitles, carries over reviewed translations to the new timeline and flags lines that need a decision. Works with SRT and WebVTT. The editor runs in your browser and keeps subtitle files on your device. Both [English](https://jie0801.github.io/CuePatch/en/) and [Chinese](https://jie0801.github.io/CuePatch/) editors are available.

**Try it without files.** In the bundled example, 11 of 18 lines carry over and 7 need review. The lighthouse now flashes every **twelve** seconds. The old translation still says **eight**.

![CuePatch highlights eight changing to twelve, reuses the old translation and skips to the next change](docs/demo-en.gif)

1. [Open the example](https://jie0801.github.io/CuePatch/en/). Line 3 is selected.
2. Click **Use previous**. In the Spanish translation, change **ocho** to **doce**.
3. Press **Ctrl + Enter**. Line 4 is unchanged, so the editor jumps to line 5.

## Bring your own revision

Choose **Import** and supply three UTF-8 files. For confidential material, download the editor and open it offline in Chrome or Edge.

| Input | Example | What to check |
| --- | --- | --- |
| Original subtitles | [Old English](examples/lighthouse.v1.en.srt) | Source before the edit |
| Reviewed translation | [Old Spanish](examples/lighthouse.v1.es.srt) | Same start and end times as the original by default |
| Revised subtitles | [New English](examples/lighthouse.v2.en.srt) | Same source language, new cut |

Review changes, splits, joins and ambiguous repeats. Save a project to resume later. Export follows the revised timing and file format once all lines are ready. Each input is limited to 4 MiB and 12,000 cues.

CuePatch works from existing subtitle text and timestamps. It needs a previous translation and does not listen to audio or generate translations. Automatic matches can miss context changes. Enable **Review every cue** to check every cue.

## Help shape the next version

Tried a real edit? [Tell us which line needed manual repair](https://github.com/jie0801/CuePatch/issues/new). Include the file format, the type of edit and what you expected. Please use invented text in public examples.

## Development

Use Node.js 24+ and Chrome. Run `npm ci --ignore-scripts`, `npm run build` and `npm test`. Open `dist/CuePatch.en.html` locally. Run `npm run test:en` to check export and project compatibility across languages. Run `npm run verify` for the full suite.

[Architecture](docs/architecture.md) · [Validation](docs/validation.md) · [Review merging](docs/v06.md) · [Roadmap](docs/roadmap.md) · [MIT license](LICENSE)
