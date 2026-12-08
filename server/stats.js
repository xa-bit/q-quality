"use strict";

/**
 * 问题基本信息系统计（不含学科分类）：
 * - 长度：字符数、词数、句数
 * - 可读性：Flesch Reading Ease（公认英文可读性指标）+ Flesch-Kincaid Grade Level
 * - 分布：generationType / documentIds / knowledgeTargets 数 / 群大小
 * - 质控：格式 / Q 检查 / 重合度 / 人工审阅 通过率
 */

const syllableRe = /[aeiouy]+/g; // 近似音节估算（英文）

function countSyllables(word) {
  const m = String(word).toLowerCase().match(syllableRe);
  return m ? Math.max(1, m.length) : 1;
}

function textStats(text) {
  const s = String(text || "").trim();
  if (!s) return { chars: 0, words: 0, sentences: 0, syllables: 0, avgWordsPerSentence: 0, avgSyllablesPerWord: 0 };
  const words = s.split(/\s+/).filter(Boolean);
  const sentences = s.split(/[.!?]+/).filter(x => x.trim());
  const syllables = words.reduce((sum, w) => sum + countSyllables(w), 0);
  return {
    chars: s.length,
    words: words.length,
    sentences: sentences.length || 1,
    syllables,
    avgWordsPerSentence: sentences.length ? Math.round(words.length / sentences.length * 10) / 10 : words.length,
    avgSyllablesPerWord: words.length ? Math.round(syllables / words.length * 100) / 100 : 0,
  };
}

/** Flesch Reading Ease：206.835 − 1.015 × (words/sentences) − 84.6 × (syllables/words)；越高越易读。 */
function fleschReadingEase({ words, sentences, syllables }) {
  if (!words || !sentences) return null;
  return Math.round((206.835 - 1.015 * (words / sentences) - 84.6 * (syllables / words)) * 10) / 10;
}

/** Flesch-Kincaid Grade Level：0.39 × (words/sentences) + 11.8 × (syllables/words) − 15.59。 */
function fkGradeLevel({ words, sentences, syllables }) {
  if (!words || !sentences) return null;
  return Math.round((0.39 * (words / sentences) + 11.8 * (syllables / words) - 15.59) * 10) / 10;
}

/**
 * 对问题列表做全量统计。
 * @param {Array} rows 问题行（q-all 格式）
 * @returns {Object} 统计结果
 */
function computeStats(rows) {
  const list = rows || [];
  const n = list.length;
  if (!n) return { total: 0 };

  // ---- 长度 ----
  const lengths = list.map(r => {
    const s = textStats(r.question);
    return { chars: s.chars, words: s.words, flesch: fleschReadingEase(s), fk: fkGradeLevel(s) };
  });
  const charsArr = lengths.map(x => x.chars).sort((a, b) => a - b);
  const wordsArr = lengths.map(x => x.words).sort((a, b) => a - b);
  const fleschArr = lengths.map(x => x.flesch).filter(v => v !== null).sort((a, b) => a - b);
  const fkArr = lengths.map(x => x.fk).filter(v => v !== null).sort((a, b) => a - b);

  const percentile = (arr, p) => arr.length ? arr[Math.floor(arr.length * p)] ?? arr[arr.length - 1] : null;
  const avg = (arr) => arr.length ? Math.round(arr.reduce((s, x) => s + x, 0) / arr.length * 10) / 10 : null;

  const lengthStats = {
    chars: { min: charsArr[0], max: charsArr[charsArr.length - 1], median: percentile(charsArr, 0.5), mean: avg(charsArr) },
    words: { min: wordsArr[0], max: wordsArr[wordsArr.length - 1], median: percentile(wordsArr, 0.5), mean: avg(wordsArr) },
    flesch: { min: fleschArr[0], max: fleschArr[fleschArr.length - 1], median: percentile(fleschArr, 0.5), mean: avg(fleschArr) },
    fkGrade: { min: fkArr[0], max: fkArr[fkArr.length - 1], median: percentile(fkArr, 0.5), mean: avg(fkArr) },
  };

  // ---- 分布 ----
  const byGenerationType = {};
  const byDocument = {};
  const byTargetCount = {};
  const byGroupSize = {};
  for (const r of list) {
    const gt = r.generationType || r.perspective || "unknown";
    byGenerationType[gt] = (byGenerationType[gt] || 0) + 1;
    for (const d of r.documentIds || []) byDocument[d] = (byDocument[d] || 0) + 1;
    const tc = (r.knowledgeTargets || []).length;
    byTargetCount[tc] = (byTargetCount[tc] || 0) + 1;
    if (r.groupId) {
      const gs = (r.knowledgeTargets || []).length;
      byGroupSize[gs] = (byGroupSize[gs] || 0) + 1;
    }
  }

  // ---- 质控 ----
  const qc = {
    formatChecked: list.filter(r => r.formatCheck).length,
    formatPassed: list.filter(r => r.formatCheck && r.formatCheck.ok !== false).length,
    formatFailed: list.filter(r => r.formatCheck && r.formatCheck.ok === false).length,
    qCheckRan: list.filter(r => r.qCheck).length,
    qCheckPassed: list.filter(r => r.qCheck && r.qCheck.keep !== false).length,
    qCheckFailed: list.filter(r => r.qCheck && r.qCheck.keep === false).length,
    overlapChecked: list.filter(r => r.qOverlapGlobal || r.qOverlap).length,
    overlapFailed: list.filter(r => (r.qOverlapGlobal && r.qOverlapGlobal.keep === false) || (r.qOverlap && r.qOverlap.keep === false)).length,
    manualReviewed: list.filter(r => r.manualReview).length,
    manualAccepted: list.filter(r => r.manualReview === "accepted").length,
    manualRejected: list.filter(r => r.manualReview === "rejected").length,
    manualEdited: list.filter(r => r.manualReview === "edited").length,
  };

  // ---- 剔除 ----
  const excluded = list.filter(r => r.excluded);
  const byExcludedBy = {};
  for (const r of excluded) {
    const k = r.excludedBy || "unknown";
    byExcludedBy[k] = (byExcludedBy[k] || 0) + 1;
  }

  // ---- 知识点 ----
  const allTargets = new Set();
  for (const r of list) for (const t of r.knowledgeTargets || []) allTargets.add(t);

  return {
    total: n,
    kept: list.filter((r) => !r.excluded).length,
    length: lengthStats,
    lengthDistribution: lengths.map((x, i) => ({ index: i + 1, chars: x.chars, words: x.words, flesch: x.flesch, fkGrade: x.fk })),
    byGenerationType,
    byDocument,
    byTargetCount,
    byGroupSize,
    qc,
    excluded: {
      total: excluded.length,
      byExcludedBy,
    },
    uniqueKnowledgeTargets: allTargets.size,
  };
}

