/**
 * 小说去 AI 腔规则（借鉴 HannJia/Mobish，MIT License，做了中文小说适配）。
 * - 本地确定性体检：套话词表、重复句式、段尾总结、修饰堆叠、比喻密集。
 * - STYLE_PROMPT：写作 / 改稿 / 检查后修订共用；STYLE_CHECKLIST 是 30 条可读清单。
 */

export const STYLE_CHECKLIST = [
    { id: "pov-1", category: "视角", rule: "只写视角人物此刻能够察觉的事。" },
    { id: "pov-2", category: "视角", rule: "给传闻留着传话人的声音，不要直接写成事实。" },
    { id: "pov-3", category: "视角", rule: "猜测保留原有的把握程度，别把“疑心”写成“果然”。" },
    { id: "pov-4", category: "视角", rule: "同场几个动作要让人分得清谁动了手。" },
    { id: "pov-5", category: "视角", rule: "人物改口要有缘由，别前一句没认出、后一句叫出名字。" },
    { id: "scene-1", category: "场景", rule: "重要转折写出改变局势的那一下，不用一句“终于”带过。" },
    { id: "scene-2", category: "场景", rule: "上一场付出的代价要留到下一场，别转身就复原。" },
    { id: "scene-3", category: "场景", rule: "只挑会改变人物行动的环境细节，别在逃命时清点花色。" },
    { id: "scene-4", category: "场景", rule: "按人物眼下的需要安排观察顺序。" },
    { id: "scene-5", category: "场景", rule: "荣辱输赢落在场内可见的后果上，不靠旁白宣告。" },
    { id: "dialogue-1", category: "对白", rule: "熟人之间省去双方早已知晓的履历和设定。" },
    { id: "dialogue-2", category: "对白", rule: "让答话跟着说话人的利害走，不替对方科普。" },
    { id: "dialogue-3", category: "对白", rule: "给身份不同的人留下各自的用词。" },
    { id: "dialogue-4", category: "对白", rule: "已经听得出的态度少补一层说明，删掉解释情绪的副词。" },
    { id: "dialogue-5", category: "对白", rule: "留住有来由的结巴、口头禅和改口，不要统一修成书面语。" },
    { id: "syntax-1", category: "句法", rule: "让读者及时读到关键动作，别把核心词埋在一长串定语后。" },
    { id: "syntax-2", category: "句法", rule: "并列动作写清先后与同时的区别。" },
    { id: "syntax-3", category: "句法", rule: "对比的两边各自要有来由，别硬凑“不是 A，而是命运”。" },
    { id: "syntax-4", category: "句法", rule: "连用相同句型时，每一句都要带来新信息或变化。" },
    { id: "syntax-5", category: "句法", rule: "给长停顿或破折号一个听得出的理由。" },
    { id: "word-1", category: "用词", rule: "同一件东西沿用读者认得的称呼，别一段里换三种叫法。" },
    { id: "word-2", category: "用词", rule: "保留贴合人物出身和年代的字眼，别统一润成公文词。" },
    { id: "word-3", category: "用词", rule: "相近的修饰语只留承担意思的部分。" },
    { id: "word-4", category: "用词", rule: "比喻要接得上人物眼前的感受和处境，不用与机制无关的漂亮话。" },
    { id: "word-5", category: "用词", rule: "情绪有了着落就让动作继续，不再补一句总结心情。" },
    { id: "para-1", category: "段落", rule: "从眼前正在发生的事进入场景，少用大段背景说明开头。" },
    { id: "para-2", category: "段落", rule: "转场时交代读者缺的那点时间或位置。" },
    { id: "para-3", category: "段落", rule: "重提旧事时让读者得到一点新东西，不重复同义回忆。" },
    { id: "para-4", category: "段落", rule: "场景结尾留住尚在发生的影响，不停在“意义非凡”式总结。" },
    { id: "para-5", category: "段落", rule: "章末悬念要在本章找得到依据，不凭空宣告。" },
];

