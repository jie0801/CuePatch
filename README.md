# CuePatch · 译轨

**Compare two subtitle files. Keep the translation when the video changes.**

[**Compare SRT or WebVTT**](https://jie0801.github.io/CuePatch/en/compare/) · [Try the translation editor](https://jie0801.github.io/CuePatch/en/) · [Download offline](https://github.com/jie0801/CuePatch/releases/latest/download/CuePatch.en.html) · [中文说明](README.zh-CN.md)

A cut, an extra line or a new timestamp can throw a line-by-line comparison off. CuePatch matches the dialogue across versions and separates wording changes from timing edits. It runs locally in your browser. No account, upload or installation.

[![Compare the word eight with twelve in the interactive subtitle example](docs/compare-en.png)](https://jie0801.github.io/CuePatch/en/compare/)

## Start with two files

Drop the previous and revised subtitles **in the same language** into the [comparison](https://jie0801.github.io/CuePatch/en/compare/). Switch between cues to check, timing changes, unchanged lines and unmatched old lines. An unmatched line may have been rewritten. Download a text report for an editor. It contains dialogue, so keep it private.

No files handy? In the example the light now flashes every **twelve** seconds, but the Spanish translation still says **eight**. Of the 18 new cues, 11 changed only in timing and 7 need a closer look. One old cue has no match.

## Continue with an existing translation

Choose **Review sample translation** in the example or **Add previous translation** for your own subtitles. Both source files stay in place.

![CuePatch highlights eight changing to twelve, reuses the old translation and skips to the next change](docs/demo-en.gif)

1. [Open the editor](https://jie0801.github.io/CuePatch/en/) at cue 3.
2. Click **Use previous**. In the Spanish translation, change **ocho** to **doce**.
3. Press **Ctrl + Enter**. Cue 4 is unchanged, so the editor jumps to cue 5.

## Bring your own revision

You can also start in the editor. Choose **Import** and supply all three UTF-8 files, or select **Compare two files** inside Import. The downloaded HTML works offline in Chrome and Edge.

| Input | Example | What to check |
| --- | --- | --- |
| Original subtitles | [Old English](examples/lighthouse.v1.en.srt) | Source before the edit |
| Reviewed translation | [Old Spanish](examples/lighthouse.v1.es.srt) | Same start and end times as the original by default |
| Revised subtitles | [New English](examples/lighthouse.v2.en.srt) | Same source language, new cut |

Review changes, splits, joins and ambiguous repeats. Save a project to resume later. Export follows the revised timing and file format once all lines are ready. Each input is limited to 4 MiB and 12,000 cues.

CuePatch works from existing subtitle text and timestamps. Only the translation workflow needs a previous translation. CuePatch does not transcribe audio or generate translations. Automatic matches can miss context changes. Enable **Review every cue** to check every cue.

## What we checked

On five [course subtitle revisions](https://github.com/huggingface/course/tree/af0c221e078e8af7002dd16998b9cb5a3b412fd3/subtitles), the two-file view flagged all 11 wording changes in 450 cues. In a separate test we removed one cue per file. Comparing by position flagged 425 following lines. CuePatch identified the five missing cues with no extra flags in those files. [Reproduce the checks and see limitations](docs/compare.md). Human editing time remains unmeasured.

## Help shape the next version

Tried a real edit? [Tell us which line needed manual repair](https://github.com/jie0801/CuePatch/issues/new). Include the file format, the type of edit and what you expected. Please use invented text in public examples.

## Development

Use Node.js 24+ and Chrome. Run `npm ci --ignore-scripts`, `npm run build` and `npm test`. Open `dist/CuePatch.en.html` locally. Run `npm run test:compare` for the two-file workflow and `npm run test:en` to check export and project compatibility across languages. Run `npm run verify` for the full suite.

[Architecture](docs/architecture.md) · [Validation](docs/validation.md) · [Review merging](docs/v06.md) · [Roadmap](docs/roadmap.md) · [MIT license](LICENSE)
