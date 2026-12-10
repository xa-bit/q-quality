"use strict";
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

let browseData = null;
let pickTarget = null;
let pickCurrentDir = "/";

async function api(pathname, body) {
  const opt = { method: body === undefined ? "GET" : "POST" };
  if (body !== undefined) { opt.headers = { "Content-Type": "application/json" }; opt.body = JSON.stringify(body); }
  const res = await fetch(pathname, opt);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function loadDirs() {
  try { return JSON.parse(localStorage.getItem("qq-dirs") || "[]").map((x) => typeof x === "string" ? { dir: x, enabled: true } : x); }
  catch { return []; }
}
function saveDirs(list) {
  const seen = new Set();
  localStorage.setItem("qq-dirs", JSON.stringify(list.filter((e) => e.dir && !seen.has(e.dir) && seen.add(e.dir)).map((e) => ({ dir: e.dir, enabled: e.enabled !== false }))));
}
function renderDirList() {
  const box = $("dir-list");
  const list = loadDirs();
  if (!list.length) { box.innerHTML = '<p class="hint">尚未添加目录。</p>'; return; }
  box.innerHTML = `<p class="hint">${list.filter((e) => e.enabled).length}/${list.length} 个目录参与分析：</p>`;
  for (const e of list) {
    const row = document.createElement("div");
    row.className = "files-row";
    row.innerHTML = `<label class="checkbox-field" style="flex:1"><input type="checkbox" ${e.enabled ? "checked" : ""} data-dir="${esc(e.dir)}" /> 📁 ${esc(e.dir)}</label>`;
    row.querySelector("input").addEventListener("change", (ev) => {
      const ent = loadDirs().find((x) => x.dir === e.dir);
      if (ent) { ent.enabled = ev.target.checked; saveDirs(loadDirs()); }
    });
    const btn = document.createElement("button");
    btn.className = "secondary mini"; btn.textContent = "✗";
    btn.addEventListener("click", () => { saveDirs(loadDirs().filter((x) => x.dir !== e.dir)); renderDirList(); });
    row.appendChild(btn);
    box.appendChild(row);
  }
}
$("dir-add-btn").addEventListener("click", () => {
  const v = $("dir-input").value.trim();
  if (!v) return alert("请填写目录路径");
  const list = loadDirs();
  if (!list.some((d) => d.dir === v)) { list.push({ dir: v, enabled: true }); saveDirs(list); }
  $("dir-input").value = ""; renderDirList();
});
$("dir-clear-btn").addEventListener("click", () => { saveDirs([]); renderDirList(); });

// ---- 目录选择弹窗 ----
$("dir-pick-btn").addEventListener("click", () => {
  pickTarget = { mode: "dir", onPick: (p) => {
    const list = loadDirs();
    if (!list.some((d) => d.dir === p)) { list.push({ dir: p, enabled: true }); saveDirs(list); }
    renderDirList();
  }};
  $("pick-modal").classList.remove("hidden");
  $("pick-choose-btn").classList.remove("hidden");
  loadPickDir("/");
});
async function loadPickDir(dir) {
  try {
    const r = await api("/api/list-dir", { dir, mode: "dir" });
    pickCurrentDir = r.dir;
    $("pick-path").value = r.dir;
    const list = $("pick-list");
    list.innerHTML = "";
    if (r.parent) {
      const up = document.createElement("li");
      up.className = "pick-item dir"; up.textContent = "📁 ..";
      up.addEventListener("click", () => loadPickDir(r.parent));
      list.appendChild(up);
    }
    for (const d of r.dirs) {
      const li = document.createElement("li");
      li.className = "pick-item dir"; li.textContent = "📁 " + d;
      li.addEventListener("click", () => loadPickDir(r.dir.replace(/\/$/, "") + "/" + d));
      list.appendChild(li);
    }
    const choose = document.createElement("li");
    choose.className = "pick-item file"; choose.style.fontWeight = "600";
    choose.textContent = "✅ 选择当前目录（" + r.dir + "）";
    choose.addEventListener("click", () => {
      if (pickTarget && pickTarget.onPick) pickTarget.onPick(r.dir);
      $("pick-modal").classList.add("hidden");
    });
    list.appendChild(choose);
  } catch (e) { $("pick-list").innerHTML = `<li>加载失败: ${esc(e.message)}</li>`; }
}
$("pick-close-btn").addEventListener("click", () => $("pick-modal").classList.add("hidden"));
$("pick-go-btn").addEventListener("click", () => loadPickDir($("pick-path").value.trim()));

// ---- 浏览 ----
$("browse-btn").addEventListener("click", doBrowse);
async function doBrowse() {
  const outDirs = loadDirs().filter((d) => d.enabled).map((d) => d.dir);
  if (!outDirs.length) return alert("请先添加并勾选至少一个目录");
  $("load-summary").textContent = "加载中…";
  try {
    browseData = await api("/api/browse", { outDirs });
    renderRunFilter(); renderStats(); renderQList();
    $("load-summary").textContent = `${browseData.totalQuestions} 问（保留 ${browseData.keptQuestions}）`;
  } catch (e) { $("load-summary").textContent = "✗ " + e.message; }
}
function renderRunFilter() {
  const sel = $("filter-run");
  sel.innerHTML = '<option value="">全部</option>';
  for (const o of browseData.origins || []) {
    const opt = document.createElement("option");
    opt.value = o.run; opt.textContent = `${o.run}（${o.kept}/${o.total}）`;
    sel.appendChild(opt);
  }
}
function renderStats() {
  const s = browseData.stats;
  if (!s) { $("stats-display").innerHTML = '<p class="hint">无统计</p>'; return; }
  const lines = [];
  const excludedCount = typeof s.excluded === "number" ? s.excluded : (s.excluded && s.excluded.total) || 0;
  lines.push(`<p class="hint">总问题: ${s.total} · 保留: ${s.kept} · 剔除: ${excludedCount} · 独立知识点: ${s.uniqueKnowledgeTargets}</p>`);
  if (s.length) {
    lines.push("<h4>长度与可读性</h4><table class='stats-table'><tr><th></th><th>Min</th><th>Max</th><th>Median</th><th>Mean</th></tr>");
    lines.push(`<tr><td>字符</td><td>${s.length.chars.min}</td><td>${s.length.chars.max}</td><td>${s.length.chars.median}</td><td>${s.length.chars.mean}</td></tr>`);
    lines.push(`<tr><td>词数</td><td>${s.length.words.min}</td><td>${s.length.words.max}</td><td>${s.length.words.median}</td><td>${s.length.words.mean}</td></tr>`);
    if (s.length.flesch.min != null) lines.push(`<tr><td>Flesch Reading Ease</td><td>${s.length.flesch.min}</td><td>${s.length.flesch.max}</td><td>${s.length.flesch.median}</td><td>${s.length.flesch.mean}</td></tr>`);
    if (s.length.fkGrade.min != null) lines.push(`<tr><td>FK Grade Level</td><td>${s.length.fkGrade.min}</td><td>${s.length.fkGrade.max}</td><td>${s.length.fkGrade.median}</td><td>${s.length.fkGrade.mean}</td></tr>`);
    lines.push("</table>");
  }
  if (s.byGenerationType && Object.keys(s.byGenerationType).some((k) => s.byGenerationType[k] > 0)) {
    lines.push("<h4>按生成类型</h4><table class='stats-table'><tr><th>类型</th><th>数量</th></tr>");
    for (const [t, c] of Object.entries(s.byGenerationType)) if (c) lines.push(`<tr><td>${t}</td><td>${c}</td></tr>`);
    lines.push("</table>");
  }
  if (s.byDocument && Object.keys(s.byDocument).length) {
    lines.push("<h4>按教材</h4><table class='stats-table'><tr><th>教材</th><th>保留问题</th></tr>");
    for (const [d, c] of Object.entries(s.byDocument)) lines.push(`<tr><td>${esc(d)}</td><td>${c}</td></tr>`);
    lines.push("</table>");
  }
  if (s.qc) {
    lines.push("<h4>质量控制</h4><table class='stats-table'><tr><th>检查</th><th>已查</th><th>通过</th><th>未通过</th></tr>");
    lines.push(`<tr><td>格式自查（规则）</td><td>${s.qc.formatChecked}</td><td>${s.qc.formatPassed}</td><td>${s.qc.formatFailed}</td></tr>`);
    lines.push(`<tr><td>Q 检查</td><td>${s.qc.qCheckRan}</td><td>${s.qc.qCheckPassed}</td><td>${s.qc.qCheckFailed}</td></tr>`);
    lines.push(`<tr><td>重合度</td><td>${s.qc.overlapChecked}</td><td>${s.qc.overlapChecked - s.qc.overlapFailed}</td><td>${s.qc.overlapFailed}</td></tr>`);
    lines.push("</table>");
    lines.push(`<p class="hint">人工审阅: 接受 ${s.qc.manualAccepted} / 拒绝 ${s.qc.manualRejected} / 编辑 ${s.qc.manualEdited}</p>`);
  }
  if (s.excluded && s.excluded.total) {
    lines.push("<h4>剔除来源</h4><table class='stats-table'><tr><th>原因</th><th>数量</th></tr>");
    for (const [k, v] of Object.entries(s.excluded.byExcludedBy)) lines.push(`<tr><td>${k}</td><td>${v}</td></tr>`);
    lines.push("</table>");
  }
  $("stats-display").innerHTML = lines.join("");
}
const TYPE_LABEL = { individual: "Individual", within_document_group: "教材内群", cross_document_group: "跨教材群" };
/** KaTeX 就地编译（$...$、$$...$$、\(...\)）；无公式或库缺失时保持原文。 */
function typesetMath(el) {
  if (!el || !window.renderMathInElement) return;
  const t = el.textContent || "";
  if (!t.includes("$") && !t.includes("\\(")) return;
  try {
    renderMathInElement(el, {
      delimiters: [
        { left: "$$", right: "$$", display: true },
        { left: "$", right: "$", display: false },
        { left: "\\(", right: "\\)", display: false },
      ],
      // chunk 原文在 <pre> 里——不能忽略 pre，否则公式不渲染
      ignoredTags: ["script", "noscript", "style", "textarea", "code", "option"],
      throwOnError: false,
    });
  } catch { /* 渲染失败保留原文 */ }
}
/** 折叠内容懒渲染：首次展开（如 chunk 原文）时才编译公式，避免整页上千公式 upfront 渲染。 */
function lazyMath(detailsEl) {
  if (!detailsEl || detailsEl.dataset.mathLazy) return;
  detailsEl.dataset.mathLazy = "1";
  detailsEl.addEventListener("toggle", () => {
    if (detailsEl.open && !detailsEl.dataset.mathDone) {
      detailsEl.dataset.mathDone = "1";
      typesetMath(detailsEl);
    }
  });
}
/** 知识点类型中文标签。 */
const KT_LABEL = { definition: "定义", fact: "事实", concept: "概念", process: "过程", relationship: "关系", principle: "原理", quantitative: "定量", formula_based: "公式", generalization: "概括", example: "实例" };
function ktLabel(t) { return KT_LABEL[t] || t || ""; }

/**
 * 单问详情体（参考旧版 chunks-q-factual 设计）：
 * 元数据行 → 依据知识点卡片（解析命题）→ 来源 chunks（按教材分组、每 chunk 独立折叠卡）。
 */
function buildDetailBody(q) {
  const wrap = document.createElement("div");
  // ---- 元数据 ----
  const info = [];
  info.push(`plan: ${q.planId || "—"}`);
  if (q.groupId) info.push(`群: ${q.groupId}${q.groupTitle ? `「${q.groupTitle}」` : ""}`);
  info.push(`教材: ${(q.documentIds || []).join(", ") || "—"}`);
  const meta = document.createElement("p");
  meta.className = "hint";
  meta.textContent = info.join(" · ");
  wrap.appendChild(meta);

  const kmap = (browseData && browseData.knowledgeMap) || {};

  // ---- 依据知识点 ----
  const targets = q.knowledgeTargets || [];
  if (targets.length) {
    const h = document.createElement("div");
    h.className = "sec-title";
    h.textContent = `依据知识点（${targets.length}）`;
    wrap.appendChild(h);
    const kpList = document.createElement("div");
    kpList.className = "kp-list";
    for (const nodeId of targets) {
      const kp = kmap[nodeId];
      const card = document.createElement("div");
      card.className = "kp-card" + (kp ? "" : " kp-missing");
      if (kp) {
        const badge = kp.knowledgeType ? `<span class="kp-type">${esc(ktLabel(kp.knowledgeType))}</span>` : "";
        card.innerHTML = `${badge}<span class="kp-id">${esc(kp.id)}</span><span class="kp-prop">${esc(kp.proposition)}</span>`;
        card.title = nodeId;
      } else {
        card.innerHTML = `<span class="kp-id">${esc(nodeId)}</span><span class="hint">（未找到知识点文件——上游 knowledge jsonl 不在产物目录附近）</span>`;
      }
      kpList.appendChild(card);
    }
    wrap.appendChild(kpList);
  }

  // ---- 来源 chunks：按教材分组 ----
  const scs = q.sourceContexts || [];
  if (scs.length) {
    const multiDoc = new Set(scs.map((s) => s.documentId)).size > 1;
    const h = document.createElement("div");
    h.className = "sec-title";
    h.textContent = `来源 chunks（${scs.length}）`;
    wrap.appendChild(h);
    const byDoc = new Map();
    for (const sc of scs) {
      const d = sc.documentId || "—";
      if (!byDoc.has(d)) byDoc.set(d, []);
      byDoc.get(d).push(sc);
    }
    for (const [doc, list] of byDoc) {
      if (multiDoc || list.length > 1 || (q.documentIds || []).length > 1) {
        const dh = document.createElement("div");
        dh.className = "doc-header";
        dh.innerHTML = `📖 ${esc(sc0(list).documentTitle || doc)} <span class="hint">· ${list.length} chunk${list.length > 1 ? "s" : ""}</span>`;
        wrap.appendChild(dh);
      }
      for (const sc of list) {
        const chunk = document.createElement("details");
        chunk.className = "chunk-card";
        const sum = document.createElement("summary");
        const chap = (sc.chapterPath || []).join(" > ");
        sum.innerHTML = `<span class="chunk-doc">${esc(sc.documentTitle || sc.documentId)}</span> · ${esc(sc.chunkId)}${chap ? ` · ${esc(chap)}` : ""}${sc.truncated ? '<span class="trunc-badge">截断</span>' : ""}`;
        chunk.appendChild(sum);
        const pre = document.createElement("pre");
        pre.textContent = sc.content || "";
        chunk.appendChild(pre);
        wrap.appendChild(chunk);
        if ((sc.content || "").includes("$")) lazyMath(chunk);
      }
    }
  } else {
    const p = document.createElement("p");
    p.className = "hint";
    p.textContent = "（无来源上下文记录——旧产物）";
    wrap.appendChild(p);
  }
  return wrap;
}
function sc0(list) { return list[0] || {}; }
/** 问题覆盖的 chunk 键集合（<doc>::<chunk>），无 knowledgeTargets 时回退 sourceContexts。 */
function chunkKeysOf(q) {
  const keys = new Set((q.knowledgeTargets || []).map((t) => String(t).split("::").slice(0, 2).join("::")));
  if (!keys.size) for (const sc of q.sourceContexts || []) keys.add(`${sc.documentId}::${sc.chunkId}`);
  return keys;
}
/** 知识点序号（K 数字），用于 chunk 内排序。 */
function kpNumber(q) {
  const t = (q.knowledgeTargets || [])[0] || "";
  const m = String(t).match(/::K?(\d+)$/);
  return m ? Number(m[1]) : 9999;
}

function renderQList() {
  if (!browseData) return;
  populateTypeFilter();
  const type = $("filter-type").value;
  const qc = $("filter-qc").value;
  const runF = $("filter-run").value;
  const view = $("filter-view") ? $("filter-view").value : "";
  const base = (browseData.questions || []).filter((q) => {
    if (type && q.generationType !== type) return false;
    if (runF && (!q._origin || q._origin.run !== runF)) return false;
    if (qc === "passed") return !q.excluded;
    if (qc === "format_failed") return q.excludedBy === "format";
    if (qc === "qcheck_failed") return q.excludedBy === "qCheck" || (q.qCheck && q.qCheck.keep === false);
    if (qc === "unchecked") return !q.qCheck;
    return true;
  });
  const box = $("q-list");
  box.innerHTML = "";
  if (view === "single") return renderChunkView(box, base);
  const list = base.filter((q) => (view === "multi" ? chunkKeysOf(q).size > 1 : true));
  if (!list.length) { box.innerHTML = '<p class="hint">（无匹配问题）</p>'; return; }
  const ol = document.createElement("ol");
  ol.className = "q-list";
  for (const q of list) ol.appendChild(buildQItem(q));
  box.appendChild(ol);
}

/** 单条问题项（两种视角共用）。 */
function buildQItem(q, opts = {}) {
  const li = document.createElement("li");
  li.className = "q-item" + (q.excluded ? " excluded" : "");
  const line = document.createElement("div");
  const badge = document.createElement("span");
  badge.className = "ga-badge"; badge.textContent = opts.badge || q.generationType || "—";
  line.appendChild(badge);
  if (opts.showRun !== false && q._origin) {
    const src = document.createElement("span");
    src.className = "hint"; src.textContent = ` [${q._origin.run}]`;
    line.appendChild(src);
  }
  const span = document.createElement("span");
  span.textContent = " " + q.question;
  line.appendChild(span);
  li.appendChild(line);
  if ((q.question || "").includes("$")) typesetMath(line);
  // 单 chunk 视角：问题下方直接给出知识点命题
  if (opts.inlineKp) {
    const kmap = (browseData && browseData.knowledgeMap) || {};
    for (const nodeId of q.knowledgeTargets || []) {
      const kp = kmap[nodeId];
      const p = document.createElement("p");
      p.className = "q-kp-line";
      if (kp) p.innerHTML = `↳ <span class="kp-type">${esc(ktLabel(kp.knowledgeType))}</span><span class="kp-id">${esc(kp.id)}</span>${esc(kp.proposition)}`;
      else p.innerHTML = `↳ <span class="kp-id">${esc(nodeId)}</span>`;
      li.appendChild(p);
      if (kp && (kp.proposition || "").includes("$")) typesetMath(p);
    }
  }
  const chip = document.createElement("div");
  chip.className = "qcheck-chip";
  const parts = [];
  if (q.qCheck) {
    parts.push(q.qCheck.keep === false
      ? `<span class="qc-fail">Q 检查: ✗ ${esc(q.qCheck.reason)}</span>`
      : '<span class="qc-pass">Q 检查: ✓ 通过</span>');
  } else {
    parts.push('Q 检查: <span class="hint">未运行</span>');
  }
  if (q.formatCheck) {
    parts.push(q.formatCheck.ok === false
      ? `<span class="qc-fail">格式: ✗ ${(q.formatCheck.hits || []).join("; ")}</span>`
      : '<span class="qc-pass">格式: ✓</span>');
  }
  if (q.excluded) parts.push(`<span class="qc-fail">已剔除（${q.excludedBy}）</span>`);
  chip.innerHTML = parts.join("　");
  li.appendChild(chip);
  const det = document.createElement("details");
  det.className = "q-detail";
  det.innerHTML = "<summary>详情与来源</summary>";
  det.appendChild(buildDetailBody(q));
  li.appendChild(det);
  return li;
}

/**
 * 单 chunk 视角：先展示 chunk（含可展开原文），其下列出该 chunk 产出的全部
 * 单知识点问题（含命题行）。参考旧版「with-knowledge」审阅稿的编排。
 */
function renderChunkView(box, pool) {
  const groups = new Map(); // "doc::chunk" -> {questions: [], meta}
  for (const q of pool) {
    const keys = chunkKeysOf(q);
    if (keys.size > 1) continue; // 多 chunk 问题不进入本视角
    const key = keys.size ? [...keys][0] : "—::—";
    if (!groups.has(key)) groups.set(key, { questions: [], doc: key.split("::")[0], chunkId: key.split("::")[1] });
    groups.get(key).questions.push(q);
  }
  const sorted = [...groups.entries()].sort((a, b) => {
    const [ka, ga] = a, [kb, gb] = b;
    return ga.doc.localeCompare(gb.doc) || String(ga.chunkId).localeCompare(String(gb.chunkId), undefined, { numeric: true });
  });
  if (!sorted.length) { box.innerHTML = '<p class="hint">（无单 chunk 问题——当前筛选下全部为多 chunks 问题）</p>'; return; }
  for (const [key, g] of sorted) {
    g.questions.sort((a, b) => kpNumber(a) - kpNumber(b) || String(a.id).localeCompare(String(b.id)));
    const grp = document.createElement("details");
    grp.className = "chunk-group";
    grp.open = true;
    // 摘要头：教材 · chunk · 章节 · N 问
    const sc0v = (g.questions.find((q) => (q.sourceContexts || []).some((s) => `${s.documentId}::${s.chunkId}` === key)) || g.questions[0]);
    const sc = (sc0v.sourceContexts || []).find((s) => `${s.documentId}::${s.chunkId}` === key) || {};
    const chap = (sc.chapterPath || []).join(" > ");
    const sum = document.createElement("summary");
    sum.innerHTML = `📄 <span class="chunk-doc">${esc(sc.documentTitle || sc.documentId || g.doc)}</span> · ${esc(g.chunkId)}${chap ? ` · ${esc(chap)}` : ""} <span class="hint">· ${g.questions.length} 问</span>`;
    grp.appendChild(sum);
    // chunk 原文（默认折叠）
    if (sc.content) {
      const cc = document.createElement("details");
      cc.className = "chunk-card";
      const cs = document.createElement("summary");
      cs.textContent = "chunk 原文";
      cc.appendChild(cs);
      const pre = document.createElement("pre");
      pre.textContent = sc.content;
      cc.appendChild(pre);
      grp.appendChild(cc);
      if ((sc.content || "").includes("$")) lazyMath(cc);
    }
    const ol = document.createElement("ol");
    ol.className = "q-list";
    for (const q of g.questions) ol.appendChild(buildQItem(q, { inlineKp: true }));
    grp.appendChild(ol);
    box.appendChild(grp);
  }
  const head = document.createElement("p");
  head.className = "hint";
  head.textContent = `单 chunk 视角：${sorted.length} 个 chunk · ${pool.filter((q) => chunkKeysOf(q).size <= 1).length} 问（多 chunks 问题 ${pool.length - pool.filter((q) => chunkKeysOf(q).size <= 1).length} 问见「多 chunks」视角）`;
  box.insertBefore(head, box.firstChild);
}
function populateTypeFilter() {
  const sel = $("filter-type");
  for (const t of browseData.generationTypes || []) {
    if (![...sel.options].some((o) => o.value === t)) {
      const opt = document.createElement("option");
      opt.value = t; opt.textContent = t; sel.appendChild(opt);
    }
  }
}
$("filter-type").addEventListener("change", renderQList);
$("filter-qc").addEventListener("change", renderQList);
$("filter-run").addEventListener("change", renderQList);
if ($("filter-view")) $("filter-view").addEventListener("change", renderQList);

// ---- QC 运行 ----
function qcTargetOrigins() {
  const runF = $("filter-run").value;
  return (browseData && browseData.origins || []).filter((o) => !runF || o.run === runF);
}
async function runQc(kind, btn) {
  const targets = qcTargetOrigins();
  if (!targets.length) return alert("请先加载结果");
  if (kind !== "format" && !confirm(`将对 ${targets.length} 个 run 运行 Q 检查（LLM），确认？`)) return;
  btn.disabled = true; const oldLabel = btn.textContent; btn.textContent = "运行中…";
  let checked = 0, flagged = 0; const errs = [];
  for (const o of targets) {
    $("load-summary").textContent = `正在运行 ${kind}: ${o.run}…`;
    try {
      const r = await api("/api/qc-run", { outDir: o.outDir, run: o.run, kind });
      checked += r.checked; flagged += r.flagged;
      if (r.checked === 0) errs.push(`${o.run}: 检查了 0 问`);
    } catch (e) { errs.push(`${o.run}: ${e.message}`); }
  }
  if (errs.length) { $("load-summary").textContent = `${kind} 未完成——${errs.join("; ")}`; alert(`${kind} 未完成:\n${errs.join("\n")}`); }
  else { $("load-summary").textContent = `${kind} 完成：检查 ${checked} 问，未通过 ${flagged}`; }
  btn.disabled = false; btn.textContent = oldLabel;
  doBrowse();
}
$("qc-format-btn").addEventListener("click", () => runQc("format", $("qc-format-btn")));
$("qc-qcheck-btn").addEventListener("click", () => runQc("qcheck", $("qc-qcheck-btn")));

// ---- HTML 元素缺失补建 ----
document.addEventListener("DOMContentLoaded", () => {
  if (!$("dir-pick-btn")) {
    const bar = $("dir-input")?.parentElement;
    if (bar) {
      const btn = document.createElement("button");
      btn.id = "dir-pick-btn"; btn.className = "secondary mini"; btn.textContent = "选择…";
      bar.insertBefore(btn, $("dir-add-btn"));
      btn.addEventListener("click", () => {
        pickTarget = { mode: "dir", onPick: (p) => {
          const list = loadDirs();
          if (!list.some((d) => d.dir === p)) { list.push({ dir: p, enabled: true }); saveDirs(list); }
          renderDirList();
        }};
        $("pick-modal").classList.remove("hidden");
        $("pick-choose-btn").classList.remove("hidden");
        loadPickDir("/");
      });
    }
  }
  if (!$("pick-choose-btn")) {
    const head = $("pick-path")?.parentElement;
    if (head) {
      const btn = document.createElement("button");
      btn.id = "pick-choose-btn"; btn.className = "primary mini"; btn.textContent = "选择当前目录";
      head.insertBefore(btn, $("pick-close-btn"));
    }
  }
  renderDirList();
});
