# Comparing two cuts · 两份字幕对比

[Open the example](https://jie0801.github.io/CuePatch/en/compare/) · [中文体验](https://jie0801.github.io/CuePatch/compare/) · [Offline editor](https://github.com/jie0801/CuePatch/releases/latest)

## What counts as a change

Use two UTF-8 files in the same source language. Each input can contain up to 12,000 cues and occupy up to 4 MiB. The comparison groups **new** cues in three ways. A separate list accounts for unused **old** cues. The last count does not belong in the new total.

| Filter | How to read it |
| --- | --- |
| Check | Edits, joins, splits, moves, unpaired new lines and uncertain matches. Inspect the suggested association. |
| Timing only | Same caption text and per-cue settings, different start or end. |
| Unchanged | Same caption text, settings and times. Repeated text can be stable in a comparison and still need a translator’s judgment. |
| Unmatched old | No new line used this old cue. A cut, rewrite or ambiguous match can all cause this. |

The two-file view compares parsed cue bodies, including WebVTT speaker tags and per-cue settings. It ignores cue IDs, file headers, notes, stylesheet and region definitions. It does not test rendering, meaning or audio sync. Different Unicode spelling, punctuation, wrapping and markup can matter. SRT and WebVTT use the [same strict import rules](v05.md) as the editor.

A downloaded text report contains cue numbers, times and dialogue, including timing-only lines. It omits unchanged lines and filenames. Treat it as confidential. **Copy demo link** copies a fixed public example URL. It never reads the current query or fragment and never includes a result. To compare offline, open the downloaded HTML and choose **Import → Compare two files**.

## Evidence from two corpora

On 2026-12-29 we compared the original English subtitle revisions of five [Hugging Face course](https://github.com/huggingface/course) videos. Each pair had matching cue times, so a direct lookup by the time range provided an independent check on wording. The [pinned script](../scripts/history.ts) records both revisions of each file.

| Course video | New cues | Changes by timestamps | Flagged in comparison | Extra lines from position comparison after one simulated deletion |
| --- | ---: | ---: | ---: | ---: |
| 00 | 103 | 1 | 1 | 98 |
| 33 | 109 | 2 | 2 | 104 |
| 41 | 81 | 4 | 4 | 76 |
| 59 | 55 | 1 | 1 | 50 |
| 62 | 102 | 3 | 3 | 97 |
| **Total** | **450** | **11** | **11** | **425** |

The last column is a **separate controlled test**. In each new track we removed cue 5, leaving all other times and words intact, and compared that copy to the unmodified track. CuePatch reported five unmatched old cues and no extra changes. The positional baseline compares the text at the same index for the remaining rows. This baseline is independent of any other product.

The initial two-file prototype flagged 24 lines. Thirteen were repeated sentences with identical text and times. The comparison now clears these when the matched starts are unique and the text, end times and cue settings agree. The translation editor still asks about all 24 because speaker and context can affect wording.

We also ran the [W3C WAI Perspectives editions](https://github.com/w3c/wai-website/tree/5832e3e36066f3113916b26747d4b63f0561eb4b/wai-videos/perspectives) with and without audio description. Across 10 distinct English pairs, 121 old cues corresponded to 119 new cues. Of the new cues 29 needed inspection and 90 differed only in timing. Two old cues had no match. Tests verified that each new cue appeared once and that text and settings agreed for timing-only pairs. We do not have expert labels for the suggested associations. Separately, of 195 WebVTT files from the same revision, 185 were accepted and round-tripped byte for byte without edits. Six were rejected for encoding, three for timing or ordering, and one for markup.

These small checks cover specific edits. They do not establish general accuracy, translator acceptance or hours saved. See the [paired review study](efficiency.md) for the measurement protocol.

## Reproduce

Use Node.js 24+ and Chrome or Edge. In PowerShell set `$env:CUEPATCH_BROWSER='msedge'` for Edge. The first block is local after package installation. The second downloads pinned public test data into the ignored `test-results` directory. No subtitle fixtures from these repositories are redistributed.

```sh
npm ci --ignore-scripts
npm run build
npm test
npm run test:compare
npm run verify
```

```sh
npm run history -- --fetch
npm run wai -- --fetch
npm run wai:replay
```

The [recorded run](evidence/compare-062.json) includes the exact revision IDs. Inspect `compareStats` in the history output and `comparison` in the WAI replay. To repeat from cached inputs, omit `-- --fetch`. The build creates both language editions in `dist` and four Pages documents plus a sitemap in `test-results/site`. The editor and comparison share the same bundled scripts. Only the initial view and page metadata differ. For a static deployment copy the language-specific images in `docs/preview*.png` and `docs/compare*.png` to `preview.png` beside each corresponding page.

## 设计与开源取舍

[Subtitle Edit 的讨论 #8792](https://github.com/SubtitleEdit/subtitleedit/issues/8792)提到条数不一致和空行，[#15394](https://github.com/SubtitleEdit/subtitleedit/issues/15394)讨论了漏一行后大量错位。两条都已关闭，只作为场景线索。已有工具可以对比两份字幕。译轨的切入点是让对比结果直接接上旧译复核，保留两份原文，离线也能完成。

2026-12-29 查询了下列 GitHub 仓库。优先对照目标工作流，再看维护、社区规模和接入成本。日期为 GitHub 的最近推送日期，Star 为查询时快照。

| 候选 | 最近推送 | Star | 取舍 |
| --- | --- | ---: | --- |
| [Subtitle Edit](https://github.com/SubtitleEdit/subtitleedit) | 2026-12-29 | 15,499 | 桌面编辑能力全面。这里只需要浏览器内的对比和旧译交接。 |
| [alass](https://github.com/kaegi/alass) | 2023-12-28 | 1,492 | 专注时间同步，不能直接回答哪些译句需要更新。 |
| [Subdiff Studio](https://github.com/LLOUDBULL/subdiff-studio) | 2026-11-30 | 0 | 面向语音转写与音视频回放，本轮没有媒体播放需求。 |
| [jsdiff](https://github.com/kpdecker/jsdiff) | 2026-12-23 | 9,238 | 已随项目提供，BSD-3-Clause。复用逐字和逐词高亮，保持单文件离线分发。 |

[对齐引擎](../src/align.ts)先查找唯一对白，再对局部片段做限额匹配。[对比模块](../src/compare.ts)只负责分组和文本报告。整段内容相同的重复句可以按位置对比。局部的孤立句或重复句要求新旧起点各自唯一、时间和正文完全一致才会归入未变化。译文复核始终重新运行[项目检查](../src/project.ts)，不会沿用对比页的判断来放行译文。

分享功能只复制一条固定网址。评估了 [clipboard.js](https://github.com/zenorocha/clipboard.js) 和 [copy-text-to-clipboard](https://github.com/sindresorhus/copy-text-to-clipboard)。当前仅在线版需要一个复制按钮，使用浏览器原生剪贴板即可。浏览器拒绝复制时展示可手动选择的链接。本次没有增加运行时依赖。
