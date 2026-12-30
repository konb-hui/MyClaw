/**
 * 生成后质量检查（启发式初筛，不代替人工/模型审查）。
 * 结果分级：pass / warning / blocked。只报告，不修改正文，不自动重写。
 * 提示词注入不等于模型遵守；本检查是第一道机检，审查任务做第二道。
 */
const AI_TONE_PATTERNS = [
  { re: /不是[^，。；\n]{1,20}，而是/g, label: "「不是X，而是Y」句式" },
  { re: /指节泛白/g, label: "套词「指节泛白」" },
  { re: /缓缓地|淡淡地|微微地/g, label: "「缓缓/淡淡/微微」式副词堆叠" },
  { re: /心中涌起|心头一震|眼神复杂/g, label: "情绪标签化表达" },
];

export function checkText(text, { task = "general-novel", forbiddenWords = [], maxChars = null } = {}) {
  const s = String(text || "");
  const issues = [];
  if (!s.trim()) issues.push({ level: "blocked", kind: "empty", message: "输出为空" });
  for (const w of forbiddenWords) {
    if (w && s.includes(w)) issues.push({ level: "blocked", kind: "forbidden", message: `命中项目红线词「${w}」` });
  }
  if (maxChars && s.length > maxChars) issues.push({ level: "warning", kind: "length", message: `输出 ${s.length} 字，超过上限 ${maxChars}` });
  for (const { re, label } of AI_TONE_PATTERNS) {
    const n = (s.match(re) || []).length;
    if (n) issues.push({ level: "warning", kind: "ai-tone", message: `${label}出现 ${n} 次` });
  }
  // 段落模板化初筛：连续多段句数完全相同且段长接近
  const paras = s.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  if (paras.length >= 6) {
    const lens = paras.map((p) => p.length);
    const avg = lens.reduce((a, b) => a + b, 0) / lens.length;
    const uniform = lens.filter((l) => Math.abs(l - avg) < avg * 0.15).length;
    if (uniform / paras.length > 0.8) issues.push({ level: "warning", kind: "uniform-paragraphs", message: "段落长度过于均匀，疑似模板化组织" });
  }
  const status = issues.some((i) => i.level === "blocked") ? "blocked" : issues.length ? "warning" : "pass";
  return { status, task, issues, checked_at: new Date().toISOString() };
}
