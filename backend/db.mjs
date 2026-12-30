/**
 * MyClaw 统一消息服务 —— 存储层（Node 24 内置 node:sqlite，零依赖）
 *
 * 设计要点：
 * - messages.seq 是全局自增游标，App 用 after_seq 做增量同步与去重。
 * - 消息、通知事件、outbox 事件在同一个事务里落盘（Outbox Pattern），
 *   避免「消息写成功但推送事件丢了」。
 * - 现有 chat-history.md / turns.jsonl 照旧生成，本库不接管她的大脑。
 */
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export const SCHEMA_VERSION = 10;

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS schema_meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS devices (
    id             TEXT PRIMARY KEY,
    user_id        TEXT NOT NULL,
    device_name    TEXT NOT NULL,
    device_model   TEXT,
    platform       TEXT,
    push_provider  TEXT,
    push_token     TEXT,
    last_active_at INTEGER,
    created_at     INTEGER NOT NULL,
    revoked_at     INTEGER
);

CREATE TABLE IF NOT EXISTS auth_tokens (
    id         TEXT PRIMARY KEY,
    device_id  TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    kind       TEXT NOT NULL,               -- access | refresh
    token_hash TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_auth_tokens_hash ON auth_tokens(token_hash);
CREATE INDEX IF NOT EXISTS idx_auth_tokens_device ON auth_tokens(device_id);

CREATE TABLE IF NOT EXISTS conversations (
    id         TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL,
    agent_id   TEXT NOT NULL,
    title      TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS messages (
    seq             INTEGER PRIMARY KEY AUTOINCREMENT,
    id              TEXT NOT NULL UNIQUE,
    conversation_id TEXT NOT NULL REFERENCES conversations(id),
    agent_id        TEXT NOT NULL,
    sender          TEXT NOT NULL,          -- user | agent | system
    message_type    TEXT NOT NULL,          -- text | image | file | notice
    content         TEXT NOT NULL,
    metadata        TEXT,                   -- JSON
    client_msg_id   TEXT,                   -- App 端幂等键
    status          TEXT NOT NULL DEFAULT 'accepted', -- pending | accepted | failed（用户消息）
    created_at      INTEGER NOT NULL,
    read_at         INTEGER
);
CREATE INDEX IF NOT EXISTS idx_messages_conv_seq ON messages(conversation_id, seq);
CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_client ON messages(conversation_id, client_msg_id)
    WHERE client_msg_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS tasks (
    id              TEXT PRIMARY KEY,
    user_id         TEXT NOT NULL DEFAULT 'owner',
    agent_id        TEXT NOT NULL,
    conversation_id TEXT,
    title           TEXT NOT NULL,
    status          TEXT NOT NULL,          -- queued | running | done | failed | cancelled
    progress        INTEGER,
    steps           INTEGER NOT NULL DEFAULT 0,
    result          TEXT,
    error           TEXT,
    created_at      INTEGER NOT NULL,
    updated_at      INTEGER NOT NULL,
    finished_at     INTEGER
);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status, created_at);

CREATE TABLE IF NOT EXISTS task_events (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    seq     INTEGER NOT NULL,
    kind    TEXT NOT NULL,                  -- tool | status | log
    payload TEXT,
    at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_task_events_task ON task_events(task_id, seq);

CREATE TABLE IF NOT EXISTS notification_events (
    id           TEXT PRIMARY KEY,
    message_id   TEXT,
    device_id    TEXT,
    priority     TEXT NOT NULL,             -- LOW | NORMAL | HIGH | URGENT
    category     TEXT NOT NULL,             -- agent_message | task_done | task_error | confirm | reminder
    status       TEXT NOT NULL,             -- pending | sent | failed | skipped
    attempts     INTEGER NOT NULL DEFAULT 0,
    last_error   TEXT,
    sent_at      INTEGER,
    delivered_at INTEGER,
    clicked_at   INTEGER,
    created_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notif_status ON notification_events(status, created_at);

CREATE TABLE IF NOT EXISTS outbox_events (
    id              TEXT PRIMARY KEY,
    event_type      TEXT NOT NULL,          -- notification | message
    payload         TEXT NOT NULL,
    status          TEXT NOT NULL,          -- pending | done | failed
    attempts        INTEGER NOT NULL DEFAULT 0,
    next_attempt_at INTEGER NOT NULL,
    last_error      TEXT,
    created_at      INTEGER NOT NULL,
    updated_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_outbox_pending ON outbox_events(status, next_attempt_at);

CREATE TABLE IF NOT EXISTS audit_log (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    at        INTEGER NOT NULL,
    device_id TEXT,
    action    TEXT NOT NULL,
    detail    TEXT
);

CREATE TABLE IF NOT EXISTS login_attempts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ip TEXT NOT NULL,
    at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_login_attempts_ip ON login_attempts(ip, at);

-- 大脑配置：CLI 档案 / OpenAI 兼容供应商 / 当前选择。
-- value 一律存 JSON；API Key 不加密（本机单用户库），接口只回尾号与 has_key。
CREATE TABLE IF NOT EXISTS settings (
    key        TEXT PRIMARY KEY,
    value      TEXT NOT NULL,
    updated_at INTEGER NOT NULL
);

-- ============ Novel Studio（schema v3，本地优先；全部 IF NOT EXISTS，不重建不清空） ============
-- 小说项目。status: draft | writing | paused | completed | archived。软删用 archived_at。
CREATE TABLE IF NOT EXISTS novels (
    id            TEXT PRIMARY KEY,
    user_id       TEXT NOT NULL DEFAULT 'owner',
    title         TEXT NOT NULL,
    genre         TEXT,
    summary       TEXT,
    cover_path    TEXT,
    status        TEXT NOT NULL DEFAULT 'draft',
    literary_profile TEXT,
    created_at    INTEGER NOT NULL,
    updated_at    INTEGER NOT NULL,
    archived_at   INTEGER
);
CREATE INDEX IF NOT EXISTS idx_novels_user ON novels(user_id, updated_at);

-- 企划/bible。每部小说多版本，content 存整份结构化 JSON。is_current 标记当前生效版本。
CREATE TABLE IF NOT EXISTS novel_bibles (
    id           TEXT PRIMARY KEY,
    novel_id     TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
    version_no   INTEGER NOT NULL,
    content      TEXT NOT NULL,
    change_note  TEXT,
    source       TEXT NOT NULL DEFAULT 'user',   -- user | ai
    is_current   INTEGER NOT NULL DEFAULT 0,
    created_at   INTEGER NOT NULL,
    UNIQUE(novel_id, version_no)
);
CREATE INDEX IF NOT EXISTS idx_bibles_novel ON novel_bibles(novel_id, version_no);

-- 人物档案 + 关系
CREATE TABLE IF NOT EXISTS novel_characters (
    id           TEXT PRIMARY KEY,
    novel_id     TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
    name         TEXT NOT NULL,
    role         TEXT,                            -- protagonist | supporting | antagonist | minor
    profile      TEXT NOT NULL DEFAULT '{}',      -- JSON：性格/外貌/背景/目标/口头禅…
    sort_order   INTEGER NOT NULL DEFAULT 0,
    created_at   INTEGER NOT NULL,
    updated_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chars_novel ON novel_characters(novel_id, sort_order);
CREATE TABLE IF NOT EXISTS novel_character_relations (
    id           TEXT PRIMARY KEY,
    novel_id     TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
    from_id      TEXT NOT NULL REFERENCES novel_characters(id) ON DELETE CASCADE,
    to_id        TEXT NOT NULL REFERENCES novel_characters(id) ON DELETE CASCADE,
    relation     TEXT NOT NULL,
    note         TEXT,
    created_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rel_novel ON novel_character_relations(novel_id);

-- 大纲：分卷(volume) + 章节大纲(chapter)，用 parent_id 组织层级
CREATE TABLE IF NOT EXISTS novel_outlines (
    id           TEXT PRIMARY KEY,
    novel_id     TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
    kind         TEXT NOT NULL,                   -- volume | chapter
    parent_id    TEXT,
    title        TEXT NOT NULL,
    content      TEXT,
    sort_order   INTEGER NOT NULL DEFAULT 0,
    created_at   INTEGER NOT NULL,
    updated_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_outlines_novel ON novel_outlines(novel_id, kind, sort_order);

-- 章节。status: outline | writing | review | revising | approved | archived
CREATE TABLE IF NOT EXISTS novel_chapters (
    id              TEXT PRIMARY KEY,
    novel_id        TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
    chapter_no      INTEGER NOT NULL,
    title           TEXT,
    outline         TEXT,
    status          TEXT NOT NULL DEFAULT 'outline',
    current_version_id TEXT,
    word_count      INTEGER NOT NULL DEFAULT 0,
    created_at      INTEGER NOT NULL,
    updated_at      INTEGER NOT NULL,
    archived_at     INTEGER,
    UNIQUE(novel_id, chapter_no)
);
CREATE INDEX IF NOT EXISTS idx_chapters_novel ON novel_chapters(novel_id, chapter_no);

-- 正文版本链。每次写作/润色/编辑/恢复都生成新版本，绝不覆盖唯一原稿。
CREATE TABLE IF NOT EXISTS novel_versions (
    id              TEXT PRIMARY KEY,
    novel_id        TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
    chapter_id      TEXT NOT NULL REFERENCES novel_chapters(id) ON DELETE CASCADE,
    version_no      INTEGER NOT NULL,
    parent_version_id TEXT,
    source          TEXT NOT NULL,               -- ai_initial | ai_local | ai_polish | ai_restructure | user_edit | restore
    reason          TEXT,
    content         TEXT NOT NULL,
    summary         TEXT,                        -- 本章摘要（AI 生成）
    word_count      INTEGER NOT NULL DEFAULT 0,
    change_note     TEXT,                        -- 新设定候选/新伏笔/连贯性结果（JSON）
    annotation_id   TEXT,
    task_id         TEXT,
    created_at      INTEGER NOT NULL,
    UNIQUE(chapter_id, version_no)
);
CREATE INDEX IF NOT EXISTS idx_versions_chapter ON novel_versions(chapter_id, version_no);

-- 批注：稳定文本锚点，不单靠 offset（offset 会漂移）
CREATE TABLE IF NOT EXISTS novel_annotations (
    id              TEXT PRIMARY KEY,
    novel_id        TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
    chapter_id      TEXT NOT NULL REFERENCES novel_chapters(id) ON DELETE CASCADE,
    target_version_id TEXT,
    quote           TEXT NOT NULL,               -- 原文片段
    anchor_before   TEXT,                        -- 前文锚点
    anchor_after    TEXT,                        -- 后文锚点
    paragraph_index INTEGER,                     -- 段落序号（辅助锚点）
    selection_start INTEGER,                     -- 在目标版本正文中的起止位置（字符偏移，可为空兼容旧批注）
    selection_end   INTEGER,
    opinion         TEXT NOT NULL,               -- 用户意见/修改要求
    mode            TEXT NOT NULL DEFAULT 'local', -- local | polish | restructure | custom
    status          TEXT NOT NULL DEFAULT 'open', -- open | applying | applied | rejected | failed
    ai_result       TEXT,
    revision_task_id TEXT,
    created_at      INTEGER NOT NULL,
    updated_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_anno_chapter ON novel_annotations(chapter_id, status);

-- 修改任务（可恢复状态）
CREATE TABLE IF NOT EXISTS novel_revision_tasks (
    id              TEXT PRIMARY KEY,
    novel_id        TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
    chapter_id      TEXT NOT NULL REFERENCES novel_chapters(id) ON DELETE CASCADE,
    annotation_id   TEXT,
    mode            TEXT NOT NULL,
    status          TEXT NOT NULL,               -- queued | running | done | failed | cancelled
    progress        INTEGER,
    error           TEXT,
    result_version_id TEXT,
    created_at      INTEGER NOT NULL,
    updated_at      INTEGER NOT NULL,
    finished_at     INTEGER
);
CREATE INDEX IF NOT EXISTS idx_revtask_novel ON novel_revision_tasks(novel_id, status);

-- 小说专属 Skill（复用 agentapi 扫描，这里是安装/启用状态与来源追溯）
CREATE TABLE IF NOT EXISTS novel_skills (
    id              TEXT PRIMARY KEY,
    novel_id        TEXT,                        -- NULL=全局
    name            TEXT NOT NULL,
    version         TEXT,
    description     TEXT,
    source          TEXT,                        -- builtin | local | third_party
    source_path     TEXT,
    manifest        TEXT,                        -- JSON
    enabled         INTEGER NOT NULL DEFAULT 1,
    permission      TEXT NOT NULL DEFAULT 'text', -- text | executable（需批准）
    approved        INTEGER NOT NULL DEFAULT 0,
    installed_at    INTEGER NOT NULL,
    UNIQUE(novel_id, name)
);

-- 研究中心：资料来源与授权状态
CREATE TABLE IF NOT EXISTS novel_research_sources (
    id              TEXT PRIMARY KEY,
    novel_id        TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
    name            TEXT NOT NULL,
    author          TEXT,
    source_url      TEXT,
    license_status  TEXT NOT NULL DEFAULT 'unknown', -- public_domain | licensed | user_provided | fair_use | unknown
    rights_note     TEXT,
    legal_confirmed INTEGER NOT NULL DEFAULT 0,  -- 授权不明时，用户是否已明确确认合法使用
    findings        TEXT,                        -- 结构化技法卡 JSON（不复制原文）
    created_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_research_novel ON novel_research_sources(novel_id);

-- 技法卡库
CREATE TABLE IF NOT EXISTS novel_techniques (
    id              TEXT PRIMARY KEY,
    novel_id        TEXT,
    source_id       TEXT REFERENCES novel_research_sources(id) ON DELETE SET NULL,
    title           TEXT NOT NULL,
    category        TEXT,
    content         TEXT NOT NULL,
    applicable      TEXT,
    created_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tech_novel ON novel_techniques(novel_id);

-- 学习日志：四类知识 A偏好 B作品专属 C章节临时 D通用经验
CREATE TABLE IF NOT EXISTS novel_feedback (
    id              TEXT PRIMARY KEY,
    novel_id        TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
    chapter_id      TEXT,
    kind            TEXT NOT NULL,               -- accepted | rejected | manual_edit | rating
    content         TEXT,
    created_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_feedback_novel ON novel_feedback(novel_id, created_at);
CREATE TABLE IF NOT EXISTS novel_learning_logs (
    id              TEXT PRIMARY KEY,
    novel_id        TEXT,
    category        TEXT NOT NULL,               -- preference | work_specific | chapter_temp | general
    status          TEXT NOT NULL DEFAULT 'candidate', -- candidate | approved | applied | rejected
    content         TEXT NOT NULL,
    audit           TEXT,                        -- JSON：来源/依据/回滚信息
    created_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_learning_novel ON novel_learning_logs(novel_id, category);

-- Phase 2：连贯性检查报告（只报告，不改正文）
CREATE TABLE IF NOT EXISTS novel_consistency_reports (
    id              TEXT PRIMARY KEY,
    novel_id        TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
    chapter_id      TEXT,
    scope           TEXT NOT NULL DEFAULT 'novel',  -- novel | chapter
    items           TEXT NOT NULL,                  -- JSON 数组：{level,category,location,description,suggestion}
    summary         TEXT,
    created_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_creports_novel ON novel_consistency_reports(novel_id, created_at);

-- v9：连贯性检查/修订后台任务（进度可轮询）
CREATE TABLE IF NOT EXISTS novel_consistency_jobs (
    id              TEXT PRIMARY KEY,
    novel_id        TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
    kind            TEXT NOT NULL DEFAULT 'check',   -- check | fix
    chapter_id      TEXT,
    report_id       TEXT,
    status          TEXT NOT NULL DEFAULT 'queued',  -- queued | running | done | failed
    stage           TEXT,
    progress        INTEGER NOT NULL DEFAULT 0,
    message         TEXT,
    error           TEXT,
    result          TEXT,                            -- JSON：修订结果/跳过原因等
    created_at      INTEGER NOT NULL,
    updated_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cjobs_novel ON novel_consistency_jobs(novel_id, created_at);

-- Phase 2：伏笔追踪
CREATE TABLE IF NOT EXISTS novel_foreshadows (
    id              TEXT PRIMARY KEY,
    novel_id        TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
    chapter_id      TEXT,
    title           TEXT NOT NULL,
    detail          TEXT,
    status          TEXT NOT NULL DEFAULT 'open',   -- open | resolved | abandoned
    target_chapter_no INTEGER,
    created_at      INTEGER NOT NULL,
    updated_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_foreshadows_novel ON novel_foreshadows(novel_id, status);

-- Phase 2：时间线事件
CREATE TABLE IF NOT EXISTS novel_timeline_events (
    id              TEXT PRIMARY KEY,
    novel_id        TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
    chapter_id      TEXT,
    chapter_no      INTEGER,
    event_time      TEXT,
    title           TEXT NOT NULL,
    detail          TEXT,
    created_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_timeline_novel ON novel_timeline_events(novel_id, chapter_no);

-- 小说事件（WS 广播用的领域事件留痕）
CREATE TABLE IF NOT EXISTS novel_events (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    novel_id        TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
    event_type      TEXT NOT NULL,
    payload         TEXT,
    created_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_nevents_novel ON novel_events(novel_id, id);

-- Phase 4：写作质量评估 / Skill 自动测试 / 多模型对比 / Dreaming 整理 / 长期成长快照
CREATE TABLE IF NOT EXISTS novel_quality_reports (
    id              TEXT PRIMARY KEY,
    novel_id        TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
    chapter_id      TEXT NOT NULL REFERENCES novel_chapters(id) ON DELETE CASCADE,
    version_id      TEXT,
    overall         INTEGER NOT NULL,
    dimensions      TEXT,
    metrics         TEXT,
    issues          TEXT,
    suggestions     TEXT,
    mode            TEXT NOT NULL DEFAULT 'local',
    created_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_qreports_novel ON novel_quality_reports(novel_id, created_at);

CREATE TABLE IF NOT EXISTS novel_skill_test_runs (
    id              TEXT PRIMARY KEY,
    skill_name      TEXT NOT NULL,
    passed          INTEGER NOT NULL DEFAULT 0,
    score           INTEGER NOT NULL DEFAULT 0,
    checks          TEXT,
    created_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_skilltests_name ON novel_skill_test_runs(skill_name, created_at);

CREATE TABLE IF NOT EXISTS novel_model_comparisons (
    id              TEXT PRIMARY KEY,
    novel_id        TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
    chapter_id      TEXT,
    prompt          TEXT NOT NULL,
    note            TEXT,
    created_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_compare_novel ON novel_model_comparisons(novel_id, created_at);

CREATE TABLE IF NOT EXISTS novel_model_comparison_items (
    id              TEXT PRIMARY KEY,
    comparison_id   TEXT NOT NULL REFERENCES novel_model_comparisons(id) ON DELETE CASCADE,
    model           TEXT NOT NULL,
    ok              INTEGER NOT NULL DEFAULT 0,
    content         TEXT,
    metrics         TEXT,
    error           TEXT,
    created_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_compare_items ON novel_model_comparison_items(comparison_id);

CREATE TABLE IF NOT EXISTS novel_dreaming_logs (
    id              TEXT PRIMARY KEY,
    novel_id        TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
    mode            TEXT NOT NULL DEFAULT 'local',
    summary         TEXT,
    suggestions     TEXT,
    stats           TEXT,
    created_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_dreaming_novel ON novel_dreaming_logs(novel_id, created_at);

CREATE TABLE IF NOT EXISTS novel_growth_snapshots (
    id              TEXT PRIMARY KEY,
    novel_id        TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
    stats           TEXT,
    created_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_growth_novel ON novel_growth_snapshots(novel_id, created_at);

-- Phase 5（长篇记忆系统）：独立于模型的结构化小说记忆，全部可追溯到章节版本与原文证据
CREATE TABLE IF NOT EXISTS novel_memory_items (
    id                TEXT PRIMARY KEY,
    project_id        TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
    type              TEXT NOT NULL,              -- character | character_state | character_relationship | event | world_rule | location | item | faction | foreshadowing | chapter_summary | character_knowledge
    subject_id        TEXT,
    predicate         TEXT,
    value_json        TEXT NOT NULL,
    status            TEXT NOT NULL DEFAULT 'pending', -- active | pending | uncertain | superseded | invalidated | stale | rejected
    confidence        REAL NOT NULL DEFAULT 0.5,
    importance        INTEGER NOT NULL DEFAULT 3,
    source_chapter_id TEXT,
    source_version    TEXT,
    source_chapter_no INTEGER,
    evidence_text     TEXT,
    story_time_start  TEXT,
    story_time_end    TEXT,
    dedupe_key        TEXT,
    pre_stale_status  TEXT,
    created_at        INTEGER NOT NULL,
    updated_at        INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mem_items_project ON novel_memory_items(project_id, type, status);
CREATE INDEX IF NOT EXISTS idx_mem_items_subject ON novel_memory_items(project_id, subject_id, type);
CREATE INDEX IF NOT EXISTS idx_mem_items_chapter ON novel_memory_items(project_id, source_chapter_id, source_version);
CREATE UNIQUE INDEX IF NOT EXISTS idx_mem_items_dedupe ON novel_memory_items(project_id, dedupe_key) WHERE dedupe_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS novel_memory_sources (
    id              TEXT PRIMARY KEY,
    memory_id       TEXT NOT NULL REFERENCES novel_memory_items(id) ON DELETE CASCADE,
    project_id      TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
    chapter_id      TEXT,
    chapter_version TEXT,
    evidence_text   TEXT,
    evidence_start  INTEGER,
    evidence_end    INTEGER,
    created_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mem_sources_memory ON novel_memory_sources(memory_id);
CREATE INDEX IF NOT EXISTS idx_mem_sources_project ON novel_memory_sources(project_id, chapter_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_mem_sources_unique ON novel_memory_sources(memory_id, chapter_id, chapter_version);

CREATE TABLE IF NOT EXISTS novel_memory_relations (
    id                TEXT PRIMARY KEY,
    project_id        TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
    source_entity_id  TEXT NOT NULL,
    relation_type     TEXT NOT NULL,
    target_entity_id  TEXT NOT NULL,
    source_memory_id  TEXT REFERENCES novel_memory_items(id) ON DELETE SET NULL,
    status            TEXT NOT NULL DEFAULT 'active', -- active | superseded | invalidated | stale
    created_at        INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mem_rel_project ON novel_memory_relations(project_id, source_entity_id, status);

CREATE TABLE IF NOT EXISTS novel_memory_proposals (
    id                  TEXT PRIMARY KEY,
    project_id          TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
    operation           TEXT NOT NULL,             -- create | update | supersede | invalidate
    target_memory_id    TEXT,
    proposed_data_json  TEXT NOT NULL,
    source_chapter_id   TEXT,
    source_version      TEXT,
    risk_level          TEXT NOT NULL DEFAULT 'medium', -- low | medium | high
    review_status       TEXT NOT NULL DEFAULT 'pending', -- pending | accepted | rejected | auto_accepted
    conflict_reason     TEXT,
    created_at          INTEGER NOT NULL,
    reviewed_at         INTEGER
);
CREATE INDEX IF NOT EXISTS idx_mem_prop_project ON novel_memory_proposals(project_id, review_status, created_at);

CREATE TABLE IF NOT EXISTS novel_memory_conflicts (
    id                    TEXT PRIMARY KEY,
    project_id            TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
    memory_id             TEXT,
    conflicting_memory_id TEXT,
    source_chapter_id     TEXT,
    source_version        TEXT,
    description           TEXT,
    severity              TEXT NOT NULL DEFAULT 'medium', -- low | medium | high
    status                TEXT NOT NULL DEFAULT 'open',     -- open | resolved | dismissed
    created_at            INTEGER NOT NULL,
    resolved_at           INTEGER
);
CREATE INDEX IF NOT EXISTS idx_mem_conf_project ON novel_memory_conflicts(project_id, status, created_at);

CREATE TABLE IF NOT EXISTS novel_memory_jobs (
    id              TEXT PRIMARY KEY,
    project_id      TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
    chapter_id      TEXT,
    chapter_version TEXT,
    job_type        TEXT NOT NULL,                 -- extract | rebuild | reindex
    status          TEXT NOT NULL DEFAULT 'queued', -- queued | running | done | failed | cancelled
    retry_count     INTEGER NOT NULL DEFAULT 0,
    error_message   TEXT,
    result_json     TEXT,
    created_at      INTEGER NOT NULL,
    updated_at      INTEGER NOT NULL,
    completed_at    INTEGER
);
CREATE INDEX IF NOT EXISTS idx_mem_jobs_project ON novel_memory_jobs(project_id, status, created_at);
CREATE INDEX IF NOT EXISTS idx_mem_jobs_chapter ON novel_memory_jobs(project_id, chapter_id, chapter_version, job_type);

CREATE TABLE IF NOT EXISTS novel_memory_snapshots (
    id              TEXT PRIMARY KEY,
    project_id      TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
    chapter_id      TEXT,
    chapter_version TEXT,
    snapshot_json   TEXT NOT NULL,
    last_seq        INTEGER NOT NULL DEFAULT 0,
    created_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mem_snap_project ON novel_memory_snapshots(project_id, created_at);

-- 记忆增量变更记录：完整快照 + 增量记录可恢复任意时间点的记忆状态，避免每章全量快照 O(N²)
CREATE TABLE IF NOT EXISTS novel_memory_snapshot_deltas (
    id              TEXT PRIMARY KEY,
    project_id      TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
    seq             INTEGER NOT NULL,
    chapter_id      TEXT,
    chapter_version TEXT,
    kind            TEXT NOT NULL DEFAULT 'item', -- item | relation
    op              TEXT NOT NULL DEFAULT 'upsert',
    memory_id       TEXT,
    data_json       TEXT NOT NULL,
    created_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mem_snap_deltas_project ON novel_memory_snapshot_deltas(project_id, seq);

-- SQLite FTS5 全文索引：search_text 里 CJK 单字用空格隔开，支持中文子串短语检索
CREATE VIRTUAL TABLE IF NOT EXISTS novel_memory_fts USING fts5(
    memory_id UNINDEXED,
    project_id UNINDEXED,
    search_text,
    tokenize='unicode61'
);
`;

/** 打开库并确保 schema 就位。返回 DatabaseSync。 */
export function openDb(dbPath, { log = () => {} } = {}) {
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const db = new DatabaseSync(dbPath);
    db.exec("PRAGMA journal_mode = WAL;");
    db.exec("PRAGMA foreign_keys = ON;");
    db.exec("PRAGMA busy_timeout = 5000;");
    db.exec(SCHEMA_SQL);

    const row = db.prepare("SELECT value FROM schema_meta WHERE key = 'schema_version'").get();
    if (!row) {
        db.prepare("INSERT INTO schema_meta (key, value) VALUES ('schema_version', ?)").run(String(SCHEMA_VERSION));
        log(`[myclaw] 建库完成 schema=${SCHEMA_VERSION} ${dbPath}`);
    } else if (Number(row.value) < SCHEMA_VERSION) {
        migrate(db, Number(row.value), log);
        db.prepare("UPDATE schema_meta SET value = ? WHERE key = 'schema_version'").run(String(SCHEMA_VERSION));
        log(`[myclaw] schema ${row.value} → ${SCHEMA_VERSION} 迁移完成`);
    } else if (Number(row.value) !== SCHEMA_VERSION) {
        log(`[myclaw] schema 版本 ${row.value} != ${SCHEMA_VERSION}，按当前代码补齐缺失对象`);
    }

    // 任务事件 (task_id, seq) 唯一：先清掉历史竞态重复，再建唯一索引。
    // 老库没有这个约束时，并发 append 可能写入同一 seq，保留 id 最大的那条。
    db.exec(`DELETE FROM task_events WHERE id NOT IN
             (SELECT MAX(id) FROM task_events GROUP BY task_id, seq)`);
    db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_task_events_unique ON task_events(task_id, seq)");
    return db;
}

/** v1 → v5：消息状态、任务归属、Novel Studio、连贯性、Phase 4 持续成长。 */
function migrate(db, from, log) {
    if (from < 10) {
        // v9→v10：小说项目 Literary Engine profile 配置列，只加列不动数据。
        const novelCols = db.prepare("PRAGMA table_info(novels)").all().map((r) => r.name);
        if (novelCols.length && !novelCols.includes("literary_profile")) db.exec("ALTER TABLE novels ADD COLUMN literary_profile TEXT");
        log("[myclaw] 迁移 v9→v10：novels.literary_profile 列已就位（只加列，不动现有数据）");
    }
    if (from < 9) {
        // v8→v9：连贯性检查/修订后台任务表，只加表不改旧数据。
        log("[myclaw] 迁移 v8→v9：连贯性任务表已就位（只加表，不动现有数据）");
    }
    if (from < 8) {
        // v7→v8：记忆快照增量化（增量表 + 快照游标）与 stale 记忆原状态记录；只加列/加表，不改旧数据。
        const itemCols = db.prepare("PRAGMA table_info(novel_memory_items)").all().map((r) => r.name);
        if (!itemCols.includes("pre_stale_status")) db.exec("ALTER TABLE novel_memory_items ADD COLUMN pre_stale_status TEXT");
        const snapCols = db.prepare("PRAGMA table_info(novel_memory_snapshots)").all().map((r) => r.name);
        if (!snapCols.includes("last_seq")) db.exec("ALTER TABLE novel_memory_snapshots ADD COLUMN last_seq INTEGER NOT NULL DEFAULT 0");
        log("[myclaw] 迁移 v7→v8：记忆增量记录表 / 快照游标 / stale 原状态列已就位（只加列加表，不动现有数据）");
    }
    if (from < 7) {
        // v6→v7：长篇记忆系统 7 张表 + FTS5 由 SCHEMA_SQL 的 IF NOT EXISTS 补齐，不改旧表旧数据。
        log("[myclaw] 迁移 v6→v7：长篇记忆表 / 来源 / 关系 / 提案 / 冲突 / 任务 / 快照 / FTS5 已就位（未动现有数据）");
    }
    if (from < 6) {
        // v5→v6：批注保存选区精确偏移；研究资料记录「用户已确认合法使用」。只加列，不改旧数据。
        const annoCols = db.prepare("PRAGMA table_info(novel_annotations)").all().map((r) => r.name);
        if (!annoCols.includes("selection_start")) db.exec("ALTER TABLE novel_annotations ADD COLUMN selection_start INTEGER");
        if (!annoCols.includes("selection_end")) db.exec("ALTER TABLE novel_annotations ADD COLUMN selection_end INTEGER");
        const resCols = db.prepare("PRAGMA table_info(novel_research_sources)").all().map((r) => r.name);
        if (!resCols.includes("legal_confirmed")) db.exec("ALTER TABLE novel_research_sources ADD COLUMN legal_confirmed INTEGER NOT NULL DEFAULT 0");
        log("[myclaw] 迁移 v5→v6：批注选区偏移 / 研究资料合法使用确认（只加列，不动现有数据）");
    }
    if (from < 5) {
        // Phase 4 六张表由 SCHEMA_SQL 的 CREATE TABLE IF NOT EXISTS 补齐，无旧数据需要回填。
        log("[myclaw] 迁移 v4→v5：质量评估 / Skill 自测 / 模型对比 / Dreaming / 成长快照表已就位（未动现有数据）");
    }
    if (from < 4) {
        // Phase 2 三张表由 SCHEMA_SQL 的 CREATE TABLE IF NOT EXISTS 补齐，无旧数据需要回填。
        log("[myclaw] 迁移 v3→v4：连贯性报告 / 伏笔 / 时间线表已就位（未动现有数据）");
    }
    if (from < 3) {
        // Novel Studio 的 15 张表由 SCHEMA_SQL 的 CREATE TABLE IF NOT EXISTS 在 openDb 时统一补齐，
        // 这里只做需要「迁移旧数据」的增量处理。新表为空，无需回填。
        log("[myclaw] 迁移 v2→v3：Novel Studio 表已就位（IF NOT EXISTS，未动现有数据）");
    }
    if (from < 2) {
        const msgCols = db.prepare("PRAGMA table_info(messages)").all().map((r) => r.name);
        if (!msgCols.includes("status")) {
            db.exec("ALTER TABLE messages ADD COLUMN status TEXT NOT NULL DEFAULT 'accepted'");
        }
        const taskCols = db.prepare("PRAGMA table_info(tasks)").all().map((r) => r.name);
        if (!taskCols.includes("user_id")) {
            db.exec("ALTER TABLE tasks ADD COLUMN user_id TEXT NOT NULL DEFAULT 'owner'");
        }
        // 旧库里 pending 一定是卡在启动过程中的消息，启动恢复会统一标 failed。
        log(`[myclaw] 迁移 v1→v2：messages.status / tasks.user_id / login_attempts`);
    }
}

/** 在一个事务里跑 fn；抛错则整体回滚。 */
export function tx(db, fn) {
    db.exec("BEGIN IMMEDIATE");
    try {
        const out = fn();
        db.exec("COMMIT");
        return out;
    } catch (err) {
        try { db.exec("ROLLBACK"); } catch { /* 已回滚 */ }
        throw err;
    }
}