/** 给写作 / 修订 / 检查共用的去 AI 腔硬规则。 */
export const STYLE_PROMPT = `【去 AI 腔写作规则（必须遵守；与剧情要求冲突时以剧情为准）】
1. 不写解释型旁白，不写 NPC 嘴替：路人、同事、店员不主动解释自己的动机（如“以为没人”“顺口喊的”），情绪和存在感靠动作、停顿、错称呼、视线滑过、核对单据体现。
2. 不写段尾总结、升华、点题；场景停在人物反应或下一步行动上。
3. 删除空泛套话和解释情绪：「嘴角勾起一抹」「眼中闪过一丝」「不由得/不禁」「空气仿佛凝固了」「深吸一口气」「心中五味杂陈」「时间仿佛静止」「这让他明白」等。
4. 少用同一种句式：不要连用「不是…而是…」「仿佛…一样」「与其说…不如说…」；同一动作先用具体动作，再考虑比喻。
5. 同一段里比喻和修饰词不堆叠；每个比喻要接得上视角人物此刻的处境与感受，不写只为画面感的漂亮话。
6. 情绪已经通过动作/对白写出来的地方，不再补一句“他很愤怒/这足见自己很孤单”之类的说明。
7. 不重复同义扩写凑字数；旧事重提要带来新信息。
8. 对白符合人物身份与关系，不向对方复述双方都知道的事，不用“他愤怒地说”这类副词标签。
9. 以下为逐条检查清单：
${STYLE_CHECKLIST.map((x) => `- [${x.category}] ${x.rule}`).join("\n")}`;

const TERM_RULES = [
    {
        id: "stock-phrases", category: "文风·套话",
        terms: ["嘴角勾起一抹", "眼中闪过一丝", "不由得", "不禁", "值得一提的是", "从某种意义上说", "仿佛在诉说着", "空气仿佛凝固了", "心中五味杂陈", "一股莫名的", "深吸一口气", "时间仿佛静止"],
        suggestion: "若动作本身已能传达反应，删去套语或写出此刻特有的动作。",
    },
    {
        id: "paragraph-summary", category: "文风·段尾总结",
        terms: ["这让他明白", "这让她明白", "这一切意味着", "他终于明白", "她终于明白", "或许这就是", "这就是成长"],
        suggestion: "让本段停在人物的反应或下一步行动上，不补总结句。",
        onlyParagraphEnd: true,
    },
];

const PATTERN_RULES = [
    { id: "repeated-contrast", category: "文风·重复句式", pattern: /不是[^。！？\n]{1,30}?而是/g, threshold: 2, suggestion: "保留确实需要纠正误认的一处，其余直接写人物看到或听到的事。" },
    { id: "repeated-as-if", category: "文风·重复句式", pattern: /仿佛[^。！？\n]{1,30}?(?:一般|一样)/g, threshold: 2, suggestion: "留下贴合人物感受的比拟，其余直接描写。" },
    { id: "repeated-rather", category: "文风·重复句式", pattern: /与其说[^。！？\n]{1,30}?不如说/g, threshold: 2, suggestion: "把其中一次判断落到人物动作或对白上。" },
];

const MODIFIERS = ["缓慢", "迟缓", "温柔", "冰冷", "沉重", "深邃", "淡淡的", "微微", "轻轻", "静静", "默默", "缓缓"];
const SIMILES = ["仿佛", "宛如", "犹如", "好像", "像是", "如同"];

const clip = (s, n = 42) => (s.length > n ? `${s.slice(0, n)}…` : s);

function sentences(content) {
    return String(content || "").split(/(?<=[。！？!?…])|\n+/).map((s) => s.trim()).filter(Boolean);
}

function paragraphs(content) {
    return String(content || "").split(/\n+/).map((s) => s.trim()).filter(Boolean);
}

