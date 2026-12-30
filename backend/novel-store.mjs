/**
 * Novel Studio 存储访问层：所有小说相关 SQL 集中在这里，上层（novel.mjs / http）不直接拼 SQL。
 * 约定沿用 store.mjs：时间存 epoch 毫秒；结构化字段存 JSON 字符串；写操作走 db.mjs 的 tx()。
 * 归属：novels.user_id 决定一切，所有读取都带 user_id 过滤，避免枚举他人作品。
 */
import crypto from "node:crypto";

const now = () => Date.now();
const newId = () => crypto.randomUUID();
const j = (v) => (v == null ? null : JSON.stringify(v));
const uj = (v) => {
    if (v == null || v === "") return null;
    try { return JSON.parse(v); } catch { return null; }
};

/* ───────────── 小说 ───────────── */

export function createNovel(db, { userId = "owner", title, genre = null, summary = null, literary_profile = null }) {
    const id = newId();
    const at = now();
    db.prepare(`INSERT INTO novels (id, user_id, title, genre, summary, literary_profile, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, userId, String(title || "未命名小说").slice(0, 120), genre, summary, literary_profile, at, at);
    return getNovel(db, id, userId);
}

export function getNovel(db, id, userId = null) {
    const row = userId
        ? db.prepare("SELECT * FROM novels WHERE id = ? AND user_id = ?").get(id, userId)
        : db.prepare("SELECT * FROM novels WHERE id = ?").get(id);
    return row ? rowToNovel(row) : null;
}

export function listNovels(db, { userId = "owner", includeArchived = false, search = null, sort = "updated", limit = 200 } = {}) {
    const where = ["user_id = ?"];
    const args = [userId];
    if (!includeArchived) where.push("archived_at IS NULL");
    if (search) { where.push("(n.title LIKE ? OR n.summary LIKE ?)"); args.push(`%${search}%`, `%${search}%`); }
    const order = sort === "title" ? "title COLLATE NOCASE ASC" : sort === "created" ? "created_at DESC" : "updated_at DESC";
    const rows = db.prepare(`SELECT n.*,
        (SELECT COUNT(*) FROM novel_chapters c WHERE c.novel_id = n.id AND c.archived_at IS NULL) AS chapter_count,
        (SELECT COUNT(*) FROM novel_chapters c WHERE c.novel_id = n.id AND c.archived_at IS NULL AND c.status IN ('review','approved')) AS done_count
        FROM novels n WHERE ${where.map((w) => w.startsWith("user_id") || w.startsWith("archived_at") ? "n." + w : w).join(" AND ")}
        ORDER BY ${order.startsWith("title") ? "n." + order : order} LIMIT ?`).all(...args, limit);
    return rows.map(rowToNovel);
}

export function updateNovel(db, id, userId, patch) {
    const cur = getNovel(db, id, userId);
    if (!cur) return null;
    const fields = [];
    const args = [];
    for (const k of ["title", "genre", "summary", "cover_path", "status", "literary_profile"]) {
        if (patch[k] !== undefined) { fields.push(`${k} = ?`); args.push(patch[k]); }
    }
    if (fields.length) {
        fields.push("updated_at = ?");
        args.push(now(), id, userId);
        db.prepare(`UPDATE novels SET ${fields.join(", ")} WHERE id = ? AND user_id = ?`).run(...args);
    }
    return getNovel(db, id, userId);
}

export function archiveNovel(db, id, userId) {
    const at = now();
    db.prepare("UPDATE novels SET archived_at = ?, status = 'archived', updated_at = ? WHERE id = ? AND user_id = ? AND archived_at IS NULL")
        .run(at, at, id, userId);
    return getNovel(db, id, userId);
}

export function unarchiveNovel(db, id, userId) {
    db.prepare("UPDATE novels SET archived_at = NULL, status = 'writing', updated_at = ? WHERE id = ? AND user_id = ?")
        .run(now(), id, userId);
    return getNovel(db, id, userId);
}

/** 永久删除：级联删除所有关联（SQLite foreign_keys=ON）。仅用于明确选择「永久删除」。 */
export function deleteNovel(db, id, userId) {
    return db.prepare("DELETE FROM novels WHERE id = ? AND user_id = ?").run(id, userId).changes > 0;
}

function rowToNovel(r) {
    return {
        id: r.id, user_id: r.user_id, title: r.title, genre: r.genre, summary: r.summary,
        cover_path: r.cover_path, status: r.status, literary_profile: r.literary_profile ?? null,
        chapter_count: r.chapter_count ?? 0, done_count: r.done_count ?? 0,
        created_at: r.created_at, updated_at: r.updated_at, archived_at: r.archived_at,
    };
}

/* ───────────── 企划 / bible（多版本） ───────────── */

export function latestBible(db, novelId) {
    const row = db.prepare("SELECT * FROM novel_bibles WHERE novel_id = ? ORDER BY version_no DESC LIMIT 1").get(novelId);
    return row ? rowToBible(row) : null;
}

export function getBible(db, id, novelId) {
    const row = db.prepare("SELECT * FROM novel_bibles WHERE id = ? AND novel_id = ?").get(id, novelId);
    return row ? rowToBible(row) : null;
}

export function listBibles(db, novelId) {
    return db.prepare("SELECT * FROM novel_bibles WHERE novel_id = ? ORDER BY version_no DESC").all(novelId).map(rowToBible);
}

/** 新增企划版本：version_no 自增，置为 current，其余取消 current。 */
export function addBible(db, novelId, { content, changeNote = null, source = "user" }) {
    const at = now();
    const last = db.prepare("SELECT MAX(version_no) AS n FROM novel_bibles WHERE novel_id = ?").get(novelId);
    const versionNo = (last?.n || 0) + 1;
    const id = newId();
    db.prepare("UPDATE novel_bibles SET is_current = 0 WHERE novel_id = ?").run(novelId);
    db.prepare(`INSERT INTO novel_bibles (id, novel_id, version_no, content, change_note, source, is_current, created_at)
                VALUES (?, ?, ?, ?, ?, ?, 1, ?)`)
        .run(id, novelId, versionNo, j(content), changeNote, source, at);
    return getBible(db, id, novelId);
}

function rowToBible(r) {
    return {
        id: r.id, novel_id: r.novel_id, version_no: r.version_no,
        content: uj(r.content), change_note: r.change_note, source: r.source,
        is_current: !!r.is_current, created_at: r.created_at,
    };
}

/* ───────────── 人物 ───────────── */

export function listCharacters(db, novelId) {
    return db.prepare("SELECT * FROM novel_characters WHERE novel_id = ? ORDER BY sort_order, created_at").all(novelId).map(rowToChar);
}

export function getCharacter(db, id, novelId) {
    const row = db.prepare("SELECT * FROM novel_characters WHERE id = ? AND novel_id = ?").get(id, novelId);
    return row ? rowToChar(row) : null;
}

export function upsertCharacter(db, novelId, input) {
    const at = now();
    if (input.id) {
        const cur = getCharacter(db, input.id, novelId);
        if (cur) {
            const fields = [], args = [];
            for (const k of ["name", "role", "sort_order"]) {
                if (input[k] !== undefined) { fields.push(`${k} = ?`); args.push(input[k]); }
            }
            if (input.profile !== undefined) { fields.push("profile = ?"); args.push(j(input.profile)); }
            fields.push("updated_at = ?"); args.push(at, input.id, novelId);
            db.prepare(`UPDATE novel_characters SET ${fields.join(", ")} WHERE id = ? AND novel_id = ?`).run(...args);
            return getCharacter(db, input.id, novelId);
        }
    }
    const id = newId();
    db.prepare(`INSERT INTO novel_characters (id, novel_id, name, role, profile, sort_order, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, novelId, String(input.name || "未命名").slice(0, 80), input.role || null,
            j(input.profile || {}), input.sort_order ?? 0, at, at);
    return getCharacter(db, id, novelId);
}

export function deleteCharacter(db, id, novelId) {
    return db.prepare("DELETE FROM novel_characters WHERE id = ? AND novel_id = ?").run(id, novelId).changes > 0;
}

function rowToChar(r) {
    return { id: r.id, novel_id: r.novel_id, name: r.name, role: r.role, profile: uj(r.profile) || {}, sort_order: r.sort_order, created_at: r.created_at, updated_at: r.updated_at };
}

/* ───────────── 人物关系 ───────────── */

export function listRelations(db, novelId) {
    return db.prepare("SELECT * FROM novel_character_relations WHERE novel_id = ? ORDER BY created_at").all(novelId).map((r) => ({
        id: r.id, novel_id: r.novel_id, from_id: r.from_id, to_id: r.to_id, relation: r.relation, note: r.note, created_at: r.created_at,
    }));
}

export function upsertRelation(db, novelId, input) {
    const id = input.id || newId();
    const at = now();
    db.prepare(`INSERT INTO novel_character_relations (id, novel_id, from_id, to_id, relation, note, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET relation=excluded.relation, note=excluded.note`)
        .run(id, novelId, input.from_id, input.to_id, String(input.relation || "").slice(0, 120), input.note || null, at);
    return db.prepare("SELECT * FROM novel_character_relations WHERE id = ?").get(id);
}

export function deleteRelation(db, id, novelId) {
    return db.prepare("DELETE FROM novel_character_relations WHERE id = ? AND novel_id = ?").run(id, novelId).changes > 0;
}

/* ───────────── 大纲 ───────────── */

export function listOutlines(db, novelId) {
    return db.prepare("SELECT * FROM novel_outlines WHERE novel_id = ? ORDER BY kind, sort_order, created_at").all(novelId).map((r) => ({
        id: r.id, novel_id: r.novel_id, kind: r.kind, parent_id: r.parent_id, title: r.title,
        content: r.content, sort_order: r.sort_order, created_at: r.created_at, updated_at: r.updated_at,
    }));
}

export function upsertOutline(db, novelId, input) {
    const at = now();
    if (input.id) {
        const cur = db.prepare("SELECT * FROM novel_outlines WHERE id = ? AND novel_id = ?").get(input.id, novelId);
        if (cur) {
            const fields = [], args = [];
            for (const k of ["kind", "parent_id", "title", "content", "sort_order"]) {
                if (input[k] !== undefined) { fields.push(`${k} = ?`); args.push(input[k]); }
            }
            fields.push("updated_at = ?"); args.push(at, input.id, novelId);
            db.prepare(`UPDATE novel_outlines SET ${fields.join(", ")} WHERE id = ? AND novel_id = ?`).run(...args);
            return db.prepare("SELECT * FROM novel_outlines WHERE id = ?").get(input.id);
        }
    }
    const id = newId();
    db.prepare(`INSERT INTO novel_outlines (id, novel_id, kind, parent_id, title, content, sort_order, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, novelId, input.kind || "chapter", input.parent_id || null,
            String(input.title || "新大纲").slice(0, 160), input.content || null, input.sort_order ?? 0, at, at);
    return db.prepare("SELECT * FROM novel_outlines WHERE id = ?").get(id);
}

export function deleteOutline(db, id, novelId) {
    return db.prepare("DELETE FROM novel_outlines WHERE id = ? AND novel_id = ?").run(id, novelId).changes > 0;
}

/* ───────────── 章节 ───────────── */

export function listChapters(db, novelId, { includeArchived = false } = {}) {
    const where = includeArchived ? "novel_id = ?" : "novel_id = ? AND archived_at IS NULL";
    return db.prepare(`SELECT * FROM novel_chapters WHERE ${where} ORDER BY chapter_no`).all(novelId).map(rowToChapter);
}

export function getChapter(db, id, novelId) {
    const row = db.prepare("SELECT * FROM novel_chapters WHERE id = ? AND novel_id = ?").get(id, novelId);
    return row ? rowToChapter(row) : null;
}

export function getChapterByNo(db, novelId, chapterNo) {
    const row = db.prepare("SELECT * FROM novel_chapters WHERE novel_id = ? AND chapter_no = ?").get(novelId, chapterNo);
    return row ? rowToChapter(row) : null;
}

export function createChapter(db, novelId, { chapterNo, title = null, outline = null }) {
    const at = now();
    const no = chapterNo ?? ((db.prepare("SELECT MAX(chapter_no) AS n FROM novel_chapters WHERE novel_id = ?").get(novelId)?.n || 0) + 1);
    const id = newId();
    db.prepare(`INSERT INTO novel_chapters (id, novel_id, chapter_no, title, outline, status, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, 'outline', ?, ?)`)
        .run(id, novelId, no, title, outline, at, at);
    return getChapter(db, id, novelId);
}

export function updateChapter(db, id, novelId, patch) {
    const cur = getChapter(db, id, novelId);
    if (!cur) return null;
    const fields = [], args = [];
    for (const k of ["title", "outline", "status", "current_version_id", "word_count"]) {
        if (patch[k] !== undefined) { fields.push(`${k} = ?`); args.push(patch[k]); }
    }
    if (fields.length) {
        fields.push("updated_at = ?"); args.push(now(), id, novelId);
        db.prepare(`UPDATE novel_chapters SET ${fields.join(", ")} WHERE id = ? AND novel_id = ?`).run(...args);
    }
    return getChapter(db, id, novelId);
}

export function archiveChapter(db, id, novelId) {
    const at = now();
    db.prepare("UPDATE novel_chapters SET archived_at = ?, updated_at = ? WHERE id = ? AND novel_id = ? AND archived_at IS NULL").run(at, at, id, novelId);
    return getChapter(db, id, novelId);
}

function rowToChapter(r) {
    return {
        id: r.id, novel_id: r.novel_id, chapter_no: r.chapter_no, title: r.title, outline: r.outline,
        status: r.status, current_version_id: r.current_version_id, word_count: r.word_count,
        created_at: r.created_at, updated_at: r.updated_at, archived_at: r.archived_at,
    };
}

/* ───────────── 版本 ───────────── */

export function listVersions(db, chapterId, novelId) {
    return db.prepare("SELECT * FROM novel_versions WHERE chapter_id = ? AND novel_id = ? ORDER BY version_no DESC")
        .all(chapterId, novelId).map(rowToVersion);
}

export function getVersion(db, id, novelId) {
    const row = db.prepare("SELECT * FROM novel_versions WHERE id = ? AND novel_id = ?").get(id, novelId);
    return row ? rowToVersion(row) : null;
}

/** 新建版本；调用方负责在 tx() 里同时更新 chapter.current_version_id。 */
export function addVersion(db, novelId, chapterId, input) {
    const at = now();
    const last = db.prepare("SELECT MAX(version_no) AS n FROM novel_versions WHERE chapter_id = ?").get(chapterId);
    const versionNo = (last?.n || 0) + 1;
    const id = newId();
    const content = String(input.content || "");
    db.prepare(`INSERT INTO novel_versions
        (id, novel_id, chapter_id, version_no, parent_version_id, source, reason, content, summary, word_count, change_note, annotation_id, task_id, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, novelId, chapterId, versionNo, input.parentVersionId || null, input.source || "ai_initial",
            input.reason || null, content, input.summary || null, countWords(content), j(input.changeNote || null),
            input.annotationId || null, input.taskId || null, at);
    db.prepare("UPDATE novel_chapters SET current_version_id = ?, word_count = ?, updated_at = ? WHERE id = ? AND novel_id = ?")
        .run(id, countWords(content), at, chapterId, novelId);
    return getVersion(db, id, novelId);
}

function countWords(s) {
    // 中文按字计、英文按词计的混合口径，够用且稳定
    const cjk = (s.match(/[\u3400-\u9fff]/g) || []).length;
    const words = (s.replace(/[\u3400-\u9fff]/g, " ").match(/[A-Za-z0-9]+/g) || []).length;
    return cjk + words;
}

function rowToVersion(r) {
    return {
        id: r.id, novel_id: r.novel_id, chapter_id: r.chapter_id, version_no: r.version_no,
        parent_version_id: r.parent_version_id, source: r.source, reason: r.reason, content: r.content,
        summary: r.summary, word_count: r.word_count, change_note: uj(r.change_note),
        annotation_id: r.annotation_id, task_id: r.task_id, created_at: r.created_at,
    };
}

/* ───────────── 批注 ───────────── */

export function listAnnotations(db, novelId, { chapterId = null } = {}) {
    const where = chapterId ? "novel_id = ? AND chapter_id = ?" : "novel_id = ?";
    const args = chapterId ? [novelId, chapterId] : [novelId];
    return db.prepare(`SELECT * FROM novel_annotations WHERE ${where} ORDER BY created_at DESC`).all(...args).map(rowToAnno);
}

export function getAnnotation(db, id, novelId) {
    const row = db.prepare("SELECT * FROM novel_annotations WHERE id = ? AND novel_id = ?").get(id, novelId);
    return row ? rowToAnno(row) : null;
}

export function createAnnotation(db, novelId, input) {
    const at = now(), id = newId();
    const selStart = Number.isInteger(input.selection_start) ? input.selection_start : null;
    const selEnd = Number.isInteger(input.selection_end) ? input.selection_end : null;
    db.prepare(`INSERT INTO novel_annotations
        (id, novel_id, chapter_id, target_version_id, quote, anchor_before, anchor_after, paragraph_index, selection_start, selection_end, opinion, mode, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`)
        .run(id, novelId, input.chapter_id, input.target_version_id || null, String(input.quote || ""),
            input.anchor_before || null, input.anchor_after || null, input.paragraph_index ?? null,
            selStart, selEnd,
            String(input.opinion || "").slice(0, 2000), input.mode || "local", at, at);
    return getAnnotation(db, id, novelId);
}

export function updateAnnotation(db, id, novelId, patch) {
    const cur = getAnnotation(db, id, novelId);
    if (!cur) return null;
    const fields = [], args = [];
    for (const k of ["status", "ai_result", "revision_task_id"]) {
        if (patch[k] !== undefined) { fields.push(`${k} = ?`); args.push(typeof patch[k] === "object" ? j(patch[k]) : patch[k]); }
    }
    fields.push("updated_at = ?"); args.push(now(), id, novelId);
    db.prepare(`UPDATE novel_annotations SET ${fields.join(", ")} WHERE id = ? AND novel_id = ?`).run(...args);
    return getAnnotation(db, id, novelId);
}

export function deleteAnnotation(db, id, novelId) {
    return db.prepare("DELETE FROM novel_annotations WHERE id = ? AND novel_id = ?").run(id, novelId).changes > 0;
}

function rowToAnno(r) {
    let ai = null;
    if (r.ai_result) { try { ai = JSON.parse(r.ai_result); } catch { ai = r.ai_result; } }
    return {
        id: r.id, novel_id: r.novel_id, chapter_id: r.chapter_id, target_version_id: r.target_version_id,
        quote: r.quote, anchor_before: r.anchor_before, anchor_after: r.anchor_after,
        paragraph_index: r.paragraph_index, selection_start: r.selection_start ?? null, selection_end: r.selection_end ?? null,
        opinion: r.opinion, mode: r.mode, status: r.status,
        ai_result: ai, revision_task_id: r.revision_task_id, created_at: r.created_at, updated_at: r.updated_at,
    };
}

/* ───────────── 修改任务 ───────────── */

export function createRevisionTask(db, novelId, chapterId, { annotationId = null, mode = "local" }) {
    const at = now(), id = newId();
    db.prepare(`INSERT INTO novel_revision_tasks (id, novel_id, chapter_id, annotation_id, mode, status, progress, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, 'queued', 0, ?, ?)`)
        .run(id, novelId, chapterId, annotationId, mode, at, at);
    return getRevisionTask(db, id, novelId);
}

export function getRevisionTask(db, id, novelId) {
    const row = db.prepare("SELECT * FROM novel_revision_tasks WHERE id = ? AND novel_id = ?").get(id, novelId);
    return row ? rowToRev(row) : null;
}

export function updateRevisionTask(db, id, novelId, patch) {
    const fields = [], args = [];
    for (const k of ["status", "progress", "error", "result_version_id"]) {
        if (patch[k] !== undefined) { fields.push(`${k} = ?`); args.push(patch[k]); }
    }
    fields.push("updated_at = ?"); args.push(now());
    if (patch.status === "done" || patch.status === "failed" || patch.status === "cancelled") {
        fields.push("finished_at = ?"); args.push(now());
    }
    args.push(id, novelId);
    db.prepare(`UPDATE novel_revision_tasks SET ${fields.join(", ")} WHERE id = ? AND novel_id = ?`).run(...args);
    return getRevisionTask(db, id, novelId);
}

function rowToRev(r) {
    return {
        id: r.id, novel_id: r.novel_id, chapter_id: r.chapter_id, annotation_id: r.annotation_id,
        mode: r.mode, status: r.status, progress: r.progress, error: r.error,
        result_version_id: r.result_version_id, created_at: r.created_at, updated_at: r.updated_at, finished_at: r.finished_at,
    };
}

/** 启动恢复：把卡在 running/queued 的小说任务与章节写回可重试状态。 */
export function recoverStaleNovel(db) {
    const at = now();
    const revs = db.prepare("UPDATE novel_revision_tasks SET status='failed', error='服务重启中断', finished_at=?, updated_at=? WHERE status IN ('running','queued')")
        .run(at, at).changes;
    const chapters = db.prepare("UPDATE novel_chapters SET status='review', updated_at=? WHERE status='writing'")
        .run(at).changes;
    return { revisionTasks: revs, chapters };
}

/* ───────────── 事件 ───────────── */

export function emitNovelEvent(db, novelId, eventType, payload = null) {
    db.prepare("INSERT INTO novel_events (novel_id, event_type, payload, created_at) VALUES (?, ?, ?, ?)")
        .run(novelId, eventType, j(payload), now());
}

export function listNovelEvents(db, novelId, { afterId = 0, limit = 100 } = {}) {
    return db.prepare("SELECT * FROM novel_events WHERE novel_id = ? AND id > ? ORDER BY id ASC LIMIT ?")
        .all(novelId, afterId, limit).map((r) => ({ id: r.id, novel_id: r.novel_id, event_type: r.event_type, payload: uj(r.payload), created_at: r.created_at }));
}

/* ───────────── Skill / 研究 / 学习（Phase 2/3 数据面，先建 DAO） ───────────── */

export function listNovelSkills(db, novelId = null) {
    const rows = novelId
        ? db.prepare("SELECT * FROM novel_skills WHERE novel_id IS NULL OR novel_id = ? ORDER BY name").all(novelId)
        : db.prepare("SELECT * FROM novel_skills ORDER BY name").all();
    return rows.map((r) => ({
        id: r.id, novel_id: r.novel_id, name: r.name, version: r.version, description: r.description,
        source: r.source, source_path: r.source_path, manifest: uj(r.manifest), enabled: !!r.enabled,
        permission: r.permission, approved: !!r.approved, installed_at: r.installed_at,
    }));
}

export function installNovelSkill(db, input) {
    const id = newId(), at = now();
    const novelId = input.novel_id || null;
    db.prepare(`INSERT INTO novel_skills
        (id, novel_id, name, version, description, source, source_path, manifest, enabled, permission, approved, installed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(novel_id, name) DO UPDATE SET version=excluded.version, description=excluded.description,
            source=excluded.source, source_path=excluded.source_path, manifest=excluded.manifest,
            permission=excluded.permission, installed_at=excluded.installed_at`)
        .run(id, novelId, String(input.name).slice(0, 80), input.version || null, input.description || null,
            input.source || "local", input.source_path || null, j(input.manifest || {}),
            input.enabled === false ? 0 : 1, input.permission || "text", input.approved ? 1 : 0, at);
    const row = db.prepare("SELECT * FROM novel_skills WHERE novel_id IS ? AND name = ?").get(novelId, input.name);
    return {
        id: row.id, novel_id: row.novel_id, name: row.name, version: row.version, description: row.description,
        source: row.source, manifest: uj(row.manifest), enabled: !!row.enabled, permission: row.permission, approved: !!row.approved,
    };
}

export function setNovelSkillEnabled(db, id, enabled) {
    db.prepare("UPDATE novel_skills SET enabled = ? WHERE id = ?").run(enabled ? 1 : 0, id);
    return db.prepare("SELECT * FROM novel_skills WHERE id = ?").get(id);
}

export function uninstallNovelSkill(db, id) {
    return db.prepare("DELETE FROM novel_skills WHERE id = ?").run(id).changes > 0;
}

export function addResearchSource(db, novelId, input) {
    const id = newId(), at = now();
    db.prepare(`INSERT INTO novel_research_sources (id, novel_id, name, author, source_url, license_status, rights_note, findings, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, novelId, String(input.name).slice(0, 200), input.author || null, input.source_url || null,
            input.license_status || "unknown", input.rights_note || null, j(input.findings || {}), at);
    const r = db.prepare("SELECT * FROM novel_research_sources WHERE id = ?").get(id);
    return { ...r, findings: uj(r.findings) };
}

export function listResearchSources(db, novelId) {
    return db.prepare("SELECT * FROM novel_research_sources WHERE novel_id = ? ORDER BY created_at DESC").all(novelId)
        .map((r) => ({ ...r, findings: uj(r.findings) }));
}
