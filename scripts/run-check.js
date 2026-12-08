"use strict";

/**
 * CLI：对已有产物执行质量检查 + 统计。
 * node scripts/run-check.js <q-all.jsonl 路径> [--qcheck] [--judge-endpoint url] [--judge-key key]
 */

const fs = require("fs");
const path = require("path");
const { runFormatRerun, runQCheckLLM } = require("../server/checker");
const { computeStats, statsMarkdown } = require("../server/stats");

async function main() {
  const args = process.argv.slice(2);
  const qAllPath = args[0];
  if (!qAllPath || !fs.existsSync(qAllPath)) { console.error("用法: node scripts/run-check.js <q-all.jsonl> [--qcheck] [--judge-endpoint url] [--judge-key key]"); process.exit(1); }
  const doQCheck = args.includes("--qcheck");
  const judgeEndpoint = args.includes("--judge-endpoint") ? args[args.indexOf("--judge-endpoint") + 1] : "https://api.deepseek.com/v1";
  const judgeKey = args.includes("--judge-key") ? args[args.indexOf("--judge-key") + 1] : (() => {
    try { return JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "md-q", "server", "state.json"), "utf8")).settings.models.primary.apiKey; } catch { return ""; }
  })();

  // 1. 格式自查
  console.log("=== 规则式格式自查 ===");
  const fmt = require("../server/checker").runFormatRerun({ qAllPath });
  console.log(`  ${fmt.checked} 问已查，${fmt.flagged} 未通过`);
  for (const f of fmt.failures) console.log(`    ✗ ${f.id}: ${f.reason}`);

  // 2. Q 检查（可选）
  if (doQCheck) {
    console.log("=== Q 检查（judge LLM） ===");
    const { runQCheckLLM } = require("../server/checker");
    const qc = await runQCheckLLM({ qAllPath, judgeModel: { provider: "deepseek", endpoint: judgeEndpoint, apiKey: judgeKey, modelId: "deepseek-flash", maxTokens: 8192 }, batchSize: 8, log: console.log });
    console.log(`  ${qc.checked} 问已查，${qc.flagged} 未通过`);
    for (const f of qc.failures) console.log(`    ✗ ${f.id}: ${f.reason.slice(0, 80)}`);
    // 写回
    const writeJsonl = (file, list) => fs.writeFileSync(file, list.map((r) => JSON.stringify(r)).join("\n") + (list.length ? "\n" : ""), "utf8");
    writeJsonl(qAllPath, qc.rows);
  }

  // 3. 统计
  const rows = require("../server/checker").loadQuestions(qAllPath);
  const stats = computeStats(rows);
  console.log("\n=== 统计 ===");
  console.log(`  总问题: ${stats.total} | 保留: ${stats.kept} | 剔除: ${stats.excluded.total}`);
  console.log(`  长度: ${stats.length.chars.min}-${stats.length.chars.max} 字符 | 中位数 ${stats.length.chars.median}`);
  console.log(`  词数: ${stats.length.words.min}-${stats.length.words.max} | 中位数 ${stats.length.words.median}`);
  if (stats.length.flesch.mean != null) console.log(`  Flesch Reading Ease: ${stats.length.flesch.mean} | FK Grade: ${stats.length.fkGrade.mean}`);
  console.log(`  质控: 格式 ${stats.qc.formatPassed}/${stats.qc.formatChecked} 通过 | Q 检查 ${stats.qc.qCheckPassed}/${stats.qc.qCheckRan} 通过`);
  console.log(`  人工审阅: 接受 ${stats.qc.manualAccepted} / 拒绝 ${stats.qc.manualRejected}`);

  // 写统计报告
  const md = statsMarkdown(stats, path.basename(qAllPath, "-q-all.jsonl"));
  const mdPath = qAllPath.replace("-q-all.jsonl", "-q-quality-report.md");
  fs.writeFileSync(mdPath, md, "utf8");
  console.log(`  报告: ${mdPath}`);
}

main().catch((e) => { console.error("失败:", e.message); process.exit(1); });
