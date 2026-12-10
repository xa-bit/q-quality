"use strict";

/**
 * q-quality Web 服务：问题质量检查与统计。
 * 消费 chunks-q-factual 的 <run>-q-all.jsonl 产物。
 * 质量检查提示词与格式模式直接引用 chunks-q-factual（单一事实源）。
 */

const http = require("http");
const path = require("path");
const fs = require("fs");

const PORT = Number(process.env.PORT) || 3219;
const WEB_DIR = path.join(__dirname, "..", "web");
const CQF = path.join(__dirname, "..", "..", "chunks-q-factual");

// 跨项目引用
const { runFormatRerun, runQCheckLLM, loadQuestions } = require("./checker");
const { computeStats, statsMarkdown } = require("./stats");
const { loadKnowledgeIndex, pruneIndex } = require("./knowledge");

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))); }
      catch { resolve({}); }
    });
    req.on("error", reject);
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf" };

function serveStatic(req, res, pathname) {
  const rel = pathname === "/" ? "index.html" : pathname.slice(1);
  const file = path.normalize(path.join(WEB_DIR, rel));
  if (!file.startsWith(WEB_DIR)) { res.writeHead(403); return res.end("Forbidden"); }
  fs.readFile(file, (err, content) => {
    if (err) { res.writeHead(404); return res.end("Not Found"); }
    res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
    res.end(content);
  });
}

/** 递归发现目录下的全部 run（上限 5 层），返回 [{outDir, run}]。 */
function discoverRuns(dir, depth = 5) {
  const found = [];
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return found; }
  for (const f of entries) {
    if (f.isFile() && /-q-all\.jsonl$/i.test(f.name)) {
      found.push({ outDir: dir, run: f.name.replace(/-q-all\.jsonl$/i, "") });
    } else if (f.isDirectory() && !f.name.startsWith(".") && f.name !== "node_modules" && depth > 1) {
      found.push(...discoverRuns(path.join(dir, f.name), depth - 1));
    }
  }
  return found.sort((a, b) => (a.outDir + a.run).localeCompare(b.outDir + b.run));
}

/** 加载指定 run 的全部问题行。 */
function loadRun(outDir, run) {
  const qAllPath = path.join(outDir, run + "-q-all.jsonl");
  return loadQuestions(qAllPath);
}

function writeJsonl(file, list) {
  fs.writeFileSync(file, list.map((r) => JSON.stringify(r)).join("\n") + (list.length ? "\n" : ""), "utf8");
}

