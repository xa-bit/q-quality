"use strict";

/**
 * 质量检查执行器：格式自查（规则式零 LLM）+ Q 检查（judge LLM 二元判定）。
 * 提示词与格式模式直接从 chunks-q-factual 引用（单一事实源）。
 */

const fs = require("fs");
const { chatCompletion, newTokenStats, recordUsage } = require("../../chunks-q-factual/server/llm");
const { QCHECK_PROMPT, extractJson, fillTemplate } = require("../../chunks-q-factual/server/prompts");
const { formatCheckQuestion } = require("../../chunks-q-factual/server/pipeline");
const { batchesOf } = require("../../chunks-q-factual/server/qutil");

function loadQuestions(file) {
  try { return fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map(JSON.parse); }
  catch { return []; }
}

function writeJsonl(file, list) {
  fs.writeFileSync(file, list.map((r) => JSON.stringify(r)).join("\n") + (list.length ? "\n" : ""), "utf8");
}

/** 规则式格式自查（零 LLM，即时）。返回 {rows, checked, flagged, failures}。 */
function runFormatRerun({ qAllPath }) {
  const rows = loadQuestions(qAllPath);
  if (!rows.length) throw new Error(`问题文件为空: ${qAllPath}`);
  for (const r of rows) r.formatCheck = formatCheckQuestion(r.question);
  let flagged = 0;
  const failures = [];
  for (const r of rows) {
    if (r.formatCheck && r.formatCheck.ok === false) {
      flagged++;
      failures.push({ id: r.id, question: r.question, reason: (r.formatCheck.hits || []).join("；") });
    }
  }
  return { rows, checked: rows.length, flagged, failures };
}

/** Q 检查（judge LLM 二元质量判定）。返回 {rows, checked, flagged, failures}。 */
async function runQCheckLLM({ qAllPath, judgeModel, batchSize = 8, log = () => {}, stop = { stopped: false }, signal }) {
  const rows = loadQuestions(qAllPath);
  if (!rows.length) throw new Error(`问题文件为空: ${qAllPath}`);
  if (!judgeModel || !judgeModel.endpoint) throw new Error("judge 模型未配置接口地址");
  if ((!judgeModel.provider || judgeModel.provider !== "local") && !judgeModel.apiKey) {
    throw new Error("judge 模型未配置 API Key——云端接口需要密钥");
  }
  const tokens = newTokenStats();
  let checked = 0, flagged = 0, batchErrors = 0, lastBatchError = "";
  const failures = [];
  for (const batch of batchesOf(rows, batchSize)) {
    if (stop.stopped) break;
    const payload = batch.map((q, i) => ({ index: i + 1, question: q.question, ga: q.perspective || q.gaPair || "general", turn: q.turn === 2 ? 2 : 1 }));
    let verdicts = [];
    try {
      const out = await chatCompletion(judgeModel, fillTemplate(QCHECK_PROMPT, { questions: JSON.stringify(payload, null, 1) }), {
        timeoutMs: 180000, retries: 1, signal, tokens, stage: "Q 检查(q-quality)",
      });
      verdicts = extractJson(out) || [];
    } catch (e) {
      batchErrors++; lastBatchError = e.message;
      log(`  批次失败（保留该批原状）：${e.message}`);
      continue;
    }
    batch.forEach((q, i) => {
      const v = Array.isArray(verdicts) ? verdicts.find((x) => x && (x.index === i + 1 || x.question === q.question)) : null;
      const keep = v ? v.keep !== false : true;
      q.qCheck = { keep, reason: (v && v.reason) || "" };
      checked++;
      if (!keep) {
        flagged++;
        failures.push({ id: q.id, question: q.question, reason: q.qCheck.reason || "未通过质量分析" });
      }
    });
  }
  if (checked === 0 && batchErrors > 0) throw new Error(`Q 检查全部批次失败（${batchErrors} 批）：${lastBatchError}`);
  return { rows, checked, flagged, failures };
}

module.exports = { loadQuestions, writeJsonl, runFormatRerun, runQCheckLLM };
