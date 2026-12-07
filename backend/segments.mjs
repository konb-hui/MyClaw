/**
 * 把她的一轮回复，按她**自己写的换行**落成多条消息。
 *
 * 人设要求她一条消息只写一行（微信那边就是这么发的），所以换行就是真实的
 * 发送边界。这里不猜句子、不按长度切——她写一行多长，那一条就多长。
 *
 * 不拆的结构（拆开会把渲染弄坏）：
 * - ``` 和 ~~~ 围栏代码块（含未闭合的异常输入）
 * - 4 空格 / Tab 缩进的代码块
 * - | 开头的表格
 * - > 开头的多行引用
 *
 * 极端长的单行会按 MAX_SEGMENT_CHARS 硬切（仅普通文本）；代码/表格/引用
 * 优先保持完整。行数太多（> max）时后面的并成最后一条，防止一次刷出几百条。
 */
export const MAX_SEGMENTS = 40;
export const MAX_SEGMENT_CHARS = 8000;

const FENCE_RE = /^(`{3,}|~{3,})/;
const INDENT_RE = /^(?: {4}|\t)/;

function runLengthAt(lines, start) {
    let n = 0;
    for (let i = start; i < lines.length && INDENT_RE.test(lines[i]); i++) n++;
    return n;
}

const isClosingFence = (line, ch, len) => {
    const t = line.trim();
    if (t.length < len || t[0] !== ch) return false;
    const body = ch === "`" ? /^`+$/ : /^~+$/;
    return body.test(t);
};

export function splitAgentReply(text, max = MAX_SEGMENTS) {
    const raw = String(text ?? "").replace(/\r\n?/g, "\n");
    if (!raw.trim()) return [];
    const lines = raw.split("\n");
    const out = [];
    let i = 0;
    while (i < lines.length) {
        const line = lines[i];
        const t = line.trim();
        if (!t) { i++; continue; }

        // 围栏代码块：``` 或 ~~~，整块一条；没闭合就一直收到结尾
        const fence = t.match(FENCE_RE);
        if (fence) {
            const marker = fence[1];
            const ch = marker[0];
            const len = marker.length;
            const block = [line];
            i++;
            while (i < lines.length) {
                const cur = lines[i];
                block.push(cur);
                i++;
                if (isClosingFence(cur, ch, len)) break;
            }
            out.push(block.join("\n").replace(/\n+$/, ""));
            continue;
        }

        // 表格：连续的 |...| 行整块一条，别拆成一根根竖线
        if (t.startsWith("|")) {
            const block = [line];
            i++;
            while (i < lines.length && lines[i].trim().startsWith("|")) {
                block.push(lines[i]);
                i++;
            }
            out.push(block.join("\n").replace(/\n+$/, ""));
            continue;
        }

        // 多行引用：连续的 > 行保持一块
        if (t.startsWith(">")) {
            const block = [line];
            i++;
            while (i < lines.length && lines[i].trim().startsWith(">")) {
                block.push(lines[i]);
                i++;
            }
            out.push(block.join("\n").replace(/\n+$/, ""));
            continue;
        }

        // 缩进代码块：4 空格或 Tab 开头的连续行；中间的空白行只要后面还是缩进行就保留。
        // 判定要保守：至少两行连续缩进，或上一行是空行/开头才算代码块。
        // 这样「  第一行\n\t第二行」仍按普通文本清掉首尾空白，不会把单个续行误判成代码。
        if (INDENT_RE.test(line) && ((i === 0 || !lines[i - 1].trim()) || runLengthAt(lines, i) >= 2)) {
            const block = [line];
            i++;
            while (i < lines.length) {
                if (INDENT_RE.test(lines[i])) {
                    block.push(lines[i]);
                    i++;
                    continue;
                }
                if (!lines[i].trim()) {
                    let j = i;
                    while (j < lines.length && !lines[j].trim()) j++;
                    if (j < lines.length && INDENT_RE.test(lines[j])) {
                        block.push(...lines.slice(i, j));
                        i = j;
                        continue;
                    }
                }
                break;
            }
            out.push(block.join("\n").replace(/\n+$/, ""));
            continue;
        }

        // 普通文本行：极端长行硬切，避免单条消息无限大
        if (t.length > MAX_SEGMENT_CHARS) {
            for (let p = 0; p < t.length; p += MAX_SEGMENT_CHARS) {
                out.push(t.slice(p, p + MAX_SEGMENT_CHARS));
            }
        } else {
            out.push(t);
        }
        i++;
    }

    if (out.length <= max) return out;
    return [...out.slice(0, max - 1), out.slice(max - 1).join("\n")];
}
