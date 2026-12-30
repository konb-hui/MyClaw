/**
 * Novel Studio 长篇小说记忆系统（Phase 1）
 *
 * 设计约束：
 * - 独立于模型：数据全部落在本地 SQLite，换模型不影响已有记忆；
 * - 记忆保存与章节正文保存解耦：正文先落库，提取任务失败/重试都不影响正文；
 * - 每条正式记忆都能追溯到章节、版本与原文证据（evidence_text 必须能在正文中找到）；
 * - 风险分级：低风险自动接受、中风险暂存审核、高风险必须用户确认；
 * - AI 不能因新章节与旧设定不一致就自动判旧设定失效，只能生成冲突/提案等用户决定；
 * - 检索走结构化查询 + 实体关系 + FTS5，不把整本小说塞进上下文；预留统一检索接口给 Phase 2 的语义检索。
 */
import crypto from "node:crypto";
import * as ns from "./novel-store.mjs";
import { tx } from "./db.mjs";

const now = () => Date.now();
const newId = () => crypto.randomUUID();
const j = (v) => (v == null ? null : JSON.stringify(v));
const uj = (v, fallback = null) => {
    if (v == null || v === "") return fallback;
    try { return JSON.parse(v); } catch { return fallback; }
};
const sha1 = (s) => crypto.createHash("sha1").update(String(s)).digest("hex");

/** 完整快照周期：增量记录达到该数量才写一次完整快照；历史只保留最近 N 个完整快照。 */
export const SNAPSHOT_FULL_EVERY_DELTAS = 200;
export const SNAPSHOT_KEEP_FULL = 8;
export const EXTRACTION_CHUNK_MAX_CHARS = 24000;
export const EXTRACTION_CHUNK_OVERLAP = 800;

/** 当前正在记录的增量上下文（单线程同步调用，事务内直接随事务提交/回滚）。 */
let deltaCtx = null;
function withDeltaCtx(ctx, fn) {
    const prev = deltaCtx;
    deltaCtx = ctx;
    try { return fn(); } finally { deltaCtx = prev; }
}

export const MEMORY_TYPES = [
    "character", "character_state", "character_relationship", "event",
    "world_rule", "location", "item", "faction", "foreshadowing",
    "chapter_summary", "character_knowledge",
];

export const MEMORY_MAX_RETRIES = 2;
export const MEMORY_CONTEXT_DEFAULT_BUDGET = 4000;

/* ───────────── 通用工具 ───────────── */

/** 稳定序列化，保证同样内容得到同样 dedupe_key。 */
function stableStringify(v) {
    if (v == null || typeof v !== "object") return JSON.stringify(v);
    if (Array.isArray(v)) return `[${v.map(stableStringify).join(",")}]`;
    return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stableStringify(v[k])}`).join(",")}}`;
}

/** 把结构化 value 转成可读文本，用于检索、FTS 与 Prompt。 */
export function valueText(v) {
    if (v == null) return "";
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") return String(v);
    if (Array.isArray(v)) return v.map(valueText).filter(Boolean).join("；");
    if (typeof v === "object") {
        return Object.entries(v).map(([k, x]) => {
            const t = valueText(x);
            return t ? `${k}：${t}` : "";
        }).filter(Boolean).join("；");
    }
    return String(v);
}

export function dedupeKey(projectId, type, subject, predicate, value) {
    return sha1([projectId, type, subject || "", predicate || "", stableStringify(value || "")].join("|"));
}

