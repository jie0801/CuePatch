# 架构与取舍

0.6.2 的[双文件对比设计、开源取舍与实测](compare.md)沿用了现有解析、对齐和高亮。第三份译文仍由复核引擎独立判断。

本篇记录 0.1 决策。0.2 新增两行提取、错轴校准、整组复核及本地效率实验。新写出的项目格式为 `cuepatch/2`，仍可读取 `cuepatch/1`，见[更新说明](v02.md)。

## 复用调研

2026-12-25 查询了 GitHub 仓库和 npm 元数据。先判断能否直接完成目标，再比较维护、社区与文档。Stars 是查询时仓库页显示的近似值。日期是 npm 返回的 `time.modified`，只能说明包元数据发生过变更，不能据此推断最近一次功能开发时间。没有核验的指标留空。

| 选择点 | 候选与证据 | 决策 |
|---|---|---|
| 是否已有完整工作流 | [Subtitle Edit](https://github.com/SubtitleEdit/subtitleedit) 是多格式编辑器，[alass](https://github.com/kaegi/alass) 通过参考字幕或视频校时，[srt-merger](https://github.com/machinewrapped/srt-merger) 以时间码对齐两份译文，[AMP](https://omniscien.com/lsev6/features/amp/advanced-media-processing-overview/) 提供专业套版 | 这些是现有选择。译轨聚焦三份文本、没有视频也能转移已经审过的译文、可保存决定并阻止未确认导出。未断言市场上只有这一种方案。 |
| 读取 SRT | [srt-vtt-parser](https://github.com/plussub/srt-vtt-parser) 2.0.5，MIT，32 星，2024-07-29。[srt-parser-2](https://github.com/1c7/srt-parser-2) 1.2.5，MIT，71 星，2026-12-23。[subtitle.js](https://github.com/gsantiago/subtitle.js) 4.2.2，MIT，2025-11-16 | 第二个库有写出和纠错能力，第三个库适合流处理。选择第一个，其浏览器兼容、无运行依赖，直接返回整数毫秒，文档演示了多行和标签。维护较慢，故锁定版本、加严格的输入校验和往返测试。 |
| 行内差异 | [jsdiff](https://github.com/kpdecker/jsdiff) 10.0.1，BSD-3-Clause，约 9.2k 星，2026-12-23。[diff-match-patch](https://github.com/google/diff-match-patch) 原仓库已归档 | jsdiff 支持词级、字符级和限制编辑距离。用于展示改动。跨句复用还要处理重复、移位、拆并与审批，单一文本差分不能表达这些约束。 |
| 本地界面与分发 | [Preact](https://github.com/preactjs/preact) 10.29.8，MIT，仓库约 39.1k 星。[Lucide](https://github.com/lucide-icons/lucide) 1.96.0，包内许可含 ISC 及衍生图标声明 | 在原生 DOM 和 Preact 之间选后者，用组件表达筛选、编辑、确认和撤销，避免手写跨区域状态同步。使用 [esbuild](https://github.com/evanw/esbuild) 生成单 HTML，包含实际依赖的许可原文，使用指南底部可读。 |
| 反馈回路 | [Node 测试运行器](https://github.com/nodejs/node)、[Playwright](https://github.com/microsoft/playwright)、[Prettier](https://github.com/prettier/prettier) | 领域层由 Node 直接运行 TypeScript，浏览器层使用已安装的浏览器，对真实下载进行回读。开发工具不进入成品。 |

## 模块关系

```text
三份原始 SRT
  └─ srt.ts                文件与时码校验、解析、序列化
       └─ project.ts       旧原文与旧译一一对应，生成新项目
            ├─ align.ts   只比较同语种的新旧原文，给出原始条号
            ├─ session.ts 草稿、人工确认、复核记录
            └─ app.tsx    复核、切换和撤销
                 ├─ navigation.tsx  进度、搜索、分页和时间轴
                 ├─ dialogs.tsx     导入、旧译查找、恢复、下载
                 └─ presentation.ts 显示文案、读写浏览器文件
```

三条轨道均由 `{from, to, text}` 组成，时间单位为整数毫秒。内存中数组位置从 0 开始。旧原文与旧译必须同条数、相同起止时间且时间对唯一。解析前逐块检查语法并统一点号、空行与换行风格，避免库对点号毫秒或缺正文的宽松处理。比对不需要知道目标语种，始终比较原文，按旧句位置回取译文。

## 对齐与拒绝自动复用

1. **建立确定的对应。** 去掉每条正文外围空白，按 Unicode NFC 比较。保留大小写、内部换行、标点、数字及样式标签。两边都只出现一次的相同文本形成候选。按新版顺序检查旧位置的前缀最大值和后缀最小值，任何参与逆序的句子都标为 `moved`，避免任意挑一条放行。
2. **检查上下文。** 如果原文序列有变化，唯一且顺序稳定的对应还需附近有另一个这样的对应。去空白与标点后长度至多 6 个码点的短句要求相邻，其他句子要求两边距离均不大于 3 条。缺少支持则标 `context`。完整原文序列未改、仅换轴时免去这一步。重复句始终待审。半径属于保守启发式，无法辨认人物关系或语气。
3. **为变动区段寻找参考。** 以非逆序的唯一对应分段，保留已确定移动的来源，对剩余位置做局部动态规划。允许任一方跳过、1 对 1、1 对 2 和 2 对 1。跳过得 0 分，完全相同得 2 分，去除空白标点并转小写后完全可拼合的拆并得 1.8 分。改写采用字符二元组集合的 Dice 相似度，阈值 0.43，只看前 240 个 UTF-16 代码单元。每格保留累计得分最高的路径。若短语扩写未达阈值，仅在两侧都是确定匹配、内部恰为一对一且保留独立完整短语时给出额外参考。所有这些参考均待人工确认。
4. **控制最坏成本。** 对原始文本建立索引与扫描是线性的，局部矩阵耗时随各区间长宽乘积的总和增长，内存复用按最大块计。每个区段最多 100,000 对、整份文件最多 300,000 对，超限的区段改为手动检索。无局部证据的重复句不强行绑定第一条。列表每页最多 80 行，时间轴按实际毫秒绘制。速度数字仅作提示。
5. **最终出口。** 只有 `exact` 可进入 `auto`，全审模式下它也只预填草稿。编辑、手选或替换会改回 `pending`。确认时验证非空、长度、断行和混入时间码的错误。`deliver` 再检查每条状态并复核自动条目的内容，最后只采用新版时间码和决定后的译文。

## 保存、恢复与审计

- `.cuepatch.json` 的格式标记为 `cuepatch/1`。保存原始文件名、正文、当前行及人工改动，内部行号从 0 起。恢复时重新计算匹配，逐项核对已编辑行号、原文和起止时间。人工状态只能是 `approved` 或 `pending`，明确选择过的旧句以 `picked` 记录，使用界面上的 1 起始编号。版本、越界、重复或矛盾的记录会报错。此校验防止常见的文件混用，不提供防篡改保证。最大 48 MiB。撤销记录及筛选条件不保存。
- `.review.json` 标记为 `cuepatch-review/1`，用于阅读和核查，条号从 1 开始。`references` 为算法给出的候选，`manualReference` 为从旧译库中手选的来源。后续编辑可能已改变译文，手选字段只表明曾带入。`unreferenced` 列出两类参考都未涉及的旧句。记录可包含未完成字幕。
- 单文件没有后端、外部字体、遥测或远程资源。CSP 禁止网络连接，所有导入正文作为文本展示。页面不会用浏览器存储留底。导入文件后，保存的项目与审计 JSON 都是可直接阅读的本地文件。打开其他项目或离开时会对未保存修改发出提示，浏览器和操作系统仍可能强制关闭页面。

## 0.6.1 · 两种界面，共用项目文件

中文和英文入口分别为 [在线中文版](https://jie0801.github.io/CuePatch/) 和 [在线英文版](https://jie0801.github.io/CuePatch/en/)。离线版分别是 `dist/CuePatch.html` 和 `dist/CuePatch.en.html`。两版共用编辑逻辑和存档格式。在线语言链接打开独立标签页，避免刷新当前页面丢失草稿。要换界面继续当前任务，先保存项目，再在另一版恢复。独立效率实验工具仍为中文。

选型时比较了 [i18next](https://github.com/i18next/i18next) 和 [Lingui](https://github.com/lingui/js-lingui)。前者适合运行时语言切换，后者有成熟的消息提取和编译工具。当前交付两个单文件，复用已有的 [TypeScript](https://github.com/microsoft/TypeScript) 和 [esbuild](https://github.com/evanw/esbuild) 在构建时替换静态文案，单个成品只包含一种界面语言。浏览器不会扫描或翻译导入的字幕。

- `scripts/english.mjs` 只处理编辑器依赖图中 src 下的源码，识别 JSX 文本、字符串和模板字面量。带汉字的字面量都要人工审查，内部协议字段请用稳定的机器标识。
- 修改中文文案时同步更新 `src/en.json`。模板变量用 `{0}`、`{1}` 依次标记。缺失翻译、变量次序错误或失效键会使构建失败。若更多语种需要不同词序和复数规则，应重新评估消息框架。
- `npm run build` 后执行 `npm run test:en`。测试校验英译西示例的时间与译文、双语 WebVTT 占位符、跨界面恢复，以及包含界面文案的用户输入能否原样保存。
- GitHub Pages 发布时，中文 HTML 和 `docs/preview.png` 位于站点根目录，英文 HTML 和 `docs/preview-en.png` 位于 `en/`。每个目录将对应文件命名为 `index.html` 和 `preview.png`。发布后下载线上文件并与本机构建逐一比对。