async function handleApi(req, res, pathname, body) {
  // 信息
  if (pathname === "/api/info") {
    return sendJson(res, 200, { ok: true, name: "q-quality", port: PORT });
  }

  // 目录选择器：列出子目录
  if (pathname === "/api/list-dir") {
    let dir = path.resolve(String(body.dir || "/").trim());
    try {
      const st = fs.statSync(dir);
      if (!st.isDirectory()) dir = path.dirname(dir);
    } catch { dir = path.dirname(dir); }
    let dirs = [];
    try {
      dirs = fs.readdirSync(dir, { withFileTypes: true })
        .filter((e) => e.isDirectory() && !e.name.startsWith(".") && e.name !== "node_modules")
        .map((e) => e.name)
        .sort((a, b) => a.localeCompare(b));
    } catch { /* 无权限时返回空列表 */ }
    return sendJson(res, 200, { ok: true, dir, parent: path.dirname(dir) !== dir ? path.dirname(dir) : null, dirs });
  }

  // 浏览：支持多目录合并
  if (pathname === "/api/browse") {
    const outDirs = (Array.isArray(body.outDirs) ? body.outDirs : [body.outDir]).map((d) => String(d || "").trim()).filter(Boolean);
    if (!outDirs.length) return sendJson(res, 400, { error: "缺少输出目录" });
    const questions = [];
    const origins = [];
    const seen = new Set();
    for (const dir of outDirs) {
      if (!fs.existsSync(dir)) continue;
      for (const { outDir, run } of discoverRuns(dir)) {
        const key = outDir + "::" + run;
        if (seen.has(key)) continue;
        seen.add(key);
        const rows = loadRun(outDir, run);
        if (!rows.length) continue;
        origins.push({ outDir, run, total: rows.length, kept: rows.filter((r) => !r.excluded).length });
        for (const q of rows) questions.push({ ...q, _origin: { outDir, run } });
      }
    }
    const stats = computeStats(questions);
    // 知识点索引：自动发现上游 knowledge jsonl，仅返回本批问题引用的 nodeId
    const ki = loadKnowledgeIndex(outDirs);
    const knowledgeMap = pruneIndex(ki.index, questions);
    return sendJson(res, 200, {
      ok: true, outDirs, origins,
      totalQuestions: questions.length, keptQuestions: stats.kept || 0,
      stats, questions, knowledgeMap,
      knowledgeFiles: ki.files,
      knowledgeErrors: ki.parseErrors,
    });
  }

  // QC 重跑（格式 / Q 检查）
  if (pathname === "/api/qc-run") {
    const outDir = String(body.outDir || "").trim();
    const run = String(body.run || "").trim();
    const kind = body.kind === "qcheck" ? "qcheck" : body.kind === "format" ? "format" : null;
    if (!outDir || !run) return sendJson(res, 400, { error: "缺少 outDir / run" });
    if (!kind) return sendJson(res, 400, { error: "kind 必须是 format / qcheck" });
    const qAllPath = path.join(outDir, run + "-q-all.jsonl");
    if (!fs.existsSync(qAllPath)) return sendJson(res, 400, { error: `文件不存在: ${qAllPath}` });
    const { sanitizeSettings } = require(path.join(CQF, "server", "state"));
    const settings = body.settings && typeof body.settings === "object" ? sanitizeSettings(body.settings) : require(path.join(CQF, "server", "state")).DEFAULT_SETTINGS;
    try {
      let result;
      if (kind === "format") {
        result = runFormatRerun({ qAllPath });
      } else {
        const judgeModel = settings.models?.judge;
        result = await runQCheckLLM({ qAllPath, judgeModel, batchSize: Number(settings.pipeline?.questionCheck?.batchSize) || 8, log: () => {} });
      }
      // 写回产物
      writeJsonl(qAllPath, result.rows);
      const qPath = qAllPath.replace("-q-all.jsonl", "-q.jsonl");
      const keptRows = result.rows.filter((r) => !r.excluded);
      writeJsonl(qPath, keptRows);
      return sendJson(res, 200, { ok: true, kind, checked: result.checked, flagged: result.flagged, failures: result.failures, counts: { total: result.rows.length, kept: keptRows.length } });
    } catch (e) {
      return sendJson(res, 502, { error: e.message });
    }
  }

  // 统计报告
  if (pathname === "/api/stats") {
    const outDir = String(body.outDir || "").trim();
    const run = String(body.run || "").trim();
    if (!outDir || !run) return sendJson(res, 400, { error: "缺少 outDir / run" });
    const qAllPath = path.join(outDir, run + "-q-all.jsonl");
    if (!fs.existsSync(qAllPath)) return sendJson(res, 400, { error: `文件不存在: ${qAllPath}` });
    const rows = loadRun(outDir, run);
    const stats = computeStats(rows);
    return sendJson(res, 200, { ok: true, run, stats, markdown: statsMarkdown(stats, run) });
  }

  return sendJson(res, 404, { error: "接口不存在" });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  try {
    if (req.method === "GET" && pathname_is_get(url.pathname)) return await handleApi(req, res, url.pathname, {});
    if (req.method === "POST" && url.pathname.startsWith("/api/")) {
      const body = await readBody(req);
      return await handleApi(req, res, url.pathname, body);
    }
    if (req.method === "GET") return serveStatic(req, res, url.pathname);
    sendJson(res, 405, { error: "Method Not Allowed" });
  } catch (e) {
    sendJson(res, 500, { error: e.message || "服务器内部错误" });
  }
});

function pathname_is_get(p) {
  return ["/api/info", "/api/status"].includes(p);
}

server.on("error", (err) => {
  if (err.code === "EADDRINUSE") { console.error(`✗ 端口 ${PORT} 已被占用`); process.exit(1); }
  throw err;
});

server.listen(PORT, () => {
  console.log("");
  console.log("  q-quality —— 问题质量检查与统计系统");
  console.log("");
  console.log(`  ➜  本地访问:  http://localhost:${PORT}`);
  console.log("");
});
