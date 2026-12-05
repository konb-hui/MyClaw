/**
 * MyClaw 认证：设备级 access / refresh 令牌。
 *
 * - 登录用「现有共享口令」换取设备凭证（口令本身不落库、不进 APK）。
 * - 库里只存 sha256(令牌)，泄露数据库也换不出可用凭证。
 * - access 短期（1 小时），refresh 30 天；设备被撤销后两者同时失效。
 */
import crypto from "node:crypto";
import * as store from "./store.mjs";

export const ACCESS_TTL_MS = 60 * 60 * 1000;
export const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const FAIL_WINDOW_MS = 10 * 60 * 1000;
const FAIL_MAX = 10;

const hashToken = (raw) => crypto.createHash("sha256").update(String(raw)).digest("hex");
const genToken = () => crypto.randomBytes(32).toString("base64url");

function safeEqual(a, b) {
    const ba = Buffer.from(String(a ?? ""), "utf8");
    const bb = Buffer.from(String(b ?? ""), "utf8");
    if (ba.length !== bb.length) return false;
    return crypto.timingSafeEqual(ba, bb);
}

export function createAuth(db, { sharedToken, log = () => {} }) {
    // 登录失败计数落库（login_attempts），进程重启后限流仍然有效；
    // IP 由调用方按「可信代理」规则解析后传入（见 http.mjs clientIp）。
    const bumpFail = (ip) => {
        store.recordLoginFailure(db, ip);
        return store.countLoginFailures(db, ip, Date.now() - FAIL_WINDOW_MS);
    };
    const tooManyFails = (ip) =>
        store.countLoginFailures(db, ip, Date.now() - FAIL_WINDOW_MS) >= FAIL_MAX;

    function issue(deviceId) {
        const access = genToken();
        const refresh = genToken();
        const at = Date.now();
        store.saveToken(db, { deviceId, kind: "access", tokenHash: hashToken(access), expiresAt: at + ACCESS_TTL_MS });
        store.saveToken(db, { deviceId, kind: "refresh", tokenHash: hashToken(refresh), expiresAt: at + REFRESH_TTL_MS });
        return { access, refresh };
    }

    function login({ passphrase, deviceName, deviceModel, platform = "android", pushProvider = null, pushToken = null, ip = "?" }) {
        if (!sharedToken) return { ok: false, status: 503, error: "服务端没配置口令" };
        if (tooManyFails(ip)) return { ok: false, status: 429, error: "登录失败太多，10 分钟后再试" };
        if (!safeEqual(passphrase, sharedToken)) {
            const n = bumpFail(ip);
            store.audit(db, { action: "login_failed", detail: `ip=${ip} 第${n}次` });
            return { ok: false, status: 401, error: "口令不对" };
        }
        const name = String(deviceName || "").trim().slice(0, 40) || "未命名设备";
        const device = store.createDevice(db, {
            deviceName: name,
            deviceModel: deviceModel ? String(deviceModel).slice(0, 60) : null,
            platform: String(platform || "android").slice(0, 20),
            pushProvider: pushProvider ? String(pushProvider).slice(0, 20) : null,
            pushToken: pushToken ? String(pushToken).slice(0, 512) : null,
        });
        const { access, refresh } = issue(device.id);
        store.audit(db, { deviceId: device.id, action: "login", detail: `${name} / ${device.platform}` });
        log(`[myclaw] 设备登录 ${device.id.slice(0, 8)} ${name}`);
        return {
            ok: true,
            device,
            token_type: "Bearer",
            access_token: access,
            refresh_token: refresh,
            expires_in: Math.round(ACCESS_TTL_MS / 1000),
        };
    }

    function refresh({ refreshToken }) {
        const row = store.findToken(db, hashToken(refreshToken));
        if (!row || row.kind !== "refresh" || row.revoked_at || row.device_revoked_at) {
            return { ok: false, status: 401, error: "refresh 令牌无效" };
        }
        if (row.expires_at <= Date.now()) return { ok: false, status: 401, error: "refresh 令牌过期，请重新登录" };
        // 换新的一对，旧的 refresh 立刻作废（单次使用）。
        // 撤销与签发在同一事务：任一步失败整体回滚，旧 refresh 还能重试。
        const access = genToken();
        const nextRefresh = genToken();
        const at = Date.now();
        store.rotateTokens(db, {
            revokeHash: row.token_hash,
            deviceId: row.device_id,
            access: { tokenHash: hashToken(access), expiresAt: at + ACCESS_TTL_MS },
            refresh: { tokenHash: hashToken(nextRefresh), expiresAt: at + REFRESH_TTL_MS },
        });
        store.touchDevice(db, row.device_id);
        return {
            ok: true,
            device: store.getDevice(db, row.device_id),
            token_type: "Bearer",
            access_token: access,
            refresh_token: nextRefresh,
            expires_in: Math.round(ACCESS_TTL_MS / 1000),
        };
    }

    /** 校验 access 令牌，返回设备或 null。 */
    function verifyAccess(raw) {
        if (!raw) return null;
        const row = store.findToken(db, hashToken(raw));
        if (!row || row.kind !== "access" || row.revoked_at || row.device_revoked_at) return null;
        if (row.expires_at <= Date.now()) return null;
        store.touchDevice(db, row.device_id);
        return store.getDevice(db, row.device_id);
    }

    function logout(raw) {
        if (!raw) return false;
        const h = hashToken(raw);
        const row = store.findToken(db, h);
        if (!row) return false;
        store.revokeToken(db, h);
        store.audit(db, { deviceId: row.device_id, action: "logout" });
        return true;
    }

    return { login, refresh, verifyAccess, logout };
}
