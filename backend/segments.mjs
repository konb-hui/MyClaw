/**
 * 把她的一轮回复，按她**自己写的换行**落成多条消息。
 *
 * 人设要求她一条消息只写一行（微信那边就是这么发的），所以换行就是真实的
 * 发送边界。这里不猜句子、不按长度切——她写一行多长，那一条就多长；
 * App 收到的每条都是独立消息，长什么样就显示什么样。
 *
 * 只有两样东西不拆：``` 代码块和 | 开头的表格行，拆开会把渲染弄坏。
 * 行数太多（> max）时后面的并成最后一条，防止一次刷出几百条。
 */
export const MAX_SEGMENTS = 40;

export function splitAgentReply(text, max = MAX_SEGMENTS) {
    const raw = String(text ?? "").replace(/\r\n/g, "\n");
    if (!raw.trim()) return [];
    const lines = raw.split("\n");
    const out = [];
    let i = 0;
    while (i < lines.length) {
        const line = lines[i];
        const t = line.trim();
        if (!t) { i++; continue; }

        // 代码块：从 ``` 到配对的 ```，整块一条
        if (t.startsWith("```")) {
            const block = [line];
            i++;
            while (i < lines.length) {
                block.push(lines[i]);
                const closing = lines[i].trim().startsWith("```");
                i++;
                if (closing) break;
            }
            out.push(block.join("\n").trim());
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
            out.push(block.join("\n").trim());
            continue;
        }

        out.push(t);
        i++;
    }

    if (out.length <= max) return out;
    return [...out.slice(0, max - 1), out.slice(max - 1).join("\n")];
}