function escapeRegExp(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** 把 CJK 单字拆开做 FTS 索引文本，这样 unicode61 分词器可以命中中文子串短语。 */
export function ftsIndexText(text) {
    return String(text || "")
        .replace(/[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/g, (c) => ` ${c} `)
        .replace(/\s+/g, " ")
        .trim()
        .toLowerCase();
}

/** 构造 FTS5 短语：中文按单字序列，英文/数字保持单词。 */
export function ftsPhrase(term) {
    const parts = [];
    let buf = "";
    for (const ch of String(term || "").trim()) {
        if (/[a-zA-Z0-9_]/.test(ch)) { buf += ch; continue; }
        if (buf) { parts.push(buf.toLowerCase()); buf = ""; }
        if (/\s/.test(ch)) continue;
        parts.push(ch);
    }
    if (buf) parts.push(buf.toLowerCase());
    if (!parts.length) return "";
    return `"${parts.join(" ").replace(/"/g, "")}"`;
}

function searchableText(item) {
    return `${item.subject_id || ""} ${item.predicate || ""} ${valueText(item.value)} ${item.evidence_text || ""}`;
}

/* ───────────── FTS ───────────── */

function ftsUpsert(db, item) {
    try {
        db.prepare("DELETE FROM novel_memory_fts WHERE memory_id = ?").run(item.id);
        db.prepare("INSERT INTO novel_memory_fts (memory_id, project_id, search_text) VALUES (?, ?, ?)")
            .run(item.id, item.project_id, ftsIndexText(searchableText(item)));
    } catch { /* FTS 不可用时不阻断主流程，检索会退回 LIKE */ }
}

function ftsRemove(db, memoryId) {
    try { db.prepare("DELETE FROM novel_memory_fts WHERE memory_id = ?").run(memoryId); } catch { /* ignore */ }
}

/** FTS 检索，返回 Map(memoryId -> rank 分，越高越相关)；不可用时返回空 Map。 */
function ftsSearch(db, projectId, terms) {
    const phrases = (terms || []).map(ftsPhrase).filter(Boolean);
    const out = new Map();
    if (!phrases.length) return out;
    const q = phrases.join(" OR ");
    try {
        const rows = db.prepare("SELECT memory_id, bm25(novel_memory_fts) AS rank FROM novel_memory_fts WHERE novel_memory_fts MATCH ? AND project_id = ? LIMIT 300")
            .all(q, projectId);
        for (const r of rows) out.set(r.memory_id, 1 / (1 + Math.abs(Number(r.rank) || 0)) + 1);
    } catch { /* 查询语法问题等，退化为 LIKE */ }
    return out;
}

/* ───────────── 行映射 ───────────── */

function rowToItem(r) {
    return {
        id: r.id, project_id: r.project_id, type: r.type, subject_id: r.subject_id, predicate: r.predicate,
        value: uj(r.value_json, r.value_json), value_json: r.value_json,
        status: r.status, confidence: r.confidence, importance: r.importance,
        source_chapter_id: r.source_chapter_id, source_version: r.source_version, source_chapter_no: r.source_chapter_no,
        evidence_text: r.evidence_text, story_time_start: r.story_time_start, story_time_end: r.story_time_end,
        dedupe_key: r.dedupe_key, pre_stale_status: r.pre_stale_status || null, created_at: r.created_at, updated_at: r.updated_at,
    };
}

function rowToSource(r) {
    return {
        id: r.id, memory_id: r.memory_id, project_id: r.project_id, chapter_id: r.chapter_id,
        chapter_version: r.chapter_version, evidence_text: r.evidence_text,
        evidence_start: r.evidence_start, evidence_end: r.evidence_end, created_at: r.created_at,
    };
}

function rowToProposal(r) {
    return {
        id: r.id, project_id: r.project_id, operation: r.operation, target_memory_id: r.target_memory_id,
        proposed_data: uj(r.proposed_data_json, {}), proposed_data_json: r.proposed_data_json,
        source_chapter_id: r.source_chapter_id, source_version: r.source_version,
        risk_level: r.risk_level, review_status: r.review_status, conflict_reason: r.conflict_reason,
        created_at: r.created_at, reviewed_at: r.reviewed_at,
    };
}

function rowToConflict(r) {
    return {
        id: r.id, project_id: r.project_id, memory_id: r.memory_id, conflicting_memory_id: r.conflicting_memory_id,
        source_chapter_id: r.source_chapter_id, source_version: r.source_version,
        description: r.description, severity: r.severity, status: r.status,
        created_at: r.created_at, resolved_at: r.resolved_at,
    };
}

function rowToJob(r) {
    return {
        id: r.id, project_id: r.project_id, chapter_id: r.chapter_id, chapter_version: r.chapter_version,
        job_type: r.job_type, status: r.status, retry_count: r.retry_count, error_message: r.error_message,
        result: uj(r.result_json, null), created_at: r.created_at, updated_at: r.updated_at, completed_at: r.completed_at,
    };
}

/* ───────────── 数据访问 ───────────── */

export function getMemoryItem(db, projectId, id) {
    const r = db.prepare("SELECT * FROM novel_memory_items WHERE id = ? AND project_id = ?").get(id, projectId);
    return r ? rowToItem(r) : null;
}

function getItemByDedupe(db, projectId, key) {
    const r = db.prepare("SELECT * FROM novel_memory_items WHERE project_id = ? AND dedupe_key = ?").get(projectId, key);
    return r ? rowToItem(r) : null;
}

export function listSourcesForMemory(db, memoryId) {
    return db.prepare("SELECT * FROM novel_memory_sources WHERE memory_id = ? ORDER BY created_at").all(memoryId).map(rowToSource);
}

function attachSources(db, items) {
    if (!items.length) return items;
    const stmt = db.prepare("SELECT * FROM novel_memory_sources WHERE memory_id = ? ORDER BY created_at");
    return items.map((it) => ({ ...it, sources: stmt.all(it.id).map(rowToSource) }));
}

export function listMemoryItems(db, projectId, { type = null, subject = null, status = null, limit = 300 } = {}) {
    const where = ["project_id = ?"];
    const args = [projectId];
    if (type) { where.push("type = ?"); args.push(type); }
    if (subject) { where.push("subject_id = ?"); args.push(subject); }
    if (status) { where.push("status = ?"); args.push(status); }
    else where.push("status != 'rejected'");
    const rows = db.prepare(`SELECT * FROM novel_memory_items WHERE ${where.join(" AND ")} ORDER BY updated_at DESC, source_chapter_no DESC LIMIT ?`)
        .all(...args, Math.min(1000, Math.max(1, Number(limit) || 300)));
    return attachSources(db, rows.map(rowToItem));
}

function serializeItemForDelta(item) {
    return {
        id: item.id, type: item.type, subject_id: item.subject_id, predicate: item.predicate, value: item.value,
        status: item.status, confidence: item.confidence, importance: item.importance,
        source_chapter_id: item.source_chapter_id, source_version: item.source_version, source_chapter_no: item.source_chapter_no,
        evidence_text: item.evidence_text, story_time_start: item.story_time_start, story_time_end: item.story_time_end,
        dedupe_key: item.dedupe_key,
    };
}

/** 记录一条增量变更（记忆条目或关系）。失败不阻断主流程。 */
function recordDelta(db, projectId, kind, op, memoryId, data) {
    const pid = deltaCtx?.projectId || projectId;
    if (!pid) return;
    try {
        // 序号必须单调递增：增量被保留策略清理后，要从完整快照的 last_seq 接着往下编，不能从 0 重来
        const row = db.prepare("SELECT COALESCE(MAX(seq), 0) AS m FROM novel_memory_snapshot_deltas WHERE project_id = ?").get(pid);
        const snapRow = db.prepare("SELECT COALESCE(MAX(last_seq), 0) AS m FROM novel_memory_snapshots WHERE project_id = ?").get(pid);
        const seq = Math.max(Number(row?.m || 0), Number(snapRow?.m || 0)) + 1;
        db.prepare(`INSERT INTO novel_memory_snapshot_deltas
            (id, project_id, seq, chapter_id, chapter_version, kind, op, memory_id, data_json, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(newId(), pid, seq, deltaCtx?.chapterId || null, deltaCtx?.versionId || null, kind, op || "upsert",
                memoryId || null, j(data), now());
    } catch { /* 增量记录失败不影响主流程 */ }
}

function serializeRelationForDelta(r) {
    return {
        id: r.id, source_entity_id: r.source_entity_id, relation_type: r.relation_type,
        target_entity_id: r.target_entity_id, source_memory_id: r.source_memory_id, status: r.status,
    };
}

function setRelationsStatus(db, projectId, memoryIds, status) {
    const ids = (memoryIds || []).filter(Boolean);
    if (!ids.length) return;
    const ph = ids.map(() => "?").join(",");
    const rows = db.prepare(`SELECT * FROM novel_memory_relations WHERE project_id = ? AND source_memory_id IN (${ph})`).all(projectId, ...ids);
    db.prepare(`UPDATE novel_memory_relations SET status = ? WHERE project_id = ? AND source_memory_id IN (${ph})`).run(status, projectId, ...ids);
    for (const r of rows) recordDelta(db, projectId, "relation", "upsert", r.id, { ...serializeRelationForDelta(r), status });
}

function insertItem(db, input) {
    const id = input.id || newId();
    const at = now();
    const value = input.value;
    db.prepare(`INSERT INTO novel_memory_items
        (id, project_id, type, subject_id, predicate, value_json, status, confidence, importance,
         source_chapter_id, source_version, source_chapter_no, evidence_text, story_time_start, story_time_end, dedupe_key, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, input.project_id, input.type, input.subject_id || null, input.predicate || null, j(value),
            input.status || "pending", Number.isFinite(input.confidence) ? input.confidence : 0.5,
            input.importance ?? 3, input.source_chapter_id || null, input.source_version || null,
            input.source_chapter_no ?? null, input.evidence_text || null, input.story_time_start || null,
            input.story_time_end || null, input.dedupe_key || null, at, at);
    const item = getMemoryItem(db, input.project_id, id);
    if (item) {
        ftsUpsert(db, item);
        recordDelta(db, input.project_id, "item", "upsert", id, serializeItemForDelta(item));
    }
    return item;
}

function updateItemRow(db, projectId, id, patch) {
    const cur = getMemoryItem(db, projectId, id);
    if (!cur) return null;
    const fields = [], args = [];
    for (const k of ["type", "subject_id", "predicate", "status", "confidence", "importance",
        "source_chapter_id", "source_version", "source_chapter_no", "evidence_text",
        "story_time_start", "story_time_end", "dedupe_key", "pre_stale_status"]) {
        if (patch[k] !== undefined) { fields.push(`${k} = ?`); args.push(patch[k]); }
    }
    if (patch.value !== undefined) { fields.push("value_json = ?"); args.push(j(patch.value)); }
    fields.push("updated_at = ?"); args.push(now(), id, projectId);
    db.prepare(`UPDATE novel_memory_items SET ${fields.join(", ")} WHERE id = ? AND project_id = ?`).run(...args);
    const next = getMemoryItem(db, projectId, id);
    if (next) {
        ftsUpsert(db, next);
        recordDelta(db, projectId, "item", "upsert", id, serializeItemForDelta(next));
    }
    return next;
}

function attachSource(db, memoryId, projectId, { chapterId, versionId, evidenceText, start, end }) {
    const existing = db.prepare("SELECT * FROM novel_memory_sources WHERE memory_id = ? AND chapter_id = ? AND chapter_version = ?")
        .get(memoryId, chapterId || null, versionId || null);
    if (existing) return rowToSource(existing);
    const id = newId();
    db.prepare(`INSERT INTO novel_memory_sources (id, memory_id, project_id, chapter_id, chapter_version, evidence_text, evidence_start, evidence_end, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, memoryId, projectId, chapterId || null, versionId || null, evidenceText || null,
            Number.isInteger(start) ? start : null, Number.isInteger(end) ? end : null, now());
    return rowToSource(db.prepare("SELECT * FROM novel_memory_sources WHERE id = ?").get(id));
}

function addRelation(db, projectId, { source, relationType, target, memoryId }) {
    if (!source || !target) return null;
    const exists = db.prepare("SELECT * FROM novel_memory_relations WHERE project_id = ? AND source_entity_id = ? AND relation_type = ? AND target_entity_id = ? AND status = 'active'")
        .get(projectId, source, relationType || "关联", target);
    if (exists) return exists;
    const id = newId();
    db.prepare(`INSERT INTO novel_memory_relations (id, project_id, source_entity_id, relation_type, target_entity_id, source_memory_id, status, created_at)
                VALUES (?, ?, ?, ?, ?, ?, 'active', ?)`)
        .run(id, projectId, source, relationType || "关联", target, memoryId || null, now());
    const row = db.prepare("SELECT * FROM novel_memory_relations WHERE id = ?").get(id);
    recordDelta(db, projectId, "relation", "upsert", id, serializeRelationForDelta(row));
    return row;
}

export function listMemoryRelations(db, projectId, { status = "active", entity = null } = {}) {
    const where = ["project_id = ?"];
    const args = [projectId];
    if (status) { where.push("status = ?"); args.push(status); }
    let rows = db.prepare(`SELECT * FROM novel_memory_relations WHERE ${where.join(" AND ")} ORDER BY created_at`).all(...args);
    if (entity) rows = rows.filter((r) => r.source_entity_id === entity || r.target_entity_id === entity);
    return rows.map((r) => ({
        id: r.id, project_id: r.project_id, source_entity_id: r.source_entity_id, relation_type: r.relation_type,
        target_entity_id: r.target_entity_id, source_memory_id: r.source_memory_id, status: r.status, created_at: r.created_at,
    }));
}

function maxDeltaSeq(db, projectId) {
    const row = db.prepare("SELECT COALESCE(MAX(seq), 0) AS m FROM novel_memory_snapshot_deltas WHERE project_id = ?").get(projectId);
    return Number(row?.m || 0);
}

function createFullSnapshot(db, projectId, chapterId, versionId) {
    const items = db.prepare("SELECT * FROM novel_memory_items WHERE project_id = ? AND status IN ('active','pending','uncertain') ORDER BY created_at")
        .all(projectId).map(rowToItem);
    const relations = listMemoryRelations(db, projectId);
    const counts = {};
    for (const it of items) counts[it.type] = (counts[it.type] || 0) + 1;
    const id = newId();
    const seq = maxDeltaSeq(db, projectId);
    const snap = {
        counts, items: items.map((it) => ({
            id: it.id, type: it.type, subject_id: it.subject_id, predicate: it.predicate, value: it.value,
            status: it.status, confidence: it.confidence, source_chapter_no: it.source_chapter_no,
            source_chapter_id: it.source_chapter_id, source_version: it.source_version, evidence_text: it.evidence_text,
            story_time_start: it.story_time_start,
        })),
        relations: relations.map((r) => ({ source: r.source_entity_id, relation: r.relation_type, target: r.target_entity_id })),
    };
    db.prepare("INSERT INTO novel_memory_snapshots (id, project_id, chapter_id, chapter_version, snapshot_json, last_seq, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(id, projectId, chapterId || null, versionId || null, j(snap), seq, now());
    return id;
}

/** 测试/运维入口：手动执行一次快照保留清理。 */
export function pruneMemorySnapshots(db, projectId) {
    pruneSnapshots(db, projectId);
}

/** 保留最近 N 个完整快照，清理已被最老保留快照覆盖的增量记录（不动记忆与来源）。 */
function pruneSnapshots(db, projectId) {
    const rows = db.prepare("SELECT id, last_seq FROM novel_memory_snapshots WHERE project_id = ? ORDER BY rowid DESC").all(projectId);
    if (rows.length > SNAPSHOT_KEEP_FULL) {
        for (const r of rows.slice(SNAPSHOT_KEEP_FULL)) {
            db.prepare("DELETE FROM novel_memory_snapshots WHERE id = ? AND project_id = ?").run(r.id, projectId);
        }
    }
    const kept = rows.slice(0, SNAPSHOT_KEEP_FULL);
    if (kept.length) {
        const oldest = kept[kept.length - 1];
        db.prepare("DELETE FROM novel_memory_snapshot_deltas WHERE project_id = ? AND seq <= ?").run(projectId, Number(oldest.last_seq || 0));
    }
}

/**
 * 快照维护：不再每次全量写快照。
 * - 每次变更已由 insertItem/updateItemRow/addRelation 记入增量表；
 * - 只有在还没有任何完整快照、或距上次完整快照的增量数达到 SNAPSHOT_FULL_EVERY_DELTAS 时才写完整快照；
 * - 写完整快照后清理旧的完整快照与已覆盖增量，避免无限增长。
 */
function maintainSnapshots(db, projectId, chapterId, versionId) {
    try {
        const seq = maxDeltaSeq(db, projectId);
        const last = db.prepare("SELECT id, last_seq FROM novel_memory_snapshots WHERE project_id = ? ORDER BY rowid DESC LIMIT 1").get(projectId);
        if (!last || seq - Number(last.last_seq || 0) >= SNAPSHOT_FULL_EVERY_DELTAS) {
            createFullSnapshot(db, projectId, chapterId, versionId);
            pruneSnapshots(db, projectId);
        }
    } catch { /* 快照失败不阻断主流程 */ }
}

/**
 * 用「最近的完整快照 + 之后的增量记录」恢复某个时间点/序号/快照的记忆状态。
 * 返回重建出的条目与关系统计；不修改数据库。
 */
export function reconstructMemoryState(db, projectId, { snapshotId = null, atTime = null, upToSeq = null } = {}) {
    let seqLimit = upToSeq;
    if (seqLimit == null && atTime != null) {
        const row = db.prepare("SELECT COALESCE(MAX(seq), 0) AS m FROM novel_memory_snapshot_deltas WHERE project_id = ? AND created_at <= ?").get(projectId, atTime);
        seqLimit = Number(row?.m || 0);
    }
    let snap = null;
    if (snapshotId) {
        snap = db.prepare("SELECT * FROM novel_memory_snapshots WHERE id = ? AND project_id = ?").get(snapshotId, projectId);
    } else if (seqLimit != null) {
        // 取不晚于目标序号的最近完整快照，避免用到「未来」的快照
        snap = db.prepare("SELECT * FROM novel_memory_snapshots WHERE project_id = ? AND last_seq <= ? ORDER BY rowid DESC LIMIT 1").get(projectId, seqLimit);
    } else {
        snap = db.prepare("SELECT * FROM novel_memory_snapshots WHERE project_id = ? ORDER BY rowid DESC LIMIT 1").get(projectId);
    }
    const base = snap ? uj(snap.snapshot_json, {}) : {};
    const itemMap = new Map();
    for (const it of base.items || []) itemMap.set(it.id, { ...it });
    const relKey = (r) => `${r.source}|${r.relation}|${r.target}`;
    const relMap = new Map();
    for (const r of base.relations || []) relMap.set(relKey(r), r);

    const afterSeq = snap ? Number(snap.last_seq || 0) : 0;
    let deltas = db.prepare("SELECT * FROM novel_memory_snapshot_deltas WHERE project_id = ? AND seq > ? ORDER BY seq ASC").all(projectId, afterSeq);
    if (seqLimit != null) deltas = deltas.filter((d) => d.seq <= seqLimit);
    for (const d of deltas) {
        const data = uj(d.data_json, null);
        if (!data) continue;
        if (d.kind === "item") {
            if (d.op === "delete") itemMap.delete(d.memory_id || data.id);
            else if (data.id) itemMap.set(data.id, data);
        } else if (d.kind === "relation") {
            const k = relKey({ source: data.source_entity_id, relation: data.relation_type, target: data.target_entity_id });
            if (d.op === "delete") relMap.delete(k);
            else relMap.set(k, { source: data.source_entity_id, relation: data.relation_type, target: data.target_entity_id, status: data.status });
        }
    }
    const items = [...itemMap.values()].filter((it) => ["active", "pending", "uncertain"].includes(it.status));
    const counts = {};
    for (const it of items) counts[it.type] = (counts[it.type] || 0) + 1;
    const relations = [...relMap.values()].filter((r) => r.status === undefined || r.status === "active")
        .map((r) => ({ source: r.source, relation: r.relation, target: r.target }));
    return {
        snapshot_id: snap?.id || null,
        snapshot_created_at: snap?.created_at || null,
        applied_deltas: deltas.length,
        seq: seqLimit != null ? seqLimit : maxDeltaSeq(db, projectId),
        counts,
        items,
        relations,
    };
}

/* ───────────── 提取：模型 Prompt 与输出校验 ───────────── */

export function buildExtractionPrompt(chapter, content, { chunk = null } = {}) {
    const body = String(content || "").slice(0, EXTRACTION_CHUNK_MAX_CHARS);
    const chunkNote = chunk && chunk.total > 1
        ? `\n（本章正文共 ${chunk.total} 段，当前为第 ${chunk.index + 1} 段；只提取本段正文中出现的记忆，evidence_text 仍从本段正文逐字复制）`
        : "";
    return `你是小说记忆提取员。请从下面这一章正文中提取结构化记忆候选，只输出一个 JSON 对象，不要解释、不要 Markdown、不要输出正文。
要求：所有字段齐全；evidence_text 必须是从正文逐字复制的连续片段，不能改写、不能概括、不能编造。

输出格式：
{
  "chapter_summary": {
    "one_line": "一句话摘要",
    "detail": "详细剧情摘要（250字以内）",
    "key_characters": ["关键人物"],
    "key_events": ["关键事件"],
    "locations": ["重要地点"],
    "new_items": ["新出现的物品或设定"]
  },
  "memories": [
    {
      "type": "character | character_state | character_relationship | event | world_rule | location | item | faction | foreshadowing | character_knowledge",
      "subject": "主体名（人物/地点/物品/组织/伏笔名/事件名）",
      "predicate": "属性、关系、状态或规则名，如 身份 / 身体状态 / 目标 / 师徒 / 规则 / 发生 / 状态",
      "value": "结构化内容（字符串或对象）",
      "evidence_text": "从正文逐字复制的原文证据（20~150字）",
      "confidence": 0.0,
      "story_time": "故事内时间（如 Day 2 02:17）；判断不出填 null，不要用章节号代替",
      "operation": "create | update | supersede | invalidate",
      "related_entities": ["相关人物、地点、物品或关系目标"],
      "importance": 3
    }
  ]
}

提取口径：
- 人物固定资料（身份、外貌、背景）用 character；人物动态状态（受伤、康复、死亡、复活、获得能力、位置、目标、心理变化）用 character_state，predicate 写具体状态名，动态状态会保留历史，不覆盖旧记录。
- 人物关系用 character_relationship，related_entities 第一个写关系对象。
- 事件用 event：subject 写事件名，predicate 写「发生」，value 写参与人物、地点、经过、结果、故事时间。
- 世界设定新规则/补充用 world_rule；地点 location；重要物品 item；组织 faction。
- 伏笔用 foreshadowing：subject 写伏笔名称，predicate 写「状态」，value 包含 {"status":"planted|progressed|resolved|abandoned","note":"说明"}。
- 人物认知限制用 character_knowledge：subject 写知情人物，value 写 {"secret":"秘密","knower":"谁知道"}。
- 找不到原文证据的内容不要写成确定事实；没有可提取的内容时 memories 返回 []。

【第${chapter.chapter_no}章 ${chapter.title || ""}】${chunkNote}
${body}`;
}

/**
 * 长章节分块：超过 maxChars 时优先在段落/句子边界切分，相邻块保留 overlap 字符重叠，
 * 避免跨段事件被拆断。返回的每块带 index/total/start/end（相对完整正文）。
 */
export function splitExtractionChunks(content, { maxChars = EXTRACTION_CHUNK_MAX_CHARS, overlap = EXTRACTION_CHUNK_OVERLAP } = {}) {
    const text = String(content || "");
    if (text.length <= maxChars) return [{ index: 0, total: 1, start: 0, end: text.length, text }];
    const raw = [];
    let pos = 0;
    while (pos < text.length) {
        let end = Math.min(text.length, pos + maxChars);
        if (end < text.length) {
            const minEnd = pos + Math.floor(maxChars * 0.6);
            const seg = text.slice(pos, end);
            const nl = seg.lastIndexOf("\n");
            if (nl >= 0 && pos + nl >= minEnd) end = pos + nl + 1;
            else {
                const p = Math.max(seg.lastIndexOf("。"), seg.lastIndexOf("！"), seg.lastIndexOf("？"), seg.lastIndexOf(". "));
                if (p >= 0 && pos + p >= minEnd) end = pos + p + 1;
            }
        }
        raw.push({ start: pos, end, text: text.slice(pos, end) });
        if (end >= text.length) break;
        const next = end - overlap;
        pos = next > pos ? next : end;
    }
    return raw.map((c, i) => ({ ...c, index: i, total: raw.length }));
}

/** 合并多个分块的提取结果：摘要合并去重，记忆列表拼接（相同内容只留一条），统一交给 applyExtraction 做证据校验与冲突检测。 */
export function mergeExtractions(results) {
    const list = (results || []).filter(Boolean);
    let summary = null;
    const memories = [];
    const seen = new Set();
    for (const r of list) {
        const cs = r.chapter_summary;
        if (cs && typeof cs === "object") {
            if (!summary) {
                summary = {
                    one_line: cs.one_line || "", detail: cs.detail || "",
                    key_characters: Array.isArray(cs.key_characters) ? [...cs.key_characters] : [],
                    key_events: Array.isArray(cs.key_events) ? [...cs.key_events] : [],
                    locations: Array.isArray(cs.locations) ? [...cs.locations] : [],
                    new_items: Array.isArray(cs.new_items) ? [...cs.new_items] : [],
                };
            } else {
                if (!summary.one_line && cs.one_line) summary.one_line = cs.one_line;
                const d = String(cs.detail || "").trim();
                if (d && !String(summary.detail || "").includes(d)) {
                    summary.detail = [summary.detail, d].filter(Boolean).join(" ").slice(0, 1200);
                }
                for (const k of ["key_characters", "key_events", "locations", "new_items"]) {
                    const src = Array.isArray(cs[k]) ? cs[k] : [];
                    summary[k] = [...new Set([...(summary[k] || []), ...src])].slice(0, 20);
                }
            }
        }
        for (const m of r.memories || []) {
            const key = `${m?.type}|${m?.subject}|${m?.predicate}|${JSON.stringify(m?.value)}|${m?.evidence_text || m?.evidence || ""}`;
            if (seen.has(key)) continue;
            seen.add(key);
            memories.push(m);
        }
    }
    return { chapter_summary: summary, memories };
}

/** 解析并校验模型返回的 JSON；不合法直接抛错，交给任务层安全失败与重试。 */
export function parseExtraction(raw) {
    let s = String(raw || "").trim();
    s = s.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "").trim();
    if (!s.startsWith("{")) {
        const a = s.indexOf("{"), b = s.lastIndexOf("}");
        if (a >= 0 && b > a) s = s.slice(a, b + 1);
    }
    let obj;
    try { obj = JSON.parse(s); } catch (e) { throw new Error("记忆提取返回的不是合法 JSON"); }
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) throw new Error("记忆提取结果不是 JSON 对象");
    if (!obj.chapter_summary && !Array.isArray(obj.memories)) throw new Error("记忆提取结果缺少 chapter_summary/memories");
    if (obj.memories !== undefined && !Array.isArray(obj.memories)) throw new Error("记忆提取结果 memories 必须是数组");
    return { chapter_summary: obj.chapter_summary || null, memories: obj.memories || [] };
}

/** 在正文中查找原文证据（先精确匹配，再容忍空白差异）。找不到返回 null。 */
export function locateEvidence(content, evidence) {
    const text = String(content || "");
    const raw = String(evidence || "").trim();
    if (!raw) return null;
    const cand = raw.length > 400 ? raw.slice(0, 400) : raw;
    let idx = text.indexOf(cand);
    if (idx >= 0) return { start: idx, end: idx + cand.length, text: cand, exact: true };
    const parts = cand.split(/\s+/).filter(Boolean).map(escapeRegExp);
    if (parts.length > 1) {
        const m = new RegExp(parts.join("\\s+")).exec(text);
        if (m) return { start: m.index, end: m.index + m[0].length, text: m[0], exact: false };
    }
    return null;
}

/* ───────────── 风险分级与冲突检测 ───────────── */

const HIGH_PAT = /死亡|死去|复活|死而复生|身份|真实身份|真身|核心规则|世界真相|推翻|灭世|背叛/;
const GOAL_PAT = /目标|心理|立场|动机|态度|信念|归属/;

function assessRisk(candidate, existingList) {
    const { type, predicate } = candidate;
    const text = `${predicate || ""} ${valueText(candidate.value)}`;
    const hasConflict = existingList.length > 0;
    if (type === "chapter_summary") return hasConflict ? "high" : "low";
    if (type === "event" || type === "location" || type === "faction") return hasConflict ? "high" : "low";
    if (type === "character") {
        // 新人物首次出现属于低风险；已有固定资料被改写（如身份变化）才需审核
        if (!hasConflict) return "low";
        return HIGH_PAT.test(text) ? "high" : "medium";
    }
    if (type === "character_state") {
        if (HIGH_PAT.test(text)) return "high";
        if (GOAL_PAT.test(text)) return "medium";
        return "low"; // 普通身体/位置/能力变化，自动接受但保留旧记录为 superseded
    }
    if (type === "character_relationship") return hasConflict ? "medium" : "low";
    if (type === "world_rule") return hasConflict ? "high" : "medium";
    if (type === "item") return hasConflict ? "medium" : "low";
    if (type === "foreshadowing") {
        const st = candidate.value && typeof candidate.value === "object" ? String(candidate.value.status || "") : "";
        if (["resolved", "abandoned"].includes(st)) return "medium";
        return hasConflict ? "medium" : "low";
    }
    if (type === "character_knowledge") return hasConflict ? "medium" : "low";
    return hasConflict ? "medium" : "low";
}

function conflictExempt(type) {
    return type === "foreshadowing" || type === "character_knowledge";
}

/** 找出与候选记忆同主体同谓词、但内容不同的正式记忆（含 active / pending / uncertain，不含过期状态）。 */
function findConflictingItems(db, projectId, candidate, key) {
    const rows = db.prepare(`SELECT * FROM novel_memory_items
        WHERE project_id = ? AND type = ? AND subject_id = ? AND predicate = ? AND dedupe_key != ?
          AND status IN ('active','uncertain') ORDER BY created_at`)
        .all(projectId, candidate.type, candidate.subject, candidate.predicate || "", key || "");
    return rows.map(rowToItem);
}

/* ───────────── 应用提取结果 ───────────── */

function normalizeCandidate(raw, chapter, versionId, projectId) {
    const type = MEMORY_TYPES.includes(raw?.type) ? raw.type : null;
    const subject = String(raw?.subject || "").trim().slice(0, 160);
    if (!type || !subject) return null;
    if (raw?.value === undefined || raw?.value === null) return null;
    const predicate = String(raw?.predicate || "属性").trim().slice(0, 120);
    const value = raw.value;
    const evidenceRaw = String(raw?.evidence_text || raw?.evidence || "").trim().slice(0, 1000);
    const confRaw = Number(raw?.confidence);
    const baseConfidence = Number.isFinite(confRaw) ? Math.max(0, Math.min(1, confRaw)) : 0.6;
    const impRaw = Number(raw?.importance);
    const importance = Number.isFinite(impRaw) ? Math.max(1, Math.min(5, Math.round(impRaw))) : 3;
    const operation = ["create", "update", "supersede", "invalidate"].includes(raw?.operation) ? raw.operation : "create";
    const related = Array.isArray(raw?.related_entities) ? raw.related_entities.map((x) => String(x).trim()).filter(Boolean).slice(0, 12) : [];
    const storyTime = raw?.story_time ? String(raw.story_time).trim().slice(0, 120) : null;
    const key = dedupeKey(projectId, type, subject, predicate, value);
    return {
        type, subject, predicate, value, evidenceRaw, baseConfidence, importance, operation, related, storyTime, key,
    };
}

/** 把一个候选记忆正式落库（新建条目 + 来源 + 关系 + FTS）。 */
function materializeNewItem(db, projectId, candidate, chapter, versionId, { status, evidence, dedupeKeyValue }) {
    const item = insertItem(db, {
        project_id: projectId, type: candidate.type, subject_id: candidate.subject, predicate: candidate.predicate,
        value: candidate.value, status, confidence: candidate.baseConfidence, importance: candidate.importance,
        source_chapter_id: chapter.id, source_version: versionId, source_chapter_no: chapter.chapter_no,
        evidence_text: evidence ? (candidate.evidenceRaw || evidence.text) : (candidate.evidenceRaw || null),
        story_time_start: candidate.storyTime, dedupe_key: dedupeKeyValue || candidate.key,
    });
    attachSource(db, item.id, projectId, {
        chapterId: chapter.id, versionId,
        evidenceText: evidence ? evidence.text : candidate.evidenceRaw,
        start: evidence?.start ?? null, end: evidence?.end ?? null,
    });
    createRelationsFor(db, projectId, item, candidate);
    return item;
}

function createRelationsFor(db, projectId, item, candidate) {
    if (candidate.type === "character_relationship" || candidate.type === "character") {
        const target = candidate.related?.[0]
            || (candidate.value && typeof candidate.value === "object" ? (candidate.value.target || candidate.value.对象 || candidate.value.关系对象) : null);
        if (target) addRelation(db, projectId, {
            source: candidate.subject, relationType: candidate.predicate || "关联", target: String(target), memoryId: item.id,
        });
    }
}

/**
 * 把提取结果写入数据库（调用方负责事务与事务前的版本校验）。
 * 返回统计信息；同一章节同一版本重复执行不会产生重复记忆。
 */
export function applyExtraction(db, projectId, chapter, versionId, content, parsed, { jobType = "extract" } = {}) {
    return withDeltaCtx({ projectId, chapterId: chapter.id, versionId }, () =>
        applyExtractionInner(db, projectId, chapter, versionId, content, parsed, { jobType }));
}

/** 旧章节重建时恢复一条 stale 记忆：仅当证据在新版本正文中重新定位成功时调用。保留旧来源（sources 表只增不删）。 */
function restoreStaleMemory(db, projectId, item, chapter, versionId, evidence) {
    const prevStatus = ["active", "pending", "uncertain"].includes(item.pre_stale_status) ? item.pre_stale_status : "active";
    const next = updateItemRow(db, projectId, item.id, {
        status: prevStatus,
        pre_stale_status: null,
        source_version: versionId,
        source_chapter_id: chapter.id,
        source_chapter_no: chapter.chapter_no,
        evidence_text: evidence.text,
    });
    attachSource(db, item.id, projectId, {
        chapterId: chapter.id, versionId, evidenceText: evidence.text,
        start: evidence.start, end: evidence.end,
    });
    // 只恢复因本轮 stale 而挂起的关系
    const staleRels = db.prepare("SELECT * FROM novel_memory_relations WHERE project_id = ? AND source_memory_id = ? AND status = 'stale'").all(projectId, item.id);
    if (staleRels.length) {
        db.prepare("UPDATE novel_memory_relations SET status = 'active' WHERE project_id = ? AND source_memory_id = ? AND status = 'stale'").run(projectId, item.id);
        for (const r of staleRels) recordDelta(db, projectId, "relation", "upsert", r.id, { ...serializeRelationForDelta(r), status: "active" });
    }
    try {
        const pid = newId();
        const at = now();
        db.prepare(`INSERT INTO novel_memory_proposals
            (id, project_id, operation, target_memory_id, proposed_data_json, source_chapter_id, source_version, risk_level, review_status, conflict_reason, created_at, reviewed_at)
            VALUES (?, ?, 'update', ?, ?, ?, ?, 'low', 'auto_accepted', ?, ?, ?)`)
            .run(pid, projectId, item.id,
                j({ restored_from_stale: true, memory_id: item.id, chapter_id: chapter.id, version_id: versionId, status: prevStatus }),
                chapter.id, versionId,
                "章节重建：同内容旧记忆在新版本正文中证据有效，已恢复有效状态并绑定新版本来源", at, at);
    } catch { /* 提案留痕失败不影响恢复 */ }
    return next;
}

function applyExtractionInner(db, projectId, chapter, versionId, content, parsed, { jobType = "extract" } = {}) {
    const stats = {
        summary: null, created: 0, supplemented: 0, restored: 0, auto_accepted: 0, pending: 0,
        conflicts: 0, evidence_missing: 0, skipped: 0, affected: 0, proposals: [],
    };
    const at = now();

    /* 1) 章节摘要：低风险自动接受，来源绑定当前章节版本 */
    const cs = parsed.chapter_summary;
    if (cs && typeof cs === "object") {
        const oneLine = String(cs.one_line || cs["一句话摘要"] || "").trim().slice(0, 200);
        const detail = String(cs.detail || cs["详细剧情摘要"] || "").trim().slice(0, 1200);
        const summaryValue = {
            one_line: oneLine, detail,
            key_characters: Array.isArray(cs.key_characters) ? cs.key_characters.slice(0, 20) : [],
            key_events: Array.isArray(cs.key_events) ? cs.key_events.slice(0, 20) : [],
            locations: Array.isArray(cs.locations) ? cs.locations.slice(0, 20) : [],
            new_items: Array.isArray(cs.new_items) ? cs.new_items.slice(0, 20) : [],
        };
        stats.summary = oneLine || detail || null;
        const subject = `第${chapter.chapter_no}章`;
        const key = dedupeKey(projectId, "chapter_summary", subject, "摘要", summaryValue);
        const exists = getItemByDedupe(db, projectId, key);
        if (!exists) {
            const snippet = String(content || "").slice(0, 120);
            const ev = locateEvidence(content, snippet) || { start: 0, end: snippet.length, text: snippet };
            const cand = {
                type: "chapter_summary", subject, predicate: "摘要", value: summaryValue,
                evidenceRaw: snippet, baseConfidence: 0.9, importance: 3, operation: "create", related: [],
                storyTime: null, key,
            };
            const item = materializeNewItem(db, projectId, cand, chapter, versionId, { status: "active", evidence: ev });
            const pid = newId();
            db.prepare(`INSERT INTO novel_memory_proposals
                (id, project_id, operation, target_memory_id, proposed_data_json, source_chapter_id, source_version, risk_level, review_status, conflict_reason, created_at, reviewed_at)
                VALUES (?, ?, 'create', ?, ?, ?, ?, 'low', 'auto_accepted', NULL, ?, ?)`)
                .run(pid, projectId, item.id, j({ ...cand, memory_id: item.id }), chapter.id, versionId, at, at);
            stats.created++; stats.auto_accepted++; stats.proposals.push(pid);
        } else if (exists.source_chapter_id === chapter.id && exists.source_version === versionId) {
            // 同章节同版本重复提取：幂等跳过
        } else if (exists.source_chapter_id === chapter.id && exists.status === "stale") {
            // 章节摘要内容相同，但旧版本记录已被标 stale：在新版本正文中重新验证摘要证据后恢复并绑定新版本来源
            const snippet = String(content || "").slice(0, 120);
            const ev = locateEvidence(content, snippet) || { start: 0, end: snippet.length, text: snippet };
            restoreStaleMemory(db, projectId, exists, chapter, versionId, ev);
            stats.restored++;
        } else if (exists.source_chapter_id === chapter.id && ["active", "pending", "uncertain"].includes(exists.status)) {
            // 已有有效摘要（例如重建时未先标 stale）：只补绑新版本来源，不重复建条目
            const snippet = String(content || "").slice(0, 120);
            const ev = locateEvidence(content, snippet) || { start: 0, end: snippet.length, text: snippet };
            attachSource(db, exists.id, projectId, { chapterId: chapter.id, versionId, evidenceText: ev.text, start: ev.start, end: ev.end });
            stats.supplemented++;
        }
        // 其他章节的同内容摘要：不触碰
    }

    /* 2) 逐条候选记忆 */
    for (const raw of parsed.memories || []) {
        const cand = normalizeCandidate(raw, chapter, versionId, projectId);
        if (!cand) { stats.skipped++; continue; }
        const evidence = locateEvidence(content, cand.evidenceRaw);
        const verified = !!evidence;
        if (!verified) stats.evidence_missing++;
        const effectiveConfidence = verified ? cand.baseConfidence : Math.min(cand.baseConfidence, 0.3);
        cand.baseConfidence = effectiveConfidence;

        // 同一章节同一版本已提取过相同内容 → 幂等跳过
        const same = getItemByDedupe(db, projectId, cand.key);
        if (same) {
            if (same.source_chapter_id === chapter.id && same.source_version === versionId) { stats.skipped++; continue; }
            if (same.source_chapter_id === chapter.id && same.status === "stale") {
                // 旧章节重建：同内容在旧版本被标 stale。只有属于当前重建章节、且证据能在新版本正文中重新定位时才恢复；
                // 其他章节的同内容记忆不进入这一分支，绝不误恢复。
                const ev = evidence || (same.evidence_text ? locateEvidence(content, same.evidence_text) : null);
                if (ev) {
                    restoreStaleMemory(db, projectId, same, chapter, versionId, ev);
                    stats.restored++;
                } else {
                    stats.skipped++; // 证据无效：保持 stale，等待人工核对
                }
                continue;
            }
            if (["active", "uncertain", "pending"].includes(same.status)) {
                // 已有信息的补充来源：低风险自动接受
                attachSource(db, same.id, projectId, {
                    chapterId: chapter.id, versionId,
                    evidenceText: evidence ? evidence.text : cand.evidenceRaw,
                    start: evidence?.start ?? null, end: evidence?.end ?? null,
                });
                const pid = newId();
                db.prepare(`INSERT INTO novel_memory_proposals
                    (id, project_id, operation, target_memory_id, proposed_data_json, source_chapter_id, source_version, risk_level, review_status, conflict_reason, created_at, reviewed_at)
                    VALUES (?, ?, 'update', ?, ?, ?, ?, 'low', 'auto_accepted', NULL, ?, ?)`)
                    .run(pid, projectId, same.id, j({ supplement_source: true, memory_id: same.id, chapter_id: chapter.id, version_id: versionId }), chapter.id, versionId, at, at);
                stats.supplemented++; stats.auto_accepted++; stats.proposals.push(pid);
            } else {
                stats.skipped++;
            }
            continue;
        }

        const existing = conflictExempt(cand.type) ? [] : findConflictingItems(db, projectId, cand, cand.key);
        const risk = assessRisk(cand, existing);
        const autoAccept = risk === "low" && verified && cand.baseConfidence >= 0.6 && cand.operation !== "invalidate";
        const conflictReason = existing.length
            ? `与已有记忆不一致：${existing.map((x) => `「${x.subject_id}·${x.predicate}：${valueText(x.value).slice(0, 120)}」`).join("；")}`
            : null;

        // 候选条目先以 pending/uncertain 落库，等待审核或自动激活
        const candidateStatus = autoAccept ? "active" : (verified ? "pending" : "uncertain");
        const item = materializeNewItem(db, projectId, cand, chapter, versionId, {
            status: candidateStatus, evidence, dedupeKeyValue: cand.key,
        });

        // 冲突记录（不自动让旧记忆失效）
        for (const old of existing) {
            const cid = newId();
            const severity = risk === "high" ? "high" : "medium";
            const desc = `第${chapter.chapter_no}章的新记忆「${cand.subject}·${cand.predicate}：${valueText(cand.value).slice(0, 140)}」`
                + `与第${old.source_chapter_no ?? "?"}章的既有记忆「${valueText(old.value).slice(0, 140)}」不一致。`
                + `可能是剧情内变化、新揭露的真相，或章节写错，需要人工确认；旧记忆未被自动废弃。`;
            db.prepare(`INSERT INTO novel_memory_conflicts
                (id, project_id, memory_id, conflicting_memory_id, source_chapter_id, source_version, description, severity, status, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
                .run(cid, projectId, old.id, item.id, chapter.id, versionId, desc, severity,
                    autoAccept ? "resolved" : "open", at);
            if (!autoAccept) stats.conflicts++;
        }

        if (autoAccept) {
            // 普通动态状态变化：旧记录标 superseded 但保留历史，新记录生效
            if (existing.length && cand.type === "character_state") {
                supersedeOld(db, projectId, existing, cand, `第${chapter.chapter_no}章`);
            }
            const pid = newId();
            db.prepare(`INSERT INTO novel_memory_proposals
                (id, project_id, operation, target_memory_id, proposed_data_json, source_chapter_id, source_version, risk_level, review_status, conflict_reason, created_at, reviewed_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'auto_accepted', ?, ?, ?)`)
                .run(pid, projectId, existing.length ? "supersede" : "create", existing[0]?.id || item.id,
                    j({ ...serializeCand(cand), memory_id: item.id, supersedes: existing[0]?.id || null }),
                    chapter.id, versionId, risk, conflictReason, at, at);
            stats.created++; stats.auto_accepted++; stats.proposals.push(pid);
            continue;
        }

        // 中/高风险、证据不足或低置信度：进入待审核队列
        let operation;
        if (cand.operation === "invalidate") {
            if (!existing.length) {
                // 没有可失效的目标，降级为普通提案待审核，不自动处理
                operation = "invalidate";
            } else operation = "invalidate";
        } else if (existing.length) {
            operation = "supersede";
        } else operation = "create";
        if (operation === "invalidate" && !existing.length) {
            // 无法定位被失效对象：仅保留待审核提案说明，避免 AI 凭空让东西失效
            const pid = newId();
            db.prepare(`INSERT INTO novel_memory_proposals
                (id, project_id, operation, target_memory_id, proposed_data_json, source_chapter_id, source_version, risk_level, review_status, conflict_reason, created_at)
                VALUES (?, ?, 'invalidate', NULL, ?, ?, ?, ?, 'pending', ?, ?)`)
                .run(pid, projectId, j({ ...serializeCand(cand), memory_id: item.id }), chapter.id, versionId, risk,
                    "AI 要求失效某条记忆，但未找到对应既有记忆，请人工确认", at);
            stats.pending++; stats.proposals.push(pid);
            continue;
        }
        const pid = newId();
        db.prepare(`INSERT INTO novel_memory_proposals
            (id, project_id, operation, target_memory_id, proposed_data_json, source_chapter_id, source_version, risk_level, review_status, conflict_reason, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`)
            .run(pid, projectId, operation, existing[0]?.id || item.id,
                j({ ...serializeCand(cand), memory_id: item.id, supersedes: existing.map((x) => x.id), verified }),
                chapter.id, versionId, risk, conflictReason || (verified ? null : "未能在本章正文中找到原文证据，已标记为推断（uncertain）"), at);
        stats.pending++; stats.proposals.push(pid);
    }

    /* 2.5) rebuild：模型本次未再返回、但旧证据仍能在新版本正文中逐字定位的本章 stale 记忆，也按证据恢复 */
    if (jobType === "rebuild") {
        const remaining = db.prepare(`SELECT * FROM novel_memory_items
            WHERE project_id = ? AND source_chapter_id = ? AND status = 'stale'
              AND (source_version IS NULL OR source_version != ?)`).all(projectId, chapter.id, versionId).map(rowToItem);
        for (const st of remaining) {
            if (st.type === "chapter_summary" || !st.evidence_text) continue;
            const ev = locateEvidence(content, st.evidence_text);
            if (!ev) continue; // 证据不在了：继续保持 stale
            restoreStaleMemory(db, projectId, st, chapter, versionId, ev);
            stats.restored++;
        }
    }

    /* 3) 旧章节修改后的依赖识别（仅 rebuild 任务做） */
    if (jobType === "rebuild") {
        const staleOld = db.prepare("SELECT * FROM novel_memory_items WHERE project_id = ? AND source_chapter_id = ? AND source_version != ? AND status = 'stale'")
            .all(projectId, chapter.id, versionId).map(rowToItem);
        const changedSubjects = new Set();
        for (const s of staleOld) if (s.subject_id) changedSubjects.add(s.subject_id);
        for (const p of stats.proposals) {
            const pr = db.prepare("SELECT proposed_data_json FROM novel_memory_proposals WHERE id = ?").get(p);
            const d = uj(pr?.proposed_data_json, {});
            if (d.subject) changedSubjects.add(d.subject);
        }
        stats.affected = markDependentStale(db, projectId, chapter, versionId, [...changedSubjects]);
    }

    maintainSnapshots(db, projectId, chapter.id, versionId);
    return stats;
}

function serializeCand(cand) {
    return {
        type: cand.type, subject: cand.subject, predicate: cand.predicate, value: cand.value,
        evidence_text: cand.evidenceRaw, confidence: cand.baseConfidence, importance: cand.importance,
        operation: cand.operation, story_time: cand.storyTime, related_entities: cand.related, dedupe_key: cand.key,
    };
}

function supersedeOld(db, projectId, oldItems, cand, endLabel) {
    for (const old of oldItems) {
        if (old.status === "active" || old.status === "pending" || old.status === "uncertain") {
            updateItemRow(db, projectId, old.id, {
                status: "superseded", story_time_end: cand.storyTime || endLabel || old.story_time_end || `第${old.source_chapter_no ?? "?"}章`,
            });
        }
    }
    setRelationsStatus(db, projectId, oldItems.map((x) => x.id), "superseded");
}

/** 修改旧章节后：把后续章节里依赖同一实体/主体的记忆标为 stale，并生成待审核提案（绝不直接删除）。 */
function markDependentStale(db, projectId, chapter, versionId, subjects) {
    const clean = subjects.filter(Boolean);
    if (!clean.length) return 0;
    const rows = db.prepare(`SELECT * FROM novel_memory_items
        WHERE project_id = ? AND source_chapter_no IS NOT NULL AND source_chapter_no > ?
          AND status IN ('active','pending','uncertain')`).all(projectId, chapter.chapter_no).map(rowToItem);
    let affected = 0;
    const at = now();
    for (const item of rows) {
        const hay = `${item.subject_id || ""} ${item.predicate || ""} ${valueText(item.value)} ${item.evidence_text || ""}`;
        const hit = clean.find((s) => item.subject_id === s || hay.includes(s));
        if (!hit) continue;
        updateItemRow(db, projectId, item.id, { status: "stale", pre_stale_status: item.status });
        setRelationsStatus(db, projectId, [item.id], "stale");
        const dup = db.prepare(`SELECT 1 FROM novel_memory_proposals WHERE project_id = ? AND operation = 'invalidate'
            AND target_memory_id = ? AND source_chapter_id = ? AND review_status = 'pending'`).get(projectId, item.id, chapter.id);
        if (!dup) {
            const pid = newId();
            db.prepare(`INSERT INTO novel_memory_proposals
                (id, project_id, operation, target_memory_id, proposed_data_json, source_chapter_id, source_version, risk_level, review_status, conflict_reason, created_at)
                VALUES (?, ?, 'invalidate', ?, ?, ?, ?, 'medium', 'pending', ?, ?)`)
                .run(pid, projectId, item.id,
                    j({ dependent: true, affected_memory_id: item.id, changed_chapter_no: chapter.chapter_no, changed_subject: hit, reason: `依赖第${chapter.chapter_no}章的「${hit}」，该章已修改，需重新核对` }),
                    chapter.id, versionId,
                    `第${chapter.chapter_no}章已修改，第${item.source_chapter_no}章的记忆「${item.subject_id}·${item.predicate}」可能受影响，已标记为 stale，等待重新核对`, at);
        }
        affected++;
    }
    return affected;
}

/* ───────────── 提案 / 冲突 / 手动修正 ───────────── */

export function listProposals(db, projectId, { status = null, limit = 200 } = {}) {
    const where = ["project_id = ?"];
    const args = [projectId];
    if (status) { where.push("review_status = ?"); args.push(status); }
    const rows = db.prepare(`SELECT * FROM novel_memory_proposals WHERE ${where.join(" AND ")} ORDER BY created_at DESC LIMIT ?`)
        .all(...args, Math.min(500, Math.max(1, Number(limit) || 200)));
    const chapterNoStmt = db.prepare("SELECT chapter_no FROM novel_chapters WHERE id = ? AND novel_id = ?");
    return rows.map((r) => {
        const p = rowToProposal(r);
        const data = p.proposed_data || {};
        const candidateId = data.memory_id || (p.operation === "create" ? p.target_memory_id : null);
        const candidate = candidateId ? getMemoryItem(db, projectId, candidateId) : null;
        const existing = (p.operation !== "create" && p.target_memory_id) ? getMemoryItem(db, projectId, p.target_memory_id) : null;
        return {
            ...p,
            candidate: candidate ? { ...candidate, sources: listSourcesForMemory(db, candidate.id) } : null,
            existing: existing ? { ...existing, sources: listSourcesForMemory(db, existing.id) } : null,
            source_chapter_no: p.source_chapter_id ? (chapterNoStmt.get(p.source_chapter_id, projectId)?.chapter_no ?? null) : null,
        };
    });
}

export function acceptProposal(db, projectId, proposalId, { modifiedData = null } = {}) {
    const r = db.prepare("SELECT * FROM novel_memory_proposals WHERE id = ? AND project_id = ?").get(proposalId, projectId);
    if (!r) throw Object.assign(new Error("记忆提案不存在"), { status: 404 });
    if (r.review_status !== "pending") throw Object.assign(new Error("该提案已处理过"), { status: 409, code: "already_reviewed" });
    const p = rowToProposal(r);
    const data = { ...(p.proposed_data || {}) };
    if (modifiedData && typeof modifiedData === "object") {
        for (const k of ["type", "subject", "predicate", "value", "evidence_text", "confidence", "importance", "story_time", "related_entities"]) {
            if (modifiedData[k] !== undefined) data[k] = modifiedData[k];
        }
        if (data.type && !MEMORY_TYPES.includes(data.type)) throw Object.assign(new Error("无效的记忆类型"), { status: 400 });
    }
    const at = now();
    const out = withDeltaCtx({ projectId, chapterId: p.source_chapter_id, versionId: p.source_version }, () => tx(db, () => {
        let candidate = data.memory_id ? getMemoryItem(db, projectId, data.memory_id) : null;
        let existing = p.target_memory_id ? getMemoryItem(db, projectId, p.target_memory_id) : null;

        // 手动修正：更新候选条目的内容与去重键
        if (modifiedData && data.memory_id && getMemoryItem(db, projectId, data.memory_id) && p.operation !== "invalidate") {
            const nextType = modifiedData.type || candidate?.type || data.type;
            const nextSubject = modifiedData.subject !== undefined ? data.subject : candidate?.subject_id;
            const nextPredicate = modifiedData.predicate !== undefined ? data.predicate : candidate?.predicate;
            const nextValue = modifiedData.value !== undefined ? data.value : candidate?.value;
            const nextKey = dedupeKey(projectId, nextType, nextSubject, nextPredicate, nextValue);
            const patch = {};
            if (modifiedData.subject !== undefined) patch.subject_id = String(data.subject || "").slice(0, 160);
            if (modifiedData.predicate !== undefined) patch.predicate = String(data.predicate || "").slice(0, 120);
            if (modifiedData.value !== undefined) patch.value = data.value;
            if (modifiedData.evidence_text !== undefined) patch.evidence_text = String(data.evidence_text || "").slice(0, 1000);
            if (modifiedData.confidence !== undefined) patch.confidence = Math.max(0, Math.min(1, Number(data.confidence) || 0));
            if (modifiedData.importance !== undefined) patch.importance = Math.max(1, Math.min(5, Math.round(Number(data.importance) || 3)));
            if (modifiedData.story_time !== undefined) patch.story_time_start = data.story_time || null;
            if (modifiedData.type !== undefined) patch.type = nextType;
            patch.dedupe_key = nextKey;
            candidate = updateItemRow(db, projectId, candidate.id, patch);
            data.dedupe_key = nextKey;
        }

        if (p.operation === "invalidate") {
            const target = existing || (data.affected_memory_id ? getMemoryItem(db, projectId, data.affected_memory_id) : null);
            if (target) {
                updateItemRow(db, projectId, target.id, {
                    status: "invalidated", story_time_end: data.story_time || `第${data.changed_chapter_no || "?"}章核对`,
                });
                setRelationsStatus(db, projectId, [target.id], "invalidated");
            }
            if (candidate && candidate.id !== target?.id) updateItemRow(db, projectId, candidate.id, { status: "rejected" });
        } else {
            // 新建或替代：把候选条目置为 active；更新/替代时旧条目降级但保留历史
            if (p.operation === "create") {
                existing = null;
                if (candidate) candidate = updateItemRow(db, projectId, candidate.id, { status: "active" });
            } else {
                if (existing) {
                    supersedeOld(db, projectId, [existing], { storyTime: data.story_time || null },
                        data.story_time || `第${data.chapter_no || "?"}章`);
                }
                if (candidate) {
                    candidate = updateItemRow(db, projectId, candidate.id, { status: "active" });
                } else {
                    // 极端情况下候选条目丢失：按提案数据补建
                    const chapId = p.source_chapter_id;
                    const ver = p.source_version;
                    const ch = chapId ? ns.getChapter(db, chapId, projectId) : null;
                    if (ch) {
                        const value = data.value ?? data.content ?? "";
                        const key = data.dedupe_key || dedupeKey(projectId, data.type, data.subject, data.predicate, value);
                        candidate = insertItem(db, {
                            project_id: projectId, type: data.type || "event", subject_id: data.subject || "未命名",
                            predicate: data.predicate || "属性", value, status: "active",
                            confidence: Number(data.confidence) || 0.6, importance: Number(data.importance) || 3,
                            source_chapter_id: chapId, source_version: ver, source_chapter_no: ch.chapter_no,
                            evidence_text: data.evidence_text || null, story_time_start: data.story_time || null,
                            dedupe_key: key,
                        });
                        attachSource(db, candidate.id, projectId, { chapterId: chapId, versionId: ver, evidenceText: data.evidence_text || null, start: null, end: null });
                    }
                }
            }
            // 关系/认知关系补齐
            if (candidate) {
                createRelationsFor(db, projectId, candidate, {
                    type: candidate.type, subject: candidate.subject_id, predicate: candidate.predicate,
                    value: candidate.value, related: Array.isArray(data.related_entities) ? data.related_entities : [],
                });
            }
        }

        db.prepare("UPDATE novel_memory_proposals SET review_status = 'accepted', reviewed_at = ?, proposed_data_json = ? WHERE id = ? AND project_id = ?")
            .run(at, j(data), proposalId, projectId);
        // 相关冲突随提案接受而解决
        const candId = data.memory_id || null;
        db.prepare(`UPDATE novel_memory_conflicts SET status = 'resolved', resolved_at = ?
            WHERE project_id = ? AND status = 'open' AND (
              (? IS NOT NULL AND conflicting_memory_id = ?) OR
              (? IS NOT NULL AND memory_id = ? AND ? IS NOT NULL AND conflicting_memory_id = ?)
            )`).run(at, projectId, candId, candId, p.target_memory_id, p.target_memory_id, candId, candId);
        maintainSnapshots(db, projectId, p.source_chapter_id, p.source_version);
        return { proposal: getProposalRow(db, projectId, proposalId), candidate, existing };
    }));
    return out;
}

function getProposalRow(db, projectId, id) {
    const r = db.prepare("SELECT * FROM novel_memory_proposals WHERE id = ? AND project_id = ?").get(id, projectId);
    return r ? rowToProposal(r) : null;
}

export function rejectProposal(db, projectId, proposalId) {
    const r = db.prepare("SELECT * FROM novel_memory_proposals WHERE id = ? AND project_id = ?").get(proposalId, projectId);
    if (!r) throw Object.assign(new Error("记忆提案不存在"), { status: 404 });
    if (r.review_status !== "pending") throw Object.assign(new Error("该提案已处理过"), { status: 409, code: "already_reviewed" });
    const p = rowToProposal(r);
    const data = p.proposed_data || {};
    const at = now();
    withDeltaCtx({ projectId, chapterId: p.source_chapter_id, versionId: p.source_version }, () => tx(db, () => {
        const candId = data.memory_id || null;
        if (candId) {
            const cand = getMemoryItem(db, projectId, candId);
            if (cand && p.operation !== "invalidate") updateItemRow(db, projectId, candId, { status: "rejected" });
        }
        // 原有记忆保持不变；相关冲突标为已驳回
        db.prepare(`UPDATE novel_memory_conflicts SET status = 'dismissed', resolved_at = ?
            WHERE project_id = ? AND status = 'open' AND (? IS NOT NULL AND conflicting_memory_id = ? OR memory_id = ? AND ? IS NOT NULL)`)
            .run(at, projectId, candId, candId, p.target_memory_id, candId);
        db.prepare("UPDATE novel_memory_proposals SET review_status = 'rejected', reviewed_at = ? WHERE id = ? AND project_id = ?")
            .run(at, proposalId, projectId);
        maintainSnapshots(db, projectId, p.source_chapter_id, p.source_version);
    }));
    return { proposal: getProposalRow(db, projectId, proposalId) };
}

export function listConflicts(db, projectId, { status = null } = {}) {
    const where = ["project_id = ?"];
    const args = [projectId];
    if (status) { where.push("status = ?"); args.push(status); }
    const rows = db.prepare(`SELECT * FROM novel_memory_conflicts WHERE ${where.join(" AND ")} ORDER BY created_at DESC LIMIT 300`).all(...args);
    const itemStmt = db.prepare("SELECT * FROM novel_memory_items WHERE id = ? AND project_id = ?");
    return rows.map((r) => {
        const c = rowToConflict(r);
        const old = c.memory_id ? itemStmt.get(c.memory_id, projectId) : null;
        const neu = c.conflicting_memory_id ? itemStmt.get(c.conflicting_memory_id, projectId) : null;
        return {
            ...c,
            memory: old ? rowToItem(old) : null,
            conflicting_memory: neu ? rowToItem(neu) : null,
        };
    });
}

export function resolveConflict(db, projectId, conflictId, status = "resolved") {
    if (!["resolved", "dismissed"].includes(status)) throw Object.assign(new Error("无效的冲突处理状态"), { status: 400 });
    const r = db.prepare("UPDATE novel_memory_conflicts SET status = ?, resolved_at = ? WHERE id = ? AND project_id = ?")
        .run(status, now(), conflictId, projectId);
    return r.changes > 0;
}

/** 用户手动修正一条记忆（改内容/状态/重要度）。保留原始来源与证据。 */
export function updateMemoryItem(db, projectId, itemId, patch = {}) {
    const cur = getMemoryItem(db, projectId, itemId);
    if (!cur) throw Object.assign(new Error("记忆不存在"), { status: 404 });
    const p = {};
    if (patch.type !== undefined) {
        if (!MEMORY_TYPES.includes(patch.type)) throw Object.assign(new Error("无效的记忆类型"), { status: 400 });
        p.type = patch.type;
    }
    if (patch.subject !== undefined) p.subject_id = String(patch.subject || "").slice(0, 160);
    if (patch.predicate !== undefined) p.predicate = String(patch.predicate || "").slice(0, 120);
    if (patch.value !== undefined) p.value = patch.value;
    if (patch.status !== undefined) {
        if (!["active", "pending", "uncertain", "superseded", "invalidated", "stale", "rejected"].includes(patch.status)) {
            throw Object.assign(new Error("无效的记忆状态"), { status: 400 });
        }
        p.status = patch.status;
    }
    if (patch.importance !== undefined) p.importance = Math.max(1, Math.min(5, Math.round(Number(patch.importance) || 3)));
    if (patch.confidence !== undefined) p.confidence = Math.max(0, Math.min(1, Number(patch.confidence) || 0));
    if (patch.story_time_start !== undefined) p.story_time_start = patch.story_time_start || null;
    if (patch.story_time_end !== undefined) p.story_time_end = patch.story_time_end || null;
    if (patch.evidence_text !== undefined) p.evidence_text = String(patch.evidence_text || "").slice(0, 1000);
    const type = p.type || cur.type, subject = p.subject_id !== undefined ? p.subject_id : cur.subject_id;
    const predicate = p.predicate !== undefined ? p.predicate : cur.predicate;
    const value = p.value !== undefined ? p.value : cur.value;
    p.dedupe_key = dedupeKey(projectId, type, subject, predicate, value);
    return withDeltaCtx({ projectId, chapterId: cur.source_chapter_id, versionId: cur.source_version }, () => tx(db, () => {
        const next = updateItemRow(db, projectId, itemId, p);
        maintainSnapshots(db, projectId, cur.source_chapter_id, cur.source_version);
        return attachSources(db, [next])[0];
    }));
}

/* ───────────── 检索与上下文组装（统一检索接口，Phase 2 可替换为语义检索） ───────────── */

/**
 * 第一阶段检索器：结构化 SQL + 实体关系 + FTS5。
 * 预留接口：Phase 2 可在 searchMemory 内部增加向量召回，不影响调用方与上下文组装。
 */
export function searchMemory(db, projectId, { query = "", types = null, subject = null, statuses = null, limit = 20, terms = null, includeStale = false } = {}) {
    const q = String(query || "").trim();
    const sts = statuses || ["active"];
    const baseWhere = ["project_id = ?", `status IN (${sts.map(() => "?").join(",")})`];
    const baseArgs = [projectId, ...sts];
    if (types && types.length) { baseWhere.push(`type IN (${types.map(() => "?").join(",")})`); baseArgs.push(...types); }
    if (subject) { baseWhere.push("subject_id = ?"); baseArgs.push(subject); }
    if (!includeStale) baseWhere.push("status != 'stale'");
    const t = terms && terms.length ? terms : extractSearchTerms(q);
    if (!q && !t.length) {
        const rows = db.prepare(`SELECT * FROM novel_memory_items WHERE ${baseWhere.join(" AND ")} ORDER BY importance DESC, updated_at DESC LIMIT 1500`)
            .all(...baseArgs).map(rowToItem);
        return rows.slice(0, limit).map((x) => ({ ...x, score: 0 }));
    }
    // 不再先把候选截成最近 1500 条：FTS5 命中 ID + LIKE 兜底，再按相关度排序
    const byId = new Map();
    const addRows = (rows) => { for (const r of rows) if (!byId.has(r.id)) byId.set(r.id, rowToItem(r)); };
    const fts = ftsSearch(db, projectId, t);
    const ids = [...fts.keys()].slice(0, 500);
    for (let i = 0; i < ids.length; i += 100) {
        const part = ids.slice(i, i + 100);
        const ph = part.map(() => "?").join(",");
        addRows(db.prepare(`SELECT * FROM novel_memory_items WHERE ${baseWhere.join(" AND ")} AND id IN (${ph})`).all(...baseArgs, ...part));
    }
    const patterns = [...new Set([q, ...t.filter((x) => String(x).length >= 2)].map(likeSafe).filter(Boolean))].slice(0, 10);
    if (patterns.length) {
        const likeStmt = db.prepare(`SELECT * FROM novel_memory_items WHERE ${baseWhere.join(" AND ")}
            AND (subject_id LIKE ? OR value_json LIKE ? OR evidence_text LIKE ?)
            ORDER BY importance DESC, updated_at DESC LIMIT 200`);
        for (const pat of patterns) addRows(likeStmt.all(...baseArgs, `%${pat}%`, `%${pat}%`, `%${pat}%`));
    }
    const rows = [...byId.values()];
    const lower = q.toLowerCase();
    const scored = [];
    for (const it of rows) {
        let score = fts.get(it.id) || 0;
        const hay = searchableText(it).toLowerCase();
        if (lower && hay.includes(lower)) score += 3;
        for (const term of t) {
            if (term && hay.includes(String(term).toLowerCase())) score += 1.5;
        }
        if (score > 0) scored.push({ ...it, score: score + (it.importance || 3) * 0.1 });
    }
    scored.sort((a, b) => b.score - a.score || (b.importance || 0) - (a.importance || 0) || (b.source_chapter_no || 0) - (a.source_chapter_no || 0));
    return scored.slice(0, limit);
}

/** 从自然语言里剥出检索词：实体名、连续汉字片段、英文/数字词。 */
export function extractSearchTerms(text) {
    const s = String(text || "").trim();
    if (!s) return [];
    const stop = new Set(["的", "了", "吗", "呢", "在", "是", "和", "与", "有", "什么", "怎么", "哪里", "哪个", "哪些", "时候", "第一次", "出现", "知道", "真相", "还有", "没有", "回收", "主角", "人物", "谁"]);
    const terms = new Set();
    for (const w of s.match(/[A-Za-z0-9_]{2,}/g) || []) terms.add(w.toLowerCase());
    const runs = s.match(/[\u3400-\u9fff]+/g) || [];
    const bigrams = [];
    for (const run of runs) {
        if (run.length >= 2 && !stop.has(run)) bigrams.push(run);
        for (let i = 0; i + 2 <= run.length; i++) {
            const bg = run.slice(i, i + 2);
            if (!stop.has(bg)) bigrams.push(bg);
        }
    }
    // 先放整词/长词，再补 bigram，最多 14 个
    for (const b of bigrams) {
        if (terms.size >= 14) break;
        terms.add(b);
    }
    return [...terms].slice(0, 16);
}

/** 分析当前写作任务：识别主要人物、地点、物品、组织、关键词。 */
export function analyzeTask(db, projectId, text = "", { chapter = null } = {}) {
    const taskText = `${text || ""} ${chapter?.title || ""} ${chapter?.outline || ""}`.trim();
    const nouns = db.prepare(`SELECT DISTINCT subject_id FROM novel_memory_items
        WHERE project_id = ? AND subject_id IS NOT NULL AND status IN ('active','uncertain','pending')
        AND type IN ('character','character_state','location','item','faction','foreshadowing','character_knowledge')`)
        .all(projectId).map((r) => r.subject_id).filter(Boolean);
    const chars = ns.listCharacters(db, projectId).map((c) => c.name).filter(Boolean);
    const pool = [...new Set([...chars, ...nouns])];
    const matched = pool.filter((name) => name.length >= 2 && taskText.includes(name));
    // 写作时任务文本可能只有大纲，没有点名主角：补上主角/重要角色
    let mainCharacters = matched.filter((n) => chars.includes(n) || /^(陈默|主角)$/.test(n));
    if (!matched.length) {
        const prot = ns.listCharacters(db, projectId).filter((c) => c.role === "protagonist").map((c) => c.name);
        mainCharacters = prot.length ? prot : chars.slice(0, 3);
    }
    const locations = pool.filter((n) => !matched.includes(n) && n.length >= 2 && taskText.includes(n));
    const terms = extractSearchTerms(`${taskText} ${matched.join(" ")}`);
    return {
        taskText,
        matchedEntities: [...new Set([...matched, ...locations])],
        mainCharacters: [...new Set(mainCharacters)],
        terms,
    };
}

function sourceTag(item) {
    return item.source_chapter_no ? `第${item.source_chapter_no}章` : "来源未知";
}

function itemLine(item, { withEvidence = true } = {}) {
    const val = valueText(item.value);
    let line = `- [${sourceTag(item)}] ${item.subject_id || ""}${item.predicate ? "·" + item.predicate : ""}：${val}`;
    if (withEvidence && item.evidence_text) {
        const ev = String(item.evidence_text).replace(/\s+/g, " ").slice(0, 70);
        line += `（原文：“${ev}${String(item.evidence_text).length > 70 ? "…" : ""}”）`;
    }
    return line;
}

const SECTION_PRIORITY = {
    facts: 1, states: 1, relations: 2, events: 2, places: 2, rules: 2, foreshadows: 3, knowledge: 3, disputes: 4, summaries: 5,
};

/**
 * NovelMemoryContextBuilder：根据当前任务检索记忆并组装成有限长度的写作上下文。
 * 输出分区：必须遵守的事实 / 当前人物状态 / 相关人物关系 / 相关历史事件 / 相关地点和物品 /
 * 相关世界规则 / 未回收伏笔 / 人物认知限制 / 存在争议的记忆。每条带章节来源。
 * 预算不足时先丢低相关度的历史摘要/事件/伏笔，绝不丢核心设定与当前人物状态。
 */
function likeSafe(v) {
    return String(v || "").replace(/[%_]/g, "");
}

/**
 * 多路检索候选集（不再用「最近 2000 条 active」当全集）：
 * FTS5 命中 + 结构化 SQL（任务实体）+ 主要人物资料/当前状态 + 高重要度世界规则 + 未回收伏笔 + 检索词兜底。
 * 所有查询都带 project_id 与 status='active' 过滤，结果合并去重后交给相关性排序与预算裁剪。
 */
function retrieveMemoryCandidates(db, projectId, analysis) {
    const map = new Map();
    const addRows = (rows) => {
        for (const r of rows) {
            if (!r || r.status !== "active") continue;
            const it = rowToItem(r);
            if (!map.has(it.id)) map.set(it.id, it);
        }
    };
    // 1) FTS5 命中
    const fts = ftsSearch(db, projectId, analysis.terms);
    const ftsIds = [...fts.keys()].slice(0, 500);
    for (let i = 0; i < ftsIds.length; i += 100) {
        const part = ftsIds.slice(i, i + 100);
        const ph = part.map(() => "?").join(",");
        addRows(db.prepare(`SELECT * FROM novel_memory_items WHERE project_id = ? AND status = 'active' AND id IN (${ph})`)
            .all(projectId, ...part));
    }
    const ents = [...new Set([...(analysis.matchedEntities || []), ...(analysis.mainCharacters || [])])]
        .map((x) => String(x || "").trim()).filter(Boolean).slice(0, 30);
    const mains = [...new Set(analysis.mainCharacters || [])].map((x) => String(x || "").trim()).filter(Boolean).slice(0, 10);

    // 2) 任务涉及的人物、地点、物品、组织（subject 精确或正文/值里出现）
    const likeStmt = db.prepare(`SELECT * FROM novel_memory_items WHERE project_id = ? AND status = 'active'
        AND (subject_id = ? OR value_json LIKE ? OR evidence_text LIKE ?)
        ORDER BY importance DESC, source_chapter_no DESC LIMIT 120`);
    for (const ent of ents) {
        const pat = `%${likeSafe(ent)}%`;
        if (!pat) continue;
        addRows(likeStmt.all(projectId, ent, pat, pat));
    }

    // 3) 主要人物：固定资料与当前有效状态（独立检索，不受候选总量限制）
    if (mains.length) {
        const ph = mains.map(() => "?").join(",");
        addRows(db.prepare(`SELECT * FROM novel_memory_items WHERE project_id = ? AND status = 'active'
            AND type = 'character' AND subject_id IN (${ph}) ORDER BY importance DESC, source_chapter_no DESC LIMIT 120`)
            .all(projectId, ...mains));
        addRows(db.prepare(`SELECT * FROM novel_memory_items WHERE project_id = ? AND status = 'active'
            AND type = 'character_state' AND subject_id IN (${ph}) ORDER BY source_chapter_no DESC, updated_at DESC LIMIT 400`)
            .all(projectId, ...mains));
    }

    // 4) 高重要度/全部世界规则（独立检索，按重要度而非更新时间）
    addRows(db.prepare(`SELECT * FROM novel_memory_items WHERE project_id = ? AND status = 'active'
        AND type = 'world_rule' AND importance >= 4 ORDER BY importance DESC, source_chapter_no DESC LIMIT 200`).all(projectId));
    addRows(db.prepare(`SELECT * FROM novel_memory_items WHERE project_id = ? AND status = 'active'
        AND type = 'world_rule' ORDER BY importance DESC, source_chapter_no ASC LIMIT 200`).all(projectId));

    // 5) 伏笔（独立检索，按重要度与首次出现，不按更新时间截断）
    addRows(db.prepare(`SELECT * FROM novel_memory_items WHERE project_id = ? AND status = 'active'
        AND type = 'foreshadowing' ORDER BY importance DESC, source_chapter_no ASC LIMIT 500`).all(projectId));

    // 6) 检索词 LIKE 兜底（FTS 不可用或词未命中也尽量召回）
    const termStmt = db.prepare(`SELECT * FROM novel_memory_items WHERE project_id = ? AND status = 'active'
        AND (subject_id LIKE ? OR value_json LIKE ? OR evidence_text LIKE ?)
        ORDER BY importance DESC, source_chapter_no DESC LIMIT 75`);
    for (const raw of (analysis.terms || []).slice(0, 8)) {
        const t = likeSafe(String(raw || "").trim());
        if (t.length < 2) continue;
        const pat = `%${t}%`;
        addRows(termStmt.all(projectId, pat, pat, pat));
    }

    // 7) 候选仍为空时退回最近 200 条 active，保证空任务也有基础上下文
    if (!map.size) {
        addRows(db.prepare("SELECT * FROM novel_memory_items WHERE project_id = ? AND status = 'active' ORDER BY importance DESC, updated_at DESC LIMIT 200").all(projectId));
    }
    return { map, fts };
}

export function buildMemoryContext(db, projectId, { chapterId = null, taskText = "", budgetChars = MEMORY_CONTEXT_DEFAULT_BUDGET } = {}) {
    const chapter = chapterId ? ns.getChapter(db, chapterId, projectId) : null;
    const analysis = analyzeTask(db, projectId, taskText, { chapter });
    const limitBudget = Math.max(300, Number(budgetChars) || MEMORY_CONTEXT_DEFAULT_BUDGET);
    const { map: candidateMap, fts } = retrieveMemoryCandidates(db, projectId, analysis);
    const active = [...candidateMap.values()];
    const entitySet = new Set(analysis.matchedEntities);
    const mainSet = new Set(analysis.mainCharacters);

    const hayOf = (it) => searchableText(it).toLowerCase();
    const matchesEntity = (it) =>
        entitySet.has(it.subject_id) ||
        (it.related_entities || []).some((e) => entitySet.has(e)) ||
        [...entitySet].some((e) => e.length >= 2 && hayOf(it).includes(e.toLowerCase()));
    const relevance = (it) => {
        let s = fts.get(it.id) || 0;
        if (entitySet.has(it.subject_id)) s += 6;
        if (mainSet.has(it.subject_id)) s += 5;
        if (matchesEntity(it)) s += 3;
        const hay = hayOf(it);
        for (const t of analysis.terms) if (t.length >= 2 && hay.includes(t.toLowerCase())) s += 1.2;
        s += (it.importance || 3) * 0.4;
        // 时效性：越近的章节略微加权，但不压过当前有效事实
        if (chapter?.chapter_no && it.source_chapter_no) s += Math.max(0, 2 - Math.abs(chapter.chapter_no - it.source_chapter_no) * 0.05);
        return s;
    };
    const rankedByType = (types, predicate = null) => active
        .filter((it) => types.includes(it.type) && (!predicate || predicate(it)))
        .map((it) => ({ it, score: relevance(it) }))
        .sort((a, b) => b.score - a.score || (b.it.source_chapter_no || 0) - (a.it.source_chapter_no || 0));

    const sections = [];
    const addSection = (key, title, items, opts = {}) => {
        const uniq = [];
        const seen = new Set();
        for (const it of items) { if (seen.has(it.id)) continue; seen.add(it.id); uniq.push(it); }
        sections.push({ key, title, priority: SECTION_PRIORITY[key] || 5, items: uniq.slice(0, opts.max ?? 8), withEvidence: opts.withEvidence !== false });
    };

    // 1) 必须遵守的事实：正式世界规则 + 主要人物的固定资料
    const facts = [];
    for (const x of rankedByType(["world_rule"])) {
        if (x.it.importance >= 4 || matchesEntity(x.it) || facts.length < 3) facts.push(x.it);
    }
    for (const name of new Set([...analysis.mainCharacters, ...analysis.matchedEntities])) {
        const c = rankedByType(["character"]).filter((x) => x.it.subject_id === name);
        for (const x of c.slice(0, 4)) facts.push(x.it);
    }
    addSection("facts", "必须遵守的事实", facts, { max: 10 });

    // 2) 当前人物状态：每个主体每个谓词只取当前有效（最新）的一条，绝不把过时状态排在前面
    const stateByKey = new Map();
    for (const it of active.filter((x) => x.type === "character_state")) {
        if (!mainSet.has(it.subject_id) && analysis.matchedEntities.length && !matchesEntity(it)) continue;
        const k = `${it.subject_id}||${it.predicate}`;
        const prev = stateByKey.get(k);
        const newer = !prev || (it.source_chapter_no || 0) > (prev.source_chapter_no || 0) ||
            ((it.source_chapter_no || 0) === (prev.source_chapter_no || 0) && (it.updated_at || 0) > (prev.updated_at || 0));
        if (newer) stateByKey.set(k, it);
    }
    const states = [...stateByKey.values()].map((it) => ({ it, score: relevance(it) }))
        .sort((a, b) => b.score - a.score).map((x) => x.it);
    addSection("states", "当前人物状态", states, { max: 10 });

    // 3) 相关人物关系
    const relItems = rankedByType(["character_relationship"]).map((x) => x.it).filter((it) => matchesEntity(it) || mainSet.has(it.subject_id));
    addSection("relations", "相关人物关系", relItems, { max: 8 });

    // 4) 相关历史事件
    const eventItems = rankedByType(["event"]).map((x) => x.it)
        .filter((it) => matchesEntity(it) || mainSet.size === 0 || [...mainSet].some((n) => hayOf(it).includes(n.toLowerCase())));
    addSection("events", "相关历史事件", eventItems, { max: 8, withEvidence: false });

    // 5) 相关地点和物品
    const placeItems = rankedByType(["location", "item", "faction"]).map((x) => x.it)
        .filter((it) => matchesEntity(it) || [...mainSet].some((n) => hayOf(it).includes(n.toLowerCase())));
    addSection("places", "相关地点和物品", placeItems, { max: 8, withEvidence: false });

    // 6) 相关世界规则（补充规则）
    const ruleItems = rankedByType(["world_rule"]).map((x) => x.it).filter((it) => matchesEntity(it) || it.importance >= 4);
    addSection("rules", "相关世界规则", ruleItems, { max: 8, withEvidence: false });

    // 7) 未回收伏笔：active 且 value 里状态不是 resolved/abandoned/recovered
    const openForeshadows = active.filter((it) => {
        if (it.type !== "foreshadowing") return false;
        const st = it.value && typeof it.value === "object" ? String(it.value.status || it.value.状态 || "planted") : "planted";
        return !["resolved", "abandoned", "closed", "回收", "废弃"].includes(st);
    }).map((it) => ({ it, score: relevance(it) })).sort((a, b) => b.score - a.score).map((x) => x.it);
    addSection("foreshadows", "未回收伏笔", openForeshadows, { max: 8, withEvidence: false });

    // 8) 人物认知限制：谁知道什么秘密
    const knowledge = rankedByType(["character_knowledge"]).map((x) => x.it).filter((it) => matchesEntity(it));
    addSection("knowledge", "人物认知限制", knowledge, { max: 6, withEvidence: false });

    // 9) 存在争议的记忆：待审核/不确定条目
    const disputes = db.prepare(`SELECT * FROM novel_memory_items WHERE project_id = ? AND status IN ('pending','uncertain') ORDER BY importance DESC, updated_at DESC LIMIT 6`)
        .all(projectId).map(rowToItem);
    addSection("disputes", "存在争议的记忆（尚未确认，不要当成确定事实）", disputes, { max: 5, withEvidence: false });

    // 10) 辅助：相关章节摘要（预算不足时最先丢弃）
    const summaries = rankedByType(["chapter_summary"]).map((x) => x.it)
        .filter((it) => matchesEntity(it) || [...mainSet].some((n) => hayOf(it).includes(n.toLowerCase())));
    addSection("summaries", "相关章节摘要（辅助参考）", summaries, { max: 5, withEvidence: false });

    /* 预算裁剪：核心两区必留；其余按最低优先级先丢 */
    const formatSection = (sec, lines) => `${sec.title}\n${lines.join("\n")}`;
    const budget = limitBudget;
    const rendered = new Map(); // key -> array of lines
    const marked = new Set(); // 实际保留下来的记忆 id
    for (const sec of sections) rendered.set(sec.key, sec.items.map((it) => itemLine(it, { withEvidence: sec.withEvidence })));

    const coreSections = sections.filter((s) => s.priority === 1);
    let coreText = "";
    for (const s of coreSections) {
        const lines = rendered.get(s.key) || [];
        if (lines.length) {
            coreText += (coreText ? "\n" : "") + formatSection(s, lines);
            for (const it of s.items) marked.add(it.id);
        }
    }
    // 核心区如果本身就超预算：逐行截断，但至少保留核心事实与状态的头部
    if (coreText.length > budget) {
        const keep = [];
        marked.clear();
        let used = 0;
        for (const s of coreSections) {
            const lines = (rendered.get(s.key) || []).map((l) => l.length > 180 ? l.slice(0, 180) + "…" : l);
            const picked = [];
            for (let i = 0; i < lines.length; i++) {
                const l = lines[i];
                if (used + l.length + 2 > budget - 40) break;
                picked.push(l); used += l.length + 2;
                if (s.items[i]) marked.add(s.items[i].id);
            }
            if (picked.length) keep.push(formatSection(s, picked));
        }
        coreText = keep.join("\n").slice(0, budget);
        rendered.clear();
        for (const s of sections) rendered.set(s.key, []);
    }
    let total = coreText.length;
    let dropped = 0;
    const orderedOthers = sections.filter((s) => s.priority > 1)
        .sort((a, b) => a.priority - b.priority);
    const parts = [];
    if (coreText) parts.push(coreText);
    for (const s of orderedOthers) {
        const lines = rendered.get(s.key) || [];
        if (!lines.length) continue;
        const header = s.title + "\n";
        const picked = [];
        for (let i = 0; i < lines.length; i++) {
            const l = lines[i];
            const add = l.length + 1;
            if (total + header.length + add > budget) { dropped++; continue; }
            picked.push(l); total += add;
            if (s.items[i]) marked.add(s.items[i].id);
        }
        if (picked.length) {
            if (total + header.length > budget) { dropped += picked.length; continue; }
            total += header.length;
            parts.push(formatSection(s, picked));
        } else dropped += lines.length;
    }
    let text = parts.join("\n");
    if (text.length > budget) text = text.slice(0, budget);
    const selected = [];
    const seenSel = new Set();
    for (const s of sections) {
        for (const it of s.items) {
            if (!marked.has(it.id) || seenSel.has(it.id)) continue;
            seenSel.add(it.id);
            selected.push({
                id: it.id, type: it.type, subject_id: it.subject_id, predicate: it.predicate, value: it.value,
                source_chapter_id: it.source_chapter_id, source_version: it.source_version,
                source_chapter_no: it.source_chapter_no, evidence_text: it.evidence_text, section: s.key,
            });
        }
    }
    return {
        text,
        analysis,
        selected,
        retained: sections.filter((s) => (rendered.get(s.key) || []).length > 0).map((s) => s.key),
        dropped,
        chars: text.length,
        budget,
    };
}

export function buildMemoryContextText(db, projectId, opts = {}) {
    try {
        return buildMemoryContext(db, projectId, opts).text;
    } catch {
        return "";
    }
}

/* ───────────── 自然语言搜索（第一阶段：规则 + FTS5 + 结构化查询） ───────────── */

export function naturalLanguageSearch(db, projectId, q) {
    const query = String(q || "").trim();
    if (!query) return { mode: "empty", query, items: [], note: "请输入要搜索的内容" };
    const withSources = (items) => attachSources(db, items);

    // 1) 未回收伏笔
    if (/伏笔/.test(query) && /(未回收|没回收|没有回收|还有|哪些|待回收)/.test(query)) {
        const items = db.prepare("SELECT * FROM novel_memory_items WHERE project_id = ? AND type = 'foreshadowing' AND status = 'active' ORDER BY source_chapter_no, created_at")
            .all(projectId).map(rowToItem).filter((it) => {
                const st = it.value && typeof it.value === "object" ? String(it.value.status || it.value.状态 || "planted") : "planted";
                return !["resolved", "abandoned", "closed", "回收", "废弃"].includes(st);
            });
        return { mode: "foreshadowing_open", query, items: withSources(items), note: `未回收伏笔：${items.map((x) => x.subject_id).join("、") || "无"}` };
    }
    // 2) 谁第一次出现
    if (/第一次出现|首次出现|初次登场|在哪里出现/.test(query)) {
        const names = db.prepare("SELECT DISTINCT subject_id FROM novel_memory_items WHERE project_id = ? AND subject_id IS NOT NULL")
            .all(projectId).map((r) => r.subject_id).filter((n) => n && n.length >= 2 && query.includes(n));
        const targets = names.length ? names : [query.replace(/第一次出现|首次出现|初次登场|在哪里出现|在|哪里|什么时候|？|\?/g, "").trim()].filter(Boolean);
        let items = [];
        for (const name of targets) {
            const rows = db.prepare(`SELECT * FROM novel_memory_items WHERE project_id = ? AND subject_id = ? AND status NOT IN ('rejected') ORDER BY source_chapter_no, created_at LIMIT 5`)
                .all(projectId, name).map(rowToItem);
            items = items.concat(rows.slice(0, 1));
        }
        return { mode: "first_appearance", query, items: withSources(items), note: items.length ? `${items[0].subject_id} 最早出现在第${items[0].source_chapter_no ?? "?"}章` : "没找到对应人物或实体的首次出场记录" };
    }
    // 3) 谁知道某个秘密/身份
    if (/谁知道|哪些人物知道|谁知道.*秘密|谁知道.*身份|知道.*真相/.test(query)) {
        const know = db.prepare("SELECT * FROM novel_memory_items WHERE project_id = ? AND type = 'character_knowledge' AND status = 'active' ORDER BY source_chapter_no")
            .all(projectId).map(rowToItem);
        const terms = extractSearchTerms(query);
        const matched = know.filter((it) => terms.some((t) => searchableText(it).toLowerCase().includes(t.toLowerCase())));
        const items = matched.length ? matched : know;
        return { mode: "knowledge", query, items: withSources(items), note: items.length ? `知情记录 ${items.length} 条` : "没有找到人物认知记录" };
    }
    // 4) 默认：FTS5 + 结构化检索
    const items = searchMemory(db, projectId, { query, limit: 30 });
    return { mode: "search", query, items: withSources(items), note: `找到 ${items.length} 条相关记忆` };
}

/* ───────────── 页面聚合查询 ───────────── */

function isOpenForeshadow(it) {
    const st = it.value && typeof it.value === "object" ? String(it.value.status || it.value.状态 || "planted") : "planted";
    return !["resolved", "abandoned", "closed", "回收", "废弃"].includes(st);
}

export function memoryOverview(db, projectId) {
    const items = db.prepare("SELECT * FROM novel_memory_items WHERE project_id = ? AND status != 'rejected'").all(projectId).map(rowToItem);
    const active = items.filter((x) => x.status === "active");
    const subjects = new Set();
    for (const it of items) {
        if (["character", "character_state", "character_knowledge"].includes(it.type) && it.subject_id) subjects.add(it.subject_id);
    }
    const pendingProposals = db.prepare("SELECT COUNT(*) AS n FROM novel_memory_proposals WHERE project_id = ? AND review_status = 'pending'").get(projectId).n;
    const openConflicts = db.prepare("SELECT COUNT(*) AS n FROM novel_memory_conflicts WHERE project_id = ? AND status = 'open'").get(projectId).n;
    const jobs = db.prepare("SELECT * FROM novel_memory_jobs WHERE project_id = ? ORDER BY created_at DESC LIMIT 20").all(projectId).map(rowToJob);
    const jobCounts = { queued: 0, running: 0, done: 0, failed: 0, cancelled: 0 };
    for (const jb of jobs) if (jobCounts[jb.status] !== undefined) jobCounts[jb.status]++;
    return {
        total: items.length,
        active: active.length,
        characters: subjects.size,
        events: active.filter((x) => x.type === "event").length,
        world_rules: active.filter((x) => x.type === "world_rule").length,
        locations: active.filter((x) => x.type === "location").length,
        items: active.filter((x) => x.type === "item").length,
        relations: active.filter((x) => x.type === "character_relationship").length,
        foreshadowing_total: active.filter((x) => x.type === "foreshadowing").length,
        open_foreshadowing: active.filter((x) => x.type === "foreshadowing" && isOpenForeshadow(x)).length,
        pending_proposals: pendingProposals,
        pending_items: items.filter((x) => x.status === "pending" || x.status === "uncertain").length,
        stale_items: items.filter((x) => x.status === "stale").length,
        open_conflicts: openConflicts,
        last_job: jobs[0] || null,
        job_counts: jobCounts,
        types: items.reduce((acc, x) => { acc[x.type] = (acc[x.type] || 0) + 1; return acc; }, {}),
    };
}

export function memoryCharacters(db, projectId) {
    const profileChars = ns.listCharacters(db, projectId);
    const items = db.prepare("SELECT * FROM novel_memory_items WHERE project_id = ? AND status != 'rejected' AND type IN ('character','character_state','character_relationship','character_knowledge') ORDER BY source_chapter_no, created_at")
        .all(projectId).map(rowToItem);
    const relations = listMemoryRelations(db, projectId);
    const names = new Map();
    for (const c of profileChars) names.set(c.name, { name: c.name, profile_id: c.id, role: c.role || null, profile: c.profile || {} });
    for (const it of items) if (it.subject_id && !names.has(it.subject_id)) names.set(it.subject_id, { name: it.subject_id, profile_id: null, role: null, profile: {} });
    const chapters = new Map(ns.listChapters(db, projectId).map((c) => [c.id, c.chapter_no]));
    const out = [];
    for (const info of names.values()) {
        const mine = items.filter((it) => it.subject_id === info.name);
        const states = mine.filter((it) => it.type === "character_state" && it.status === "active");
        const current = new Map();
        for (const s of states) {
            const prev = current.get(s.predicate);
            if (!prev || (s.source_chapter_no || 0) >= (prev.source_chapter_no || 0)) current.set(s.predicate, s);
        }
        const history = mine.filter((it) => it.type === "character_state")
            .sort((a, b) => (a.source_chapter_no || 0) - (b.source_chapter_no || 0) || (a.created_at || 0) - (b.created_at || 0));
        const relOf = relations.filter((r) => r.source_entity_id === info.name || r.target_entity_id === info.name);
        const relItems = mine.filter((it) => it.type === "character_relationship");
        const knowledge = mine.filter((it) => it.type === "character_knowledge");
        const basic = mine.filter((it) => it.type === "character");
        const sources = new Set();
        for (const it of mine) if (it.source_chapter_no) sources.add(it.source_chapter_no);
        for (const r of [...relOf, ...relItems]) {
            const row = r.memory_id ? mine.find((x) => x.id === r.memory_id) : null;
            if (row?.source_chapter_no) sources.add(row.source_chapter_no);
        }
        out.push({
            name: info.name, role: info.role, profile: info.profile, profile_id: info.profile_id,
            basic: basic.map((x) => ({ id: x.id, predicate: x.predicate, value: x.value, status: x.status, chapter_no: x.source_chapter_no, evidence: x.evidence_text })),
            current_state: [...current.values()].map((x) => ({ id: x.id, predicate: x.predicate, value: x.value, chapter_no: x.source_chapter_no, story_time: x.story_time_start, evidence: x.evidence_text })),
            relations: [
                ...relOf.map((r) => ({ source: r.source_entity_id, relation: r.relation_type, target: r.target_entity_id, status: r.status })),
                ...relItems.filter((it) => !relOf.some((r) => r.source_memory_id === it.id)).map((it) => ({
                    source: it.subject_id, relation: it.predicate, target: (it.value && typeof it.value === "object" ? (it.value.target || it.value.对象) : null) || "相关", status: it.status,
                })),
            ],
            history: history.map((x) => ({ id: x.id, predicate: x.predicate, value: x.value, status: x.status, chapter_no: x.source_chapter_no, story_time: x.story_time_start, story_time_end: x.story_time_end, evidence: x.evidence_text })),
            knowledge: knowledge.map((x) => ({ id: x.id, value: x.value, chapter_no: x.source_chapter_no, evidence: x.evidence_text })),
            source_chapters: [...sources].sort((a, b) => a - b),
        });
    }
    return out;
}

export function memoryEvents(db, projectId) {
    const rows = db.prepare("SELECT * FROM novel_memory_items WHERE project_id = ? AND type = 'event' AND status != 'rejected'").all(projectId).map(rowToItem);
    const items = attachSources(db, rows).map((it) => {
        const val = it.value && typeof it.value === "object" ? it.value : {};
        const time = it.story_time_start || val.story_time || val.时间 || null;
        return {
            id: it.id, title: it.subject_id, detail: valueText(it.value), status: it.status,
            story_time: time, story_time_unknown: !time,
            chapter_no: it.source_chapter_no, source_chapter_no: it.source_chapter_no,
            evidence_text: it.evidence_text, sources: it.sources,
            participants: (() => {
                const p = val.participants ?? val.参与人物 ?? val.characters;
                return Array.isArray(p) ? p.map(String) : (typeof p === "string" && p ? [p] : []);
            })(),
            location: typeof (val.location ?? val.地点) === "string" ? (val.location ?? val.地点) : null,
            result: typeof (val.result ?? val.结果) === "string" ? (val.result ?? val.结果) : null,
            confidence: it.confidence, importance: it.importance,
        };
    });
    items.sort((a, b) => {
        if (a.story_time && b.story_time) return a.story_time.localeCompare(b.story_time) || (a.chapter_no || 0) - (b.chapter_no || 0);
        if (a.story_time) return -1;
        if (b.story_time) return 1;
        return (a.chapter_no || 0) - (b.chapter_no || 0);
    });
    return items;
}

export function memoryForeshadowing(db, projectId) {
    const rows = db.prepare("SELECT * FROM novel_memory_items WHERE project_id = ? AND type = 'foreshadowing' AND status != 'rejected'").all(projectId).map(rowToItem);
    return attachSources(db, rows).map((it) => {
        const val = it.value && typeof it.value === "object" ? it.value : {};
        const status = String(val.status || val.状态 || "planted");
        const chapters = [...new Set([it.source_chapter_no, ...it.sources.map((s) => {
            const ch = s.chapter_id ? ns.getChapter(db, s.chapter_id, projectId) : null;
            return ch?.chapter_no;
        })].filter((x) => x != null))].sort((a, b) => a - b);
        const open = isOpenForeshadow(it);
        return {
            id: it.id, title: it.subject_id, detail: val.note || val.说明 || valueText(it.value),
            status, status_label: status === "resolved" ? "已回收" : status === "abandoned" ? "已废弃" : status === "progressed" ? "推进中" : "已埋设",
            needs_payoff: open && it.status === "active",
            first_chapter_no: chapters[0] ?? it.source_chapter_no ?? null,
            related_chapters: chapters,
            item_status: it.status, importance: it.importance, evidence_text: it.evidence_text,
            sources: it.sources,
        };
    }).sort((a, b) => (a.first_chapter_no || 0) - (b.first_chapter_no || 0));
}

/* ───────────── 后台任务与提取服务 ───────────── */

export function createMemoryService({ db, ai, log = () => {}, emit = () => {}, autoRun = true }) {
    let closed = false;
    let running = false;
    let timer = null;

    const safeLog = (m) => { try { log(m); } catch { /* ignore */ } };
    const safeEmit = (novelId, payload) => { try { emit("memory.updated", novelId, payload); } catch { /* ignore */ } };

    function getJob(id) {
        const r = db.prepare("SELECT * FROM novel_memory_jobs WHERE id = ?").get(id);
        return r ? rowToJob(r) : null;
    }

    function insertJob(projectId, chapterId, versionId, jobType) {
        const at = now();
        const id = newId();
        db.prepare(`INSERT INTO novel_memory_jobs (id, project_id, chapter_id, chapter_version, job_type, status, retry_count, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, 'queued', 0, ?, ?)`)
            .run(id, projectId, chapterId, versionId, jobType, at, at);
        return getJob(id);
    }

    /** 入队提取/重建任务：同章节同版本同类型不重复建任务；已有未完成任务时复用它。 */
    function enqueueJob(projectId, chapterId, versionId, jobType = "extract", { force = false } = {}) {
        const active = db.prepare(`SELECT * FROM novel_memory_jobs WHERE project_id = ? AND chapter_id = ? AND chapter_version = ? AND job_type = ?
                AND status IN ('queued','running') ORDER BY created_at DESC LIMIT 1`).get(projectId, chapterId, versionId, jobType);
        if (active) return rowToJob(active);
        if (!force) {
            const done = db.prepare(`SELECT * FROM novel_memory_jobs WHERE project_id = ? AND chapter_id = ? AND chapter_version = ? AND job_type = ?
                    AND status = 'done' ORDER BY created_at DESC LIMIT 1`).get(projectId, chapterId, versionId, jobType);
            if (done) return rowToJob(done);
        }
        const job = insertJob(projectId, chapterId, versionId, jobType);
        schedule(40);
        return job;
    }

    /**
     * 章节保存后调用：与正文保存解耦（任何失败都不能抛出影响正文）。
     * - 取消旧版本的未完成任务；
     * - 把来源旧版本的记忆标为 stale（保留旧记录，不删除）；
     * - 创建 extract（首次）或 rebuild（改稿）任务。
     */
    function onVersionSaved(projectId, chapterId, versionId) {
        try {
            const chapter = ns.getChapter(db, chapterId, projectId);
            if (!chapter) return null;
            const hadOld = !!db.prepare("SELECT 1 FROM novel_memory_items WHERE project_id = ? AND source_chapter_id = ? AND (source_version IS NULL OR source_version != ?) AND status != 'rejected' LIMIT 1")
                .get(projectId, chapterId, versionId);
            withDeltaCtx({ projectId, chapterId, versionId }, () => tx(db, () => {
                db.prepare(`UPDATE novel_memory_jobs SET status = 'cancelled', error_message = '章节已有新版本，旧版本任务作废', updated_at = ?, completed_at = ?
                    WHERE project_id = ? AND chapter_id = ? AND chapter_version != ? AND status IN ('queued','running')`)
                    .run(now(), now(), projectId, chapterId, versionId);
                if (hadOld) {
                    const affected = db.prepare(`SELECT * FROM novel_memory_items
                        WHERE project_id = ? AND source_chapter_id = ? AND status IN ('active','pending','uncertain')
                          AND (source_version IS NULL OR source_version != ?)`).all(projectId, chapterId, versionId).map(rowToItem);
                    db.prepare(`UPDATE novel_memory_items SET pre_stale_status = status, status = 'stale', updated_at = ?
                        WHERE project_id = ? AND source_chapter_id = ? AND status IN ('active','pending','uncertain')
                          AND (source_version IS NULL OR source_version != ?)`)
                        .run(now(), projectId, chapterId, versionId);
                    for (const it of affected) {
                        const fresh = getMemoryItem(db, projectId, it.id);
                        if (fresh) recordDelta(db, projectId, "item", "upsert", fresh.id, serializeItemForDelta(fresh));
                    }
                }
            }));
            const job = enqueueJob(projectId, chapterId, versionId, hadOld ? "rebuild" : "extract");
            safeEmit(projectId, { chapter_id: chapterId, version_id: versionId, job_id: job.id, job_type: job.job_type });
            return job;
        } catch (e) {
            safeLog(`[novel-memory] 入队提取任务失败（不影响正文保存）: ${e.message}`);
            return null;
        }
    }

    async function runJob(job) {
        const at = now();
        try {
            db.prepare("UPDATE novel_memory_jobs SET status = 'running', updated_at = ? WHERE id = ?").run(at, job.id);
            const projectId = job.project_id;
            const chapter = ns.getChapter(db, job.chapter_id, projectId);
            if (!chapter) throw new Error("章节不存在");
            const version = ns.getVersion(db, job.chapter_version, projectId);
            if (!version) throw new Error("章节版本不存在");
            // 新版本任务不能被旧版本迟到的结果覆盖：开始前校验
            if (chapter.current_version_id !== job.chapter_version) {
                markCancelled(job.id, "章节已有新版本，旧版本任务作废");
                return;
            }
            const content = version.content || "";
            const chunks = splitExtractionChunks(content);
            let parsed;
            try {
                if (chunks.length <= 1) {
                    const raw = await ai({
                        task: "organize", novelId: projectId, outputConstraint: "按任务要求输出结构化提取结果，不编造正文没有的事实。",
                        prompt: buildExtractionPrompt(chapter, content),
                        maxChars: 20000,
                    });
                    parsed = parseExtraction(raw);
                } else {
                    // 长章节：逐块提取。任意一块失败整轮抛错走安全重试，绝不把部分结果当完整成功入库。
                    const parts = [];
                    for (const chunk of chunks) {
                        let raw;
                        try {
                            raw = await ai({
                                task: "organize", novelId: projectId, outputConstraint: "按任务要求输出结构化提取结果，不编造正文没有的事实。",
                            prompt: buildExtractionPrompt(chapter, chunk.text, { chunk }),
                                maxChars: 20000,
                            });
                        } catch (e) {
                            throw new Error(`第 ${chunk.index + 1}/${chunk.total} 块提取失败: ${e.message || String(e)}`);
                        }
                        if (closed) return;
                        const mid = ns.getChapter(db, job.chapter_id, projectId);
                        if (!mid || mid.current_version_id !== job.chapter_version) {
                            markCancelled(job.id, "提取期间章节已更新，旧版本结果已丢弃");
                            return;
                        }
                        try {
                            parts.push(parseExtraction(raw));
                        } catch (e) {
                            throw new Error(`第 ${chunk.index + 1}/${chunk.total} 块结果无法解析: ${e.message || String(e)}`);
                        }
                    }
                    parsed = mergeExtractions(parts);
                }
            } catch (e) {
                throw new Error(`AI 提取失败: ${e.message || String(e)}`);
            }
            if (closed) return;
            // AI 调用期间可能已保存新版本：再次校验，丢弃迟到结果
            const fresh = ns.getChapter(db, job.chapter_id, projectId);
            if (!fresh || fresh.current_version_id !== job.chapter_version) {
                markCancelled(job.id, "提取期间章节已更新，旧版本结果已丢弃");
                return;
            }
            if (chunks.length > 1) parsed.chunk_count = chunks.length;
            let stats;
            try {
                stats = tx(db, () => {
                    const again = ns.getChapter(db, job.chapter_id, projectId);
                    if (!again || again.current_version_id !== job.chapter_version) {
                        const err = new Error("__STALE_VERSION__");
                        err.stale = true;
                        throw err;
                    }
                    return applyExtraction(db, projectId, again, job.chapter_version, version.content || "", parsed, { jobType: job.job_type });
                });
            } catch (e) {
                if (e.stale) { markCancelled(job.id, "提取期间章节已更新，旧版本结果已丢弃"); return; }
                throw e;
            }
            db.prepare("UPDATE novel_memory_jobs SET status = 'done', result_json = ?, error_message = NULL, updated_at = ?, completed_at = ? WHERE id = ?")
                .run(j(JSON.parse(JSON.stringify(stats))), now(), now(), job.id);
            safeEmit(projectId, {
                chapter_id: job.chapter_id, version_id: job.chapter_version, job_id: job.id,
                created: stats.created, pending: stats.pending, conflicts: stats.conflicts,
            });
        } catch (e) {
            if (closed) return;
            const msg = e.message || String(e);
            const retry = (job.retry_count || 0) + 1;
            try {
                if (retry <= MEMORY_MAX_RETRIES) {
                    db.prepare("UPDATE novel_memory_jobs SET status = 'queued', retry_count = ?, error_message = ?, updated_at = ? WHERE id = ?")
                        .run(retry, msg, now(), job.id);
                    schedule(200);
                } else {
                    db.prepare("UPDATE novel_memory_jobs SET status = 'failed', retry_count = ?, error_message = ?, updated_at = ?, completed_at = ? WHERE id = ?")
                        .run(retry - 1, msg, now(), now(), job.id);
                }
            } catch { /* 数据库可能已关闭 */ }
            safeLog(`[novel-memory] 记忆任务失败 ${job.id} (${msg})`);
        }
    }

    function markCancelled(jobId, msg) {
        try {
            db.prepare("UPDATE novel_memory_jobs SET status = 'cancelled', error_message = ?, updated_at = ?, completed_at = ? WHERE id = ?")
                .run(msg, now(), now(), jobId);
        } catch { /* ignore */ }
    }

    /** 顺序处理队列里的任务；同一轮 drain 不重复处理刚重试回队列的同一任务。 */
    async function drain() {
        if (running || closed) return;
        running = true;
        try {
            const seen = new Set();
            while (!closed) {
                const rows = db.prepare("SELECT * FROM novel_memory_jobs WHERE status = 'queued' ORDER BY created_at ASC LIMIT 50").all();
                const next = rows.find((r) => !seen.has(r.id));
                if (!next) break;
                seen.add(next.id);
                await runJob(rowToJob(next));
                if (closed) break;
            }
        } catch (e) {
            safeLog(`[novel-memory] 队列处理异常: ${e.message}`);
        } finally {
            running = false;
        }
        // 还有新入队但本轮没处理的任务（例如刚重试的），交给定时器下一轮
        try {
            const still = db.prepare("SELECT 1 FROM novel_memory_jobs WHERE status = 'queued' LIMIT 1").get();
            if (still && !closed) schedule(120);
        } catch { /* ignore */ }
    }

    function schedule(delay = 50) {
        if (closed || !autoRun) return;
        if (timer) return;
        timer = setTimeout(() => {
            timer = null;
            drain().catch((e) => safeLog(`[novel-memory] drain 异常: ${e.message}`));
        }, delay);
        if (typeof timer.unref === "function") timer.unref();
    }

    function close() {
        closed = true;
        if (timer) { clearTimeout(timer); timer = null; }
    }

    /** 同步等队列清空（测试/脚本用）：反复 drain 直到没有 queued 任务。 */
    async function drainAll(maxRounds = 20) {
        for (let i = 0; i < maxRounds; i++) {
            const q = db.prepare("SELECT COUNT(*) AS n FROM novel_memory_jobs WHERE status = 'queued'").get().n;
            if (!q) break;
            await drain();
        }
        return db.prepare("SELECT * FROM novel_memory_jobs ORDER BY created_at").all().map(rowToJob);
    }

    function listJobs(projectId, { chapterId = null, limit = 100 } = {}) {
        const where = ["project_id = ?"];
        const args = [projectId];
        if (chapterId) { where.push("chapter_id = ?"); args.push(chapterId); }
        return db.prepare(`SELECT * FROM novel_memory_jobs WHERE ${where.join(" AND ")} ORDER BY created_at DESC LIMIT ?`)
            .all(...args, Math.min(500, limit)).map(rowToJob);
    }

    function retryJob(projectId, jobId) {
        const r = db.prepare("SELECT * FROM novel_memory_jobs WHERE id = ? AND project_id = ?").get(jobId, projectId);
        if (!r) throw Object.assign(new Error("记忆任务不存在"), { status: 404 });
        if (["done", "running", "queued"].includes(r.status)) throw Object.assign(new Error("任务正在进行或已完成，无需重试"), { status: 409 });
        db.prepare("UPDATE novel_memory_jobs SET status = 'queued', retry_count = 0, error_message = NULL, completed_at = NULL, updated_at = ? WHERE id = ?")
            .run(now(), jobId);
        schedule(30);
        return getJob(jobId);
    }

    function rebuild(projectId, { chapterId = null, force = true } = {}) {
        const chapters = chapterId
            ? [ns.getChapter(db, chapterId, projectId)].filter(Boolean)
            : ns.listChapters(db, projectId).filter((c) => c.current_version_id);
        if (chapterId && !chapters.length) throw Object.assign(new Error("章节不存在"), { status: 404 });
        const jobs = [];
        for (const ch of chapters) {
            if (!ch.current_version_id) continue;
            // 重新核对时保持旧记忆不变，仅入队 rebuild；新版本保存时的 stale 标记已经做过
            jobs.push(enqueueJob(projectId, ch.id, ch.current_version_id, "rebuild", { force }));
        }
        return jobs;
    }

    function snapshots(projectId, limit = 20) {
        return db.prepare("SELECT * FROM novel_memory_snapshots WHERE project_id = ? ORDER BY created_at DESC LIMIT ?")
            .all(projectId, Math.min(100, limit)).map((r) => ({
                id: r.id, project_id: r.project_id, chapter_id: r.chapter_id, chapter_version: r.chapter_version,
                snapshot: uj(r.snapshot_json, {}), created_at: r.created_at,
            }));
    }

    return {
        onVersionSaved, enqueueJob, drain, drainAll, listJobs, retryJob, rebuild, snapshots, close,
        getJob: (id) => getJob(id),
    };
}