/** 统计 Markdown 报告。 */
function statsMarkdown(stats, run) {
  const lines = [];
  lines.push(`# Question Quality & Statistics Report: ${run}`);
  lines.push("");
  lines.push(`- Total questions: ${stats.total}`);
  lines.push(`- Unique knowledge targets: ${stats.uniqueKnowledgeTargets}`);
  lines.push("");
  if (stats.input) {
    lines.push(`## Input`);
    lines.push(`- Documents: ${stats.input.documents || "—"}`);
    lines.push(`- Chunks: ${stats.input.chunks || "—"}`);
    lines.push(`- Knowledge points: ${stats.input.knowledgePoints || "—"}`);
    lines.push(`- Groups (accepted/rejected): ${stats.input.groupsAccepted || 0} / ${stats.input.groupsRejected || 0}`);
    lines.push("");
  }
  if (stats.length) {
    lines.push(`## Question Length & Readability`);
    lines.push("");
    lines.push(`| Metric | Min | Max | Median | Mean |`);
    lines.push(`|---|---:|---:|---:|---:|`);
    lines.push(`| Characters | ${stats.length.chars.min} | ${stats.length.chars.max} | ${stats.length.chars.median} | ${stats.length.chars.mean} |`);
    lines.push(`| Words | ${stats.length.words.min} | ${stats.length.words.max} | ${stats.length.words.median} | ${stats.length.words.mean} |`);
    if (stats.length.flesch.min != null) {
      lines.push(`| Flesch Reading Ease | ${stats.length.flesch.min} | ${stats.length.flesch.max} | ${stats.length.flesch.median} | ${stats.length.flesch.mean} |`);
      lines.push(`| FK Grade Level | ${stats.length.fkGrade.min} | ${stats.length.fkGrade.max} | ${stats.length.fkGrade.median} | ${stats.length.fkGrade.mean} |`);
    }
    lines.push("");
  }
  if (stats.byGenerationType && Object.keys(stats.byGenerationType).length) {
    lines.push(`## By Generation Type`);
    lines.push("");
    lines.push(`| Type | Count |`);
    lines.push(`|---|---:|`);
    for (const [type, count] of Object.entries(stats.byGenerationType)) {
      lines.push(`| ${type} | ${count} |`);
    }
    lines.push("");
  }
  if (stats.byDocument && Object.keys(stats.byDocument).length) {
    lines.push(`## By Document`);
    lines.push("");
    lines.push(`| Document | Questions |`);
    lines.push(`|---|---:|`);
    for (const [doc, count] of Object.entries(stats.byDocument)) {
      lines.push(`| ${doc} | ${count} |`);
    }
    lines.push("");
  }
  if (stats.qc) {
    lines.push(`## Quality Control`);
    lines.push("");
    lines.push(`| Check | Ran | Passed | Failed | Pass Rate |`);
    lines.push(`|---|---:|---:|---:|---:|`);
    const fmtRate = (p, t) => t ? `${Math.round(p / t * 100)}%` : "—";
    lines.push(`| Format (rule) | ${stats.qc.formatChecked} | ${stats.qc.formatPassed} | ${stats.qc.formatFailed} | ${fmtRate(stats.qc.formatPassed, stats.qc.formatChecked)} |`);
    lines.push(`| Q Check (quality) | ${stats.qc.qCheckRan} | ${stats.qc.qCheckPassed} | ${stats.qc.qCheckFailed} | ${fmtRate(stats.qc.qCheckPassed, stats.qc.qCheckRan)} |`);
    lines.push(`| Overlap | ${stats.qc.overlapChecked} | ${stats.qc.overlapChecked - stats.qc.overlapFailed} | ${stats.qc.overlapFailed} | ${fmtRate(stats.qc.overlapChecked - stats.qc.overlapFailed, stats.qc.overlapChecked)} |`);
    lines.push(`| Manual Review | ${stats.qc.manualReviewed} | ${stats.qc.manualAccepted + stats.qc.manualEdited} | ${stats.qc.manualRejected} | — |`);
    lines.push("");
  }
  if (stats.excluded && stats.excluded.total) {
    lines.push(`## Exclusions`);
    lines.push("");
    lines.push(`| Reason | Count |`);
    lines.push(`|---|---:|`);
    for (const [k, v] of Object.entries(stats.excluded.byExcludedBy)) {
      lines.push(`| ${k} | ${v} |`);
    }
    lines.push("");
  }
  return lines.join("\n") + "\n";
}

module.exports = { textStats, fleschReadingEase, fkGradeLevel, computeStats, statsMarkdown };
