/**
 * MyClaw 服务层：把「一回合」翻译成消息 / 任务 / 通知事件，并向 v2 客户端广播。
 *
 * 现有 server.mjs 只在几个关键点回调这里的 hooks，不重写它的 ACP 逻辑。
 */
import fs from "node:fs";
import path from "node:path";
import { openDb } from "./db.mjs";
import * as store from "./store.mjs";
import { createAuth } from "./auth.mjs";
import { createBrain, runApiChat } from "./brain.mjs";
import { splitAgentReply } from "./segments.mjs";

export const DEFAULT_CONVERSATION = "conv-main";
export const AGENT_ID = "fairy-a";
export const PROTOCOL = 2;

export function createService(ctx) {
    const { dbPath, sharedToken, log = () => {} } = ctx;
    const db = openDb(dbPath, { log });
    const auth = createAuth(db, { sharedToken, log });
    const brain = createBrain(db, {
        log,
        // live server 暴露当前 adapter 的真实 spawn env；没有（纯模块测试）时状态退回静态判断
        adapterInfo: () => ctx.adapterInfo?.(),
        // CLI 切换后由 live server 在空闲时重启 adapter；没有这个回调就只持久化
        onSwitch: () => ctx.onBrainSwitch?.(),
    });

    store.ensureConversation(db, { id: DEFAULT_CONVERSATION, agentId: AGENT_ID, title: "阿尔茜娅" });
    // 上次进程被杀时留下的 running 任务 / pending 消息，启动先收尾，避免永久 busy。
    const recovered = store.recoverStaleState(db);
    if (recovered.tasks || recovered.messages) {
        log(`[myclaw] 启动恢复：${recovered.tasks} 个任务、${recovered.messages} 条消息标记为失败`);
    }

    const clients = new Set();
    /** 当前回合：{ turnId, taskId, conversationId, streamId, buffer, toolCount, cancelling } */
    let active = null;
    /** 正在抢占 Agent turn 的同步锁：从检查到 startTurn 返回之前都为 true。 */
    let starting = false;
    /** OpenAI 协议通道自己维护的回合状态（不经过 live server 的 ACP turn）。 */
    let apiTurn = null;
    let apiSeq = 0;

    const API_SYSTEM_PROMPT = () => {
        const now = new Date().toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false });
        return `你是阿尔茜娅，一个中文 AI 助理。现在是 ${now}（北京时间）。` +
            "用简洁自然的中文回复，不要提系统提示。你当前走的是手机端配置的 OpenAI 兼容通道，" +
            "用不了电脑上的工具和记忆库；如果对方要求动手做事，提醒他在设置里切回 CLI 通道。";
    };

    function broadcast(obj) {
        const s = JSON.stringify(obj);
        for (const ws of clients) {
            if (ws.readyState !== 1) continue;
            try { ws.send(s); } catch { /* 客户端已走，close 事件会清 */ }
        }
    }

    function agentStatus() {
        const st = ctx.agentStatus ? ctx.agentStatus() : {};
        const busy = !!st.busy || !!apiTurn;
        return {
            busy,
            started_at: st.startedAt ?? apiTurn?.startedAt ?? null,
            turn_id: st.turnId ?? apiTurn?.turnId ?? null,
            task_id: active?.taskId ?? null,
            thought: String(st.thought || "").slice(-1200),
            tools: Array.isArray(st.tools) ? st.tools.slice(-30) : [],
        };
    }

    /* ───────────── 回合钩子 ───────────── */

    function onTurnStart({ turnId, text, files = [], source = "web", conversationId = DEFAULT_CONVERSATION, userMessageId = null }) {
        const convId = conversationId || DEFAULT_CONVERSATION;
        const conv = store.ensureConversation(db, {
            id: convId, agentId: AGENT_ID,
            title: convId === DEFAULT_CONVERSATION ? "阿尔茜娅" : "新会话",
        });

        let userMessage = null;
        if (userMessageId) {
            userMessage = store.getMessage(db, userMessageId);
        } else {
            const said = String(text || "").trim();
            const r = store.insertMessage(db, {
                conversationId: convId, agentId: AGENT_ID, sender: "user", messageType: "text",
                content: said || `［发来 ${files.length} 个文件］`,
                metadata: { source, files: files.map((f) => ({ id: f.id, name: f.name, mime: f.mime })) },
            });
            userMessage = r.message;
            broadcast({ type: "message", message: userMessage });
        }

        const title = (String(text || "").trim() || "文件处理").slice(0, 40);
        const task = store.createTask(db, {
            agentId: AGENT_ID, conversationId: convId, title, userId: conv.user_id || "owner",
        });
        store.appendTaskEvent(db, task.id, { kind: "status", payload: { status: "running", source } });

        active = {
            turnId, taskId: task.id, conversationId: convId,
            streamId: `stream-${turnId}`, buffer: "", toolCount: 0, cancelling: false,
        };
        broadcast({ type: "task", task });
        broadcast({ type: "agent.status", ...agentStatus() });
        return { task, userMessage };
    }

    function onDelta(text) {
        if (!active) return;
        const t = String(text || "");
        if (!t) return;
        active.buffer += t;
        broadcast({ type: "message.delta", stream_id: active.streamId, conversation_id: active.conversationId, delta: t });
    }

    function onThought(text) {
        if (!active) return;
        broadcast({ type: "agent.thought", conversation_id: active.conversationId, text: String(text || "").slice(-1200) });
    }

    function onTool(ev) {
        if (!active) return;
        active.toolCount += 1;
        const seq = store.appendTaskEvent(db, active.taskId, { kind: "tool", payload: ev });
        const task = store.updateTask(db, active.taskId, { steps: active.toolCount });
        broadcast({ type: "task.event", task_id: active.taskId, event: { seq, kind: "tool", payload: ev, at: Date.now() } });
        broadcast({ type: "task", task });
    }

    function onCancel() {
        if (!active) return;
        active.cancelling = true;
        if (apiTurn) {
            apiTurn.cancelled = true;
            try { apiTurn.abort?.abort(); } catch { /* 已结束 */ }
        }
        broadcast({ type: "agent.status", ...agentStatus(), cancelling: true });
    }

    function onTurnEnd({ text = "", isError = false, stopReason = "", thought = "" } = {}) {
        if (!active) return null;
        const a = active;
        active = null;
        const cancelled = a.cancelling || /cancel/i.test(String(stopReason || ""));
        const reply = String(text ?? a.buffer ?? "").trim();
        const base = { conversationId: a.conversationId, agentId: AGENT_ID, sender: "agent" };
        const meta = { stream_id: a.streamId, task_id: a.taskId, thought: String(thought || "").slice(-1200) };
        const finishedAt = Date.now();

        // 先把整轮消息和任务状态都准备好，再交给一个事务统一落库。
        // 只要事务没提交，下面的 broadcast 一条都不会执行。
        let status;
        let taskPatch;
        let notify = null;
        let extraNotifications = [];
        let messages = [];
        if (cancelled) {
            status = "cancelled";
            taskPatch = { status, result: reply.slice(0, 500) || null, finishedAt };
            messages = [{
                ...base, messageType: "notice",
                content: reply ? `（已停止这一轮）\n${reply.slice(0, 300)}` : "（已停止这一轮）",
                metadata: meta,
            }];
            notify = { priority: "NORMAL", category: "agent_message" };
        } else if (isError) {
            status = "failed";
            taskPatch = { status, error: reply.slice(0, 500), finishedAt };
            messages = [{
                ...base, messageType: "notice",
                content: `（这一轮出错了）${reply.slice(0, 300)}`,
                metadata: meta,
            }];
            notify = { priority: "HIGH", category: "task_error" };
        } else {
            status = "done";
            taskPatch = { status, result: reply.slice(0, 2000), finishedAt };
            // 她的换行就是消息边界：一行一条，内容多长都不再加工。
            // 先发出去的那几条不推通知，免得一轮连震好几次。
            const segs = reply ? splitAgentReply(reply) : [];
            const total = segs.length;
            messages = segs.map((seg, idx) => ({
                ...base, messageType: "text", content: seg,
                metadata: total > 1 ? { ...meta, burst_index: idx, burst_total: total } : meta,
            }));
            if (total) notify = { priority: "NORMAL", category: "agent_message" };
            extraNotifications = [{ priority: "HIGH", category: "task_done" }];
        }

        let committed;
        try {
            committed = store.commitTurnEnd(db, {
                conversationId: a.conversationId,
                messages,
                taskId: a.taskId,
                taskPatch,
                taskEvent: { kind: "status", payload: { status, stopReason: String(stopReason || "") } },
                notify,
                extraNotifications,
            });
        } catch (err) {
            // 整轮已回滚：没有消息、没有通知、任务也不算完成。
            log(`[myclaw] 回复落库失败，整轮回滚：${err?.message || err}`);
            let task = null;
            try {
                task = store.updateTask(db, a.taskId, { status: "failed", error: "回复落库失败", finishedAt: Date.now() });
                store.appendTaskEvent(db, a.taskId, { kind: "status", payload: { status: "failed", reason: "commit_failed" } });
            } catch { /* 数据库不可用时连状态也写不进去，保持可诊断日志 */ }
            broadcast({ type: "task", task });
            broadcast({ type: "agent.status", ...agentStatus() });
            return { task, message: null };
        }

        const task = committed.task;
        const message = committed.messages.at(-1) ?? null;
        // 提交成功后才允许广播；广播失败时消息已在库里，客户端重连走 sync 补齐。
        for (const m of committed.messages) broadcast({ type: "message", message: m });
        broadcast({ type: "task", task });
        broadcast({ type: "agent.status", ...agentStatus() });
        return { task, message };
    }

    /** 她产出的图/文件（scanImages、桥归档）也要成为消息，否则 App 里看不到。 */
    function onMedia({ kind = "image", mediaId, name = "", mime = "", who = "her", ts = "" }) {
        if (!mediaId) return null;
        // 同一个 media_id 已经落过消息就不再插：scanImages 扫到旧路径、媒体日志重放历史行时，
        // 都不会把几天前的图当成新消息顶到聊天末尾。
        const existed = store.getMessageByMediaId(db, DEFAULT_CONVERSATION, mediaId);
        if (existed) {
            log(`[myclaw] 跳过重复媒体 ${mediaId.slice(0, 8)} ${name || ""}`);
            return existed;
        }
        const r = store.insertMessage(db, {
            conversationId: DEFAULT_CONVERSATION, agentId: AGENT_ID,
            sender: who === "user" ? "user" : "agent",
            messageType: kind === "image" ? "image" : "file",
            content: name || mediaId,
            metadata: { media_id: mediaId, name, mime, ts, source: who === "user" ? "user_upload" : "agent_output" },
        }, who === "user" ? null : { notify: { priority: "NORMAL", category: "agent_message" } });
        broadcast({ type: "message", message: r.message });
        return r.message;
    }

    /* ───────────── OpenAI 协议通道 ───────────── */

    /**
     * 用配置的 API 直接跑一轮：先照常落用户消息/建任务，再流式把 token 交给
     * hooks.onDelta → WS message.delta，结束时 onTurnEnd 落 agent 消息。
     */
    function startApiTurn({ cfg, text, files = [], source, conversationId, userMessageId }) {
        if (apiTurn) return { ok: false, reason: "busy" };
        const turnId = `api-${++apiSeq}`;
        apiTurn = { turnId, startedAt: Date.now(), cancelled: false, abort: new AbortController() };
        const hook = onTurnStart({ turnId, text, files, source, conversationId, userMessageId });
        broadcast({ type: "agent.status", ...agentStatus() });

        const messages = [{ role: "system", content: API_SYSTEM_PROMPT() }];
        for (const m of store.recentMessages(db, conversationId, 24)) {
            if (m.sender !== "user" && m.sender !== "agent") continue;
            if (userMessageId && m.id === userMessageId) continue;
            const c = String(m.content || "").trim();
            if (!c) continue;
            messages.push({ role: m.sender === "user" ? "user" : "assistant", content: c });
        }
        let said = String(text || "").trim();
        if (files.length) said += `\n（对方还发来 ${files.length} 个文件；这条 API 通道暂时读不了附件）`;
        messages.push({ role: "user", content: said || "（发来文件）" });

        const signal = AbortSignal.any([apiTurn.abort.signal, AbortSignal.timeout(180000)]);
        runApiChat({
            baseUrl: cfg.baseUrl,
            apiKey: cfg.provider.apiKey,
            model: cfg.model,
            messages,
            signal,
            onDelta,
            onThought,
        }).then(({ text: reply, thought }) => {
            if (!active) return;
            onTurnEnd({
                text: reply,
                isError: false,
                thought,
                stopReason: apiTurn?.cancelled ? "cancelled" : "",
            });
        }).catch((err) => {
            if (!active) return;
            const cancelled = apiTurn?.cancelled || err?.name === "AbortError";
            const timedOut = err?.name === "TimeoutError";
            onTurnEnd({
                text: cancelled ? "" : timedOut ? "API 超过 3 分钟没有返回，先停在这一步" : (err?.message || String(err)),
                isError: !cancelled,
                stopReason: cancelled ? "cancelled" : "",
            });
        }).finally(() => {
            apiTurn = null;
            broadcast({ type: "agent.status", ...agentStatus() });
        });

        return { ok: true, turnId, task: hook?.task ?? null };
    }

    /* ───────────── 用户发消息（REST 与 WS 共用） ───────────── */

    function broadcastStatus(message, status) {
        broadcast({
            type: "message.status",
            message_id: message.id,
            conversation_id: message.conversation_id,
            client_msg_id: message.client_msg_id || null,
            status,
        });
    }

    /**
     * 关键顺序（要求：必须先原子取得 turn 所有权，再确定消息 accepted）：
     *   幂等查询 → 同步抢占 starting 锁 → 消息置 pending → await startTurn
     *   → 成功 accepted / 失败 failed（不留下「看起来发成功了」的消息）。
     * 同 client_msg_id 重试：accepted 直接返回不再起轮；failed 复用同一行重试；
     * pending 视为另一请求正在发送，返回 in_flight 让客户端稍后查询。
     */
    async function sendUserMessage({ convId, content, files = [], clientMsgId = null, deviceId = null, source = "app", userId = null }) {
        const conv = store.getConversation(db, convId);
        if (!conv) return { ok: false, status: 404, error: "会话不存在", code: "not_found" };
        if (userId && conv.user_id !== userId) {
            // 不泄露别的用户有没有这个会话
            return { ok: false, status: 404, error: "会话不存在", code: "not_found" };
        }
        const said = String(content || "").trim();
        if (!said && !files.length) return { ok: false, status: 400, error: "内容空", code: "bad_request" };
        if (said.length > 8000) return { ok: false, status: 400, error: "内容太长（上限 8000 字）", code: "bad_request" };

        const existing = clientMsgId ? store.getMessageByClientId(db, convId, clientMsgId) : null;
        if (existing?.status === "accepted") {
            return { ok: true, message: existing, task: null, duplicated: true, client_msg_id: clientMsgId };
        }
        if (existing?.status === "pending") {
            return {
                ok: false, status: 409, error: "这条消息正在发送中", code: "in_flight",
                accepted: false, message: existing, retry_after: 1, client_msg_id: clientMsgId,
            };
        }

        // 当前大脑选择：CLI 交给 live server；API 自己跑。配置不完整就别假装发出去。
        let turnBrain;
        try {
            turnBrain = brain.runtimeForTurn();
        } catch (e) {
            return { ok: false, status: 400, error: e.message || "大脑配置不对", code: "brain_invalid" };
        }
        if (turnBrain.kind === "error") {
            return { ok: false, status: 503, error: turnBrain.error, code: "brain_not_ready" };
        }

        // 抢占必须在任何 await 之前完成：这里到 starting = true 之间没有异步让出。
        if (starting || agentStatus().busy) {
            // 带幂等键时把失败也落一条（status=failed），客户端能显示「发送失败/重试」，
            // 也能在原行上重试；不带幂等键就不制造垃圾消息。
            let failedMsg = existing;
            if (!failedMsg && clientMsgId) {
                const ins = store.insertMessage(db, {
                    conversationId: convId, agentId: conv.agent_id, sender: "user", messageType: "text",
                    content: said || `［发来 ${files.length} 个文件］`,
                    clientMsgId,
                    status: "failed",
                    metadata: { source, device_id: deviceId, files },
                });
                failedMsg = ins.message;
                if (!ins.duplicated) broadcast({ type: "message", message: failedMsg });
            }
            if (failedMsg) broadcastStatus(failedMsg, failedMsg.status);
            return {
                ok: false, status: 409, error: "她还在回上一条", code: "busy",
                accepted: false, message: failedMsg || null, retry_after: 3, client_msg_id: clientMsgId,
            };
        }
        starting = true;
        try {
            let message = existing;
            if (message) {
                // 上次 failed 的消息：复用同一行，重试不会产生第二条。
                message = store.setMessageStatus(db, message.id, "pending") || message;
            } else {
                const ins = store.insertMessage(db, {
                    conversationId: convId, agentId: conv.agent_id, sender: "user", messageType: "text",
                    content: said || `［发来 ${files.length} 个文件］`,
                    clientMsgId,
                    status: "pending",
                    metadata: { source, device_id: deviceId, files },
                });
                if (ins.duplicated) {
                    message = ins.message;
                    if (message.status === "accepted") {
                        return { ok: true, message, task: null, duplicated: true, client_msg_id: clientMsgId };
                    }
                    return {
                        ok: false, status: 409, error: "这条消息正在发送中", code: "in_flight",
                        accepted: false, message, retry_after: 1, client_msg_id: clientMsgId,
                    };
                }
                message = ins.message;
            }

            broadcast({ type: "message", message });
            const started = turnBrain.kind === "api"
                ? startApiTurn({
                    cfg: turnBrain, text: said, files, source, conversationId: convId,
                    userMessageId: message.id,
                })
                : await ctx.startTurn({
                    text: said, files, source, conversationId: convId, userMessageId: message.id,
                });

            if (!started?.ok) {
                const failed = store.setMessageStatus(db, message.id, "failed") || message;
                broadcastStatus(failed, "failed");
                if (deviceId) {
                    store.audit(db, { deviceId, action: "send_message_failed", detail: `${convId} ${said.length}字 ${started?.reason || "busy"}` });
                }
                return {
                    ok: false, status: 409, error: "她还在回上一条", code: "busy",
                    accepted: false, message: failed, retry_after: 3, client_msg_id: clientMsgId,
                };
            }

            const accepted = store.setMessageStatus(db, message.id, "accepted") || message;
            broadcastStatus(accepted, "accepted");
            if (deviceId) store.audit(db, { deviceId, action: "send_message", detail: `${convId} ${said.length}字 files=${files.length}` });
            return { ok: true, message: accepted, task: started.task ?? null, client_msg_id: clientMsgId };
        } finally {
            starting = false;
        }
    }

    /* ───────────── Agent 主动消息 ───────────── */

    function agentPush({ text, conversationId = DEFAULT_CONVERSATION, messageType = "text",
        priority = "NORMAL", category = "agent_message", metadata = null } = {}) {
        const content = String(text || "").trim();
        if (!content) throw new Error("内容空");
        if (content.length > 8000) throw new Error("内容太长（上限 8000 字）");
        const convId = conversationId || DEFAULT_CONVERSATION;
        store.ensureConversation(db, { id: convId, agentId: AGENT_ID, title: convId === DEFAULT_CONVERSATION ? "阿尔茜娅" : "新会话" });
        const r = store.insertMessage(db, {
            conversationId: convId, agentId: AGENT_ID, sender: "agent", messageType,
            content, metadata: { ...(metadata || {}), source: "agent_push" },
        }, { notify: { priority, category } });
        broadcast({ type: "message", message: r.message });
        log(`[myclaw] 主动消息 ${r.message.id.slice(0, 8)} ${content.length} 字 priority=${priority}`);
        return r.message;
    }

    /** 投递箱：她只要往目录里写一个 json，手机就能收到，不依赖她会不会调 HTTP。 */
    function startPushWatcher() {
        const dir = ctx.pushDir;
        if (!dir) return () => {};
        const doneDir = path.join(dir, "done");
        try { fs.mkdirSync(doneDir, { recursive: true }); } catch { return () => {}; }
        const moveDone = (p, f, why) => {
            try { fs.renameSync(p, path.join(doneDir, `${Date.now()}-${why}-${f}`)); } catch { /* 挪不走就留着，下次再试 */ }
        };
        const timer = setInterval(() => {
            let files;
            try { files = fs.readdirSync(dir).filter((f) => f.endsWith(".json")); } catch { return; }
            for (const f of files) {
                const p = path.join(dir, f);
                let o;
                try { o = JSON.parse(fs.readFileSync(p, "utf-8")); } catch { moveDone(p, f, "badjson"); continue; }
                try {
                    agentPush({
                        text: o.text, conversationId: o.conversation_id, messageType: o.message_type,
                        priority: o.priority, category: o.category, metadata: o.metadata,
                    });
                    moveDone(p, f, "ok");
                } catch (err) {
                    log(`[myclaw] 投递箱失败 ${f}: ${err.message}`);
                    moveDone(p, f, "err");
                }
            }
        }, 2000);
        timer.unref?.();
        return () => clearInterval(timer);
    }

    return {
        db, auth, clients, broadcast, agentStatus, brain,
        hooks: { onTurnStart, onDelta, onThought, onTool, onCancel, onTurnEnd, onMedia },
        agentPush, startPushWatcher, sendUserMessage,
        get active() { return active; },
        store,
    };
}
