// 假 agent：只用于验证接线，不碰真模型
// TEST_SLOW=1 时把思考和工具拉长到几秒，方便看页面直播效果/截图
import fs from "node:fs";
import readline from "node:readline";
const IMG = process.env.TEST_IMAGE || "";
const SLOW = process.env.TEST_SLOW === "1";
const SCALE = Math.max(1, Number(process.env.TEST_SCALE || 1));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms * SCALE));
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
    const msg = JSON.parse(line);
    if (msg.method === "initialize") {
        reply(msg.id, { protocolVersion: 1, agentCapabilities: {}, authMethods: [] });
    } else if (msg.method === "session/new") {
        reply(msg.id, { sessionId: "test-session" });
    } else if (msg.method === "session/prompt") {
        handlePrompt(msg);
    }
});
async function handlePrompt(msg) {
    const blocks = msg.params.prompt || [];
    fs.appendFileSync(process.env.TEST_TRACE || "trace.log", JSON.stringify(blocks.map((b) => b.type === "image" ? "IMAGE(" + b.data.length + ")" : b.text)) + "\n");
    // 故障注入：用于验证「回合异常结束也能释放 busy / 任务标 failed」。
    // 只认最后一段用户正文，避免历史预置文本里出现同样的词而误触发。
    const lastText = [...blocks].reverse().find((b) => b.type === "text")?.text || "";
    if (lastText.trim() === "触发异常") {
        process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32000, message: "fake agent boom" } }) + "\n");
        return;
    }
    notify("session/update", { sessionId: "test-session", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "收到，" } } });
    // 思考流：一段一段吐，验证页面累积显示、限频广播
    const thinks = ["先看对方要什么。", "翻一下最近的记录，确认上下文。", "图要重画一张，别拿旧的糊弄。"];
    for (const t of thinks) {
        notify("session/update", { sessionId: "test-session", update: { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: t } } });
        if (SLOW) await sleep(420);
    }
    notify("session/update", { sessionId: "test-session", update: { sessionUpdate: "tool_call", toolCallId: "t1", title: "画图", status: "completed", rawInput: { description: "poolside 夜景，重画一版" }, rawOutput: IMG ? `saved to ${IMG}` : "" } });
    if (SLOW) await sleep(300);
    // 模拟真实一轮里成串的工具调用：验证页面只留一行、不刷屏
    const names = ["bash", "read", "task_output"];
    for (let i = 2; i <= 16; i++) {
        notify("session/update", { sessionId: "test-session", update: { sessionUpdate: "tool_call", toolCallId: "t" + i, title: names[i % 3], status: "in_progress", rawInput: { command: "node step-" + i + ".mjs", path: "D:\\Fairy\\storage\\tmp" + i } } });
        if (SLOW) await sleep(180);
        notify("session/update", { sessionId: "test-session", update: { sessionUpdate: "tool_call_update", toolCallId: "t" + i, status: "completed" } });
        if (SLOW) await sleep(120);
    }
    // 工具结果里夹一张旧图路径，验证“只认 deliver-assets、不认旁路”
    notify("session/update", { sessionId: "test-session", update: { sessionUpdate: "tool_call", toolCallId: "t17", title: "画图", status: "completed", rawInput: { description: "收尾图" }, rawOutput: `saved to ${process.env.TEST_STALE || ""}` } });
    if (SLOW) await sleep(400);
    const text = process.env.TEST_STALE
        ? `画好了 <deliver-assets> <media type="image" src="${IMG}" alt="test" /> </deliver-assets> 收尾`
        : `画好了 ${IMG}`;
    notify("session/update", { sessionId: "test-session", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } } });
    reply(msg.id, { stopReason: "end_turn" });
}
function reply(id, result) { process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n"); }
function notify(method, params) { process.stdout.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n"); }
