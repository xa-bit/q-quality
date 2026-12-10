# q-quality · 问题质量检查与统计

对 [chunks-q-factual](../chunks-q-factual/) 生成的问题产物做**质量检查**与**基本信息统计**的独立工具。

- **格式自查**：规则式（零 LLM、即时），格式模式直接引用 chunks-q-factual 的 `formatCheckQuestion`（单一事实源）
- **Q 检查**：judge LLM 二元质量判定（keep/reason），提示词直接引用 chunks-q-factual 的 `QCHECK_PROMPT`
- **基础统计**：问题长度（字符/词/句）、可读性（Flesch Reading Ease、Flesch-Kincaid Grade Level）、按生成类型/教材分布、质控通过率
- **简洁 Web UI**：目录选择器（递归自动发现产物）→ 一键加载 → 统计面板 + 可筛选问题列表

## 项目结构

```
q-quality/
├── server/
│   ├── index.js     # Web 服务：/api/browse（多目录递归合并）、/api/qc-run、/api/stats、/api/list-dir
│   ├── checker.js   # 格式自查 + Q 检查执行器（跨项目引用 chunks-q-factual）
│   └── stats.js     # 统计计算 + Markdown 报告
├── web/             # 前端（无构建，原生 JS）
└── scripts/
    └── run-check.js # CLI：单文件质量检查 + 统计
```

## 使用

### Web UI

```bash
npm start            # 默认 http://localhost:3219
```

1. 「选择…」打开目录选择器，或直接粘贴产物目录（选 `/data/try`、`.../q` 等上层目录均可，自动递归发现 `*-q-all.jsonl`）
2. 目录清单可勾选/删除（✗），支持多目录合并分析
3. 「加载并分析」→ 统计面板 + 问题列表（按 generationType / 质控状态 / 来源 run 筛选）
4. 「运行格式自查（即时）」：规则式，结果写回产物；「运行 Q 检查（LLM）」：judge 模型二元判定

**问题详情展示**（参考 chunks-q-factual 旧版浏览设计）：展开「详情与来源」可见——

- **依据知识点**：自动发现产物目录附近的上游 `*-knowledge.jsonl`，把问题的 knowledgeTargets（`<doc>::<chunk>::<K#>`）解析为「类型徽章 + K 编号 + 命题」卡片；找不到文件时降级显示原始 nodeId
- **来源 chunks**：按教材分组（跨教材问题每本一个 📖 文档头），每个 chunk 独立折叠卡（教材 · chunkId · 章节 · 截断徽章），内容滚动展示

**LaTeX 公式**：chunk 原文、问题文本与知识点命题中的 `$…$` / `$$…$$` / `\(…\)` 由内置 KaTeX 编译（vendor 本地化，离线可用；折叠内容首次展开时才渲染）

### CLI

```bash
# 仅格式自查 + 统计（零 LLM）
node scripts/run-check.js "/path/to/<run>-q-all.jsonl"

# 附带 Q 检查（judge LLM）
node scripts/run-check.js "/path/to/<run>-q-all.jsonl" --qcheck
```

## 统计口径

| 指标 | 说明 |
|---|---|
| 字符 / 词数 / 句数 | Min / Max / Median / Mean |
| Flesch Reading Ease | 206.835 − 1.015×(词/句) − 84.6×(音节/词)，越高越易读 |
| FK Grade Level | 0.39×(词/句) + 11.8×(音节/词) − 15.59，美国中学年级 |
| 按生成类型 | individual / within_document_group / cross_document_group |
| 质控 | 格式自查、Q 检查、重合度、人工审阅 各自 通过/未通过/未运行 |

> 学科分类暂未纳入，仅统计基本信息。

## 依赖说明

- 运行时跨项目引用 `../chunks-q-factual/server/`（prompts、pipeline、llm、qutil），两个项目须为同级目录
- judge 模型默认读取 chunks-q-factual 配置或通过 `--judge-endpoint/--judge-key` 指定
- 无第三方 npm 依赖
