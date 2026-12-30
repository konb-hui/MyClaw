/**
 * 生成后质量检查（启发式初筛，不代替人工/模型审查）。
 * 结果分级：pass / warning / blocked。只报告并给建议，不修改正文，不自动重写。
 * 降误报原则：单个句式出现不直接判定为问题；结合频率、密度与重复程度，
 * 区分正常修辞（偶发、承担纠正误认/强调功能）与机械化表达（高频复现）。
 */
const PATTERN_RULES = [
  { re: /不是[^，。；\n]{1,24}，而是/g, label: "「不是…而是…」", threshold: 3, suggestion: "保留确实需要纠正误认的一处，其余直接写人物看到或听到的事" },
  { re: /仿佛[^。！？\n]{1,30}?(?:一般|一样)/g, label: "「仿佛…一样」", threshold: 3, suggestion: "留下贴合人物感受的比拟，其余直接描写" },
  { re: /与其说[^。！？\n]{1,30}不如说/g, label: "「与其说…不如说…」", threshold: 2, suggestion: "把其中一次判断落到人物动作或对白上" },
];
const STOCK_PHRASES = ["嘴角勾起一抹", "眼中闪过一丝", "空气仿佛凝固了", "心中五味杂陈", "时间仿佛静止", "一股莫名的"];
const EMOTION_LABELS = ["心中涌起", "心头一震", "眼神复杂", "指节泛白"];

export function checkText(text, { task = "general-novel", forbiddenWords = [], maxChars = null } = {}) {
  const s = String(text || "");
  const issues = [];
  if (!s.trim()) issues.push({ level: "blocked", kind: "empty", message: "输出为空", suggestion: "检查模型通道与任务上下文后重试" });
  for (const w of forbiddenWords) {
    if (w && s.includes(w)) issues.push({ level: "blocked", kind: "forbidden", message: `命中项目红线词「${w}」`, suggestion: "按项目红线改写该处，或确认是否为误报语境" });
  }
  if (maxChars && s.length > maxChars) issues.push({ level: "warning", kind: "length", message: `输出 ${s.length} 字，超过上限 ${maxChars}`, suggestion: "压缩或分段输出" });

  const per1000 = (n) => (s.length ? (n / s.length) * 1000 : 0);
  for (const { re, label, threshold, suggestion } of PATTERN_RULES) {
    const n = (s.match(re) || []).length;
    // 偶发（<阈值）视为正常修辞不报；高频或高密度才警告
    if (n >= threshold || (n >= 2 && per1000(n) > 4)) {
      issues.push({ level: "warning", kind: "ai-tone", message: `${label}出现 ${n} 次，疑似机械化复现`, suggestion });
    }
  }
  const stockHits = STOCK_PHRASES.flatMap((w) => Array(s.split(w).length - 1).fill(w));
  if (stockHits.length >= 2) {
    issues.push({ level: "warning", kind: "ai-tone", message: `空泛套话出现 ${stockHits.length} 次（${[...new Set(stockHits)].join("、")}）`, suggestion: "若动作本身已能传达反应，删去套语或写出此刻特有的动作" });
  }
  const labelHits = EMOTION_LABELS.flatMap((w) => Array(s.split(w).length - 1).fill(w));
  if (labelHits.length >= 3) {
    issues.push({ level: "warning", kind: "ai-tone", message: `情绪标签化表达出现 ${labelHits.length} 次`, suggestion: "情绪已由动作/对白表达处删去标签，保留真正需要点明的少数" });
  }
  const paras = s.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  if (paras.length >= 8) {
    const lens = paras.map((p) => p.length);
    const avg = lens.reduce((a, b) => a + b, 0) / lens.length;
    const uniform = lens.filter((l) => Math.abs(l - avg) < avg * 0.12).length;
    if (uniform / paras.length > 0.85) issues.push({ level: "warning", kind: "uniform-paragraphs", message: "段落长度过于均匀，疑似模板化组织", suggestion: "让段落随场景节奏自然长短交错" });
  }
  const status = issues.some((i) => i.level === "blocked") ? "blocked" : issues.length ? "warning" : "pass";
  return { status, task, issues, checked_at: new Date().toISOString() };
}
