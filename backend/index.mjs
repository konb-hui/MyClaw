/**
 * MyClaw 装配：存储 + 认证 + REST + WS v2 + 回合钩子 + 主动消息投递箱。
 *
 * server.mjs 只需要：
 *   const myclaw = createMyClaw({ ...ctx });
 *   - HTTP：/api/* 交给 myclaw.handleHttp
 *   - WS  ：/ws/v2 交给 myclaw.handleUpgrade
 *   - 回合：startTurn / delta / tool / thought / cancel / finishTurn 里回调 myclaw.hooks.*
 */
import { createService } from "./service.mjs";
import { createHttpRoutes } from "./http.mjs";
import { createWs2 } from "./ws2.mjs";
import { createAgentApi } from "./agentapi.mjs";
import { readCliPresets } from "./presets.mjs";
import { createNovelService } from "./novel.mjs";

export function createMyClaw(ctx) {
    ctx.agentApi = ctx.agentApi || createAgentApi({ log: ctx.log });
    const svc = createService(ctx);
    // 小说工作室：复用 svc 的 db / brain / broadcast，不改宿主 ACP 回合。
    const novel = createNovelService(svc, {
        log: ctx.log,
        broadcast: (obj) => svc.broadcast(obj),
        novelAi: ctx.novelAi, // 宿主可注入 ACP 实现；缺省走 API 通道
    });
    // 把机器上已经装好的 CLI 补进大脑列表，手机上点一下就换，不用手填命令
    try {
        svc.brain.seedPresets(readCliPresets());
    } catch (e) {
        (ctx.log || (() => {}))(`[myclaw] CLI 预设读取失败：${e.message}`);
    }
    ctx.novel = novel;
    const http = createHttpRoutes(svc, ctx);
    const ws2 = createWs2(svc, ctx);
    const stopPush = svc.startPushWatcher();

    return {
        svc,
        novel,
        db: svc.db,
        auth: svc.auth,
        brain: svc.brain,
        hooks: svc.hooks,
        handleHttp: http,
        handleUpgrade(req, socket, head, url) {
            if (url.pathname !== "/ws/v2") return false;
            return ws2.handleUpgrade(req, socket, head, url);
        },
        verifyAccess: (raw) => svc.auth.verifyAccess(raw),
        close() {
            try { novel.closeMemory?.(); } catch { /* 已关 */ }
            stopPush();
            ws2.close();
            try { svc.db.close(); } catch { /* 已关 */ }
        },
    };
}