function countOccurrences(text, term) {
    if (!term) return 0;
    let n = 0, at = 0;
    while ((at = text.indexOf(term, at)) >= 0) { n++; at += term.length; }
    return n;
}

/** 对单章正文跑本地文风体检，返回与连贯性检查同结构的条目（level=suggestion）。 */
export function styleLocalChecks({ chapterNo, title, content }) {
    const items = [];
    const text = String(content || "");
    if (!text.trim()) return items;
    const loc = `第 ${chapterNo} 章${title ? `《${title}》` : ""}`;
    const push = (category, description, suggestion) => items.push({
        level: "suggestion", category, location: loc, description, suggestion,
    });

    for (const rule of TERM_RULES) {
        for (const term of rule.terms) {
            if (rule.onlyParagraphEnd) {
                for (const para of paragraphs(text)) {
                    const tail = para.slice(-60);
                    if (tail.includes(term)) {
                        const s = sentences(para).find((x) => x.includes(term)) || para;
                        push(rule.category, `段尾疑似总结「${term}」：「${clip(s)}」`, rule.suggestion);
                    }
                }
            } else {
                const n = countOccurrences(text, term);
                if (n) push(rule.category, `套话「${term}」出现 ${n} 次`, rule.suggestion);
            }
        }
    }

    for (const rule of PATTERN_RULES) {
        const hits = text.match(rule.pattern) || [];
        if (hits.length >= rule.threshold) {
            push(rule.category, `句式「${hits[0]}」出现 ${hits.length} 次；例句：「${clip(hits.slice(0, 2).join("」「"))}」`, rule.suggestion);
        }
    }

    const sents = sentences(text);
    const modHits = [];
    for (const s of sents) {
        const n = MODIFIERS.reduce((sum, w) => sum + countOccurrences(s, w), 0);
        if (n >= 3) modHits.push(clip(s));
    }
    if (modHits.length) push("文风·修饰堆叠", `一句里修饰词达到 3 个以上：${modHits.slice(0, 3).map((s) => `「${s}」`).join("；")}`, "删掉不承担信息的修饰语，只留关键动作。");

    const simileHits = [];
    for (const s of sents) {
        const n = SIMILES.reduce((sum, w) => sum + countOccurrences(s, w), 0);
        if (n >= 3) simileHits.push(clip(s));
    }
    if (simileHits.length) push("文风·比喻密集", `同一句/同一段比拟用语达到 3 次以上：${simileHits.slice(0, 2).map((s) => `「${s}」`).join("；")}`, "保留最能说明眼前情形的一处，其余改写为具体所见。");

    // 同一章同类合并，避免一份报告被套话刷屏
    const grouped = new Map();
    for (const it of items) {
        const key = `${it.category}|${it.description.replace(/出现 \d+ 次/g, "出现 N 次")}`;
        if (!grouped.has(key)) grouped.set(key, it);
    }
    const out = [...grouped.values()];
    const cap = 40;
    if (out.length <= cap) return out;
    const kept = out.slice(0, cap);
    kept.push({ level: "suggestion", category: "文风·其他", location: loc, description: `另有 ${out.length - cap} 条文风提示未逐条列出，建议通读该章整体压缩`, suggestion: "优先处理高频项，不用逐条套改。" });
    return kept;
}

/** AI 文风审查阶段的重点说明。 */
export const STYLE_AI_FOCUS = `文风与表达：检查套话、空泛形容词、段尾总结/升华、解释型旁白与 NPC 嘴替、人物改口无因、对白说明式复述、比喻与人物处境不符或密集堆叠、同义扩写凑字、视角越界。每条必须给出章节内可定位的原文短引与具体改法；category 统一以「文风·」开头（如 文风·套话、文风·对白、文风·视角、文风·比喻、文风·段尾总结）。作者刻意的重复、人物口头禅、必要的风格化表达不要报。`;
