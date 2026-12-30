package com.myclaw.app.data

import android.content.Context
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import retrofit2.HttpException

/** 小说工作室数据仓库：统一把网络错误转成能在界面上直接显示的中文提示。 */
class NovelRepository(private val container: com.myclaw.app.AppContainer) {

    private val api get() = container.novelApi()
    private val prefs = container.appContext.getSharedPreferences("novel_reader", Context.MODE_PRIVATE)

    private suspend fun <T> safe(block: suspend () -> T): Result<T> = runCatching {
        try {
            block()
        } catch (e: HttpException) {
            val msg = when (e.code()) {
                401 -> "登录已失效，请重新登录"
                403 -> "没有权限做这件事"
                404 -> "内容不存在或已被删除"
                503 -> "当前没有可用的创作通道，请检查模型设置"
                else -> "服务器出错（${e.code()}）"
            }
            throw IllegalStateException(msg, e)
        } catch (e: java.net.SocketTimeoutException) {
            throw IllegalStateException("连接超时，请稍后再试", e)
        }
    }

    suspend fun listNovels(search: String? = null, sort: String = "updated", archived: Boolean = false) =
        safe { api.novels(search, sort, if (archived) 1 else 0).novels }

    suspend fun createNovel(title: String, genre: String? = null, summary: String? = null) =
        safe { api.createNovel(NovelCreateRequest(title.trim(), genre?.takeIf { it.isNotBlank() }, summary?.takeIf { it.isNotBlank() })).novel }

    suspend fun getNovel(id: String) = safe { api.novel(id) }
    suspend fun patchNovel(id: String, body: NovelPatchRequest) = safe { api.patchNovel(id, body).novel }
    suspend fun archiveNovel(id: String) = safe { api.deleteNovel(id).ok }
    suspend fun deleteNovelPermanently(id: String) = safe { api.deleteNovel(id, 1).ok }
    suspend fun unarchiveNovel(id: String) = safe { api.unarchive(id).novel }

    suspend fun bible(id: String) = safe { api.bible(id).bible }
    suspend fun bibles(id: String) = safe { api.bibles(id).bibles }
    suspend fun saveBible(id: String, content: JsonObject, note: String? = null) =
        safe { api.saveBible(id, BibleSaveRequest(content, note)).bible }
    suspend fun organizeBible(id: String, discussion: String) =
        safe { api.organizeBible(id, BibleOrganizeRequest(discussion)).bible }

    suspend fun characters(id: String) = safe { api.characters(id) }
    suspend fun saveCharacter(id: String, body: CharacterSaveRequest) = safe { api.saveCharacter(id, body).character }
    suspend fun deleteCharacter(id: String, cid: String) = safe { api.deleteCharacter(id, cid).ok }
    suspend fun saveRelation(id: String, body: RelationSaveRequest) = safe { api.saveRelation(id, body).relation }

    suspend fun outlines(id: String) = safe { api.outlines(id).outlines }
    suspend fun saveOutline(id: String, body: OutlineSaveRequest) = safe { api.saveOutline(id, body).outline }

    suspend fun chapters(id: String) = safe { api.chapters(id).chapters }
    suspend fun createChapter(id: String, body: ChapterCreateRequest) = safe { api.createChapter(id, body).chapter }
    suspend fun patchChapter(id: String, cid: String, body: ChapterPatchRequest) = safe { api.patchChapter(id, cid, body).chapter }
    suspend fun saveChapterContent(id: String, cid: String, content: String) =
        safe { api.patchChapter(id, cid, ChapterPatchRequest(content = content)) }
    suspend fun deleteChapter(id: String, cid: String) = safe { api.deleteChapter(id, cid).ok }
    suspend fun writeChapter(id: String, cid: String) = safe { api.writeChapter(id, cid) }

    suspend fun chapterDetail(id: String, cid: String) = safe { api.chapter(id, cid) }
    suspend fun versions(id: String, cid: String) = safe { api.versions(id, cid).versions }
    suspend fun restoreVersion(id: String, cid: String, versionId: String) =
        safe { api.restore(id, cid, RestoreRequest(versionId)).version }

    suspend fun annotations(id: String, chapterId: String? = null) = safe { api.annotations(id, chapterId).annotations }
    suspend fun createAnnotation(id: String, body: AnnotationCreateRequest) =
        safe { api.createAnnotation(id, body).annotation }
    suspend fun patchAnnotation(id: String, aid: String, status: String) =
        safe { api.patchAnnotation(id, aid, AnnotationPatchRequest(status)).annotation }
    suspend fun deleteAnnotation(id: String, aid: String) = safe { api.deleteAnnotation(id, aid).ok }
    suspend fun applyAnnotation(id: String, aid: String, branchFromStale: Boolean = false, background: Boolean = false) = try {
        Result.success(api.applyAnnotation(id, aid, ApplyAnnotationRequest(branchFromStale, background)))
    } catch (e: HttpException) {
        // 409 版本冲突 / 422 安全闸拒收等：把服务端 JSON 解析成 RevisionResult，界面显示明确原因。
        val bodyText = runCatching { e.response()?.errorBody()?.string() }.getOrNull()
        val obj = runCatching { bodyText?.let { Json.parseToJsonElement(it).jsonObject } }.getOrNull()
        if (obj != null && e.code() in 400..499) {
            val code = obj["code"]?.jsonPrimitive?.contentOrNull
            val err = obj["error"]?.jsonPrimitive?.contentOrNull
            Result.success(
                RevisionResult(
                    ok = false,
                    conflict = obj["conflict"]?.jsonPrimitive?.booleanOrNull == true || code == "version_conflict",
                    code = code,
                    error = err ?: "修改失败（${e.code()}）",
                    taskId = obj["task_id"]?.jsonPrimitive?.contentOrNull,
                    currentVersionId = obj["current_version_id"]?.jsonPrimitive?.contentOrNull,
                    targetVersionId = obj["target_version_id"]?.jsonPrimitive?.contentOrNull,
                )
            )
        } else Result.failure(IllegalStateException("服务器出错（${e.code()}）", e))
    }
    suspend fun revisionTask(id: String, tid: String) = safe { api.revisionTask(id, tid).task }
    suspend fun events(id: String, after: Long = 0) = safe { api.events(id, after).events }

    /* ───────── Phase 2 ───────── */
    suspend fun novelSkills() = safe { api.novelSkills() }
    suspend fun installSkill(body: NovelSkillInstallRequest) = safe { api.installSkill(body).skill }
    suspend fun skillAction(sid: String, action: String) = safe { api.skillAction(sid, action).skill }
    suspend fun consistencyReports(id: String) = safe { api.consistencyReports(id).reports }
    suspend fun consistencyReportsAndJobs(id: String) = safe { api.consistencyReports(id) }
    suspend fun checkConsistency(id: String, chapterId: String? = null) = safe { api.checkConsistency(id, CheckRequest(chapterId)).report }
    suspend fun startConsistencyCheck(id: String, chapterId: String? = null) = safe { api.startConsistencyCheck(id, CheckRequest(chapterId)).job }
    suspend fun consistencyJob(id: String, jid: String) = safe { api.consistencyJob(id, jid).job }
    suspend fun patchConsistencyItem(id: String, rid: String, idx: Int, status: String) =
        safe { api.patchConsistencyItem(id, rid, idx, ConsistencyItemStatusRequest(status)).report }
    suspend fun deleteConsistencyItem(id: String, rid: String, idx: Int) =
        safe { api.deleteConsistencyItem(id, rid, idx).report }
    suspend fun commonsenseReview(id: String, chapterId: String? = null) =
        safe { api.commonsenseReview(id, CheckRequest(chapterId)).report }
    suspend fun fixConsistency(id: String, rid: String, indices: List<Int>, chapterId: String? = null) =
        safe { api.fixConsistency(id, rid, ConsistencyFixRequest(indices, chapterId)).job }
    suspend fun foreshadows(id: String, status: String? = null) = safe { api.foreshadows(id, status).foreshadows }
    suspend fun addForeshadow(id: String, body: ForeshadowCreateRequest) = safe { api.addForeshadow(id, body).foreshadow }
    suspend fun patchForeshadow(id: String, fid: String, status: String) = safe { api.patchForeshadow(id, fid, ForeshadowStatusRequest(status)).ok }
    suspend fun timeline(id: String) = safe { api.timeline(id).events }
    suspend fun addTimeline(id: String, body: TimelineCreateRequest) = safe { api.addTimeline(id, body).event }
    suspend fun summarize(id: String, cid: String) = safe { api.summarize(id, cid) }

    /* ───────── Phase 3 ───────── */
    suspend fun researchList(id: String) = safe { api.research(id).sources }
    suspend fun addResearch(id: String, body: ResearchCreateRequest) = safe { api.addResearch(id, body).source }
    suspend fun analyzeResearch(id: String, rid: String, legalConfirmed: Boolean = false) =
        safe { api.analyzeResearch(id, rid, AnalyzeResearchRequest(legalConfirmed)) }
    suspend fun confirmResearch(id: String, rid: String, note: String? = null) =
        safe { api.confirmResearch(id, rid, ConfirmResearchRequest(true, note)).source }
    suspend fun deleteResearch(id: String, rid: String, approved: Boolean) = safe { api.deleteResearch(id, rid, if (approved) 1 else 0).ok }
    suspend fun techniques(id: String) = safe { api.techniques(id).techniques }
    suspend fun addTechnique(id: String, body: TechniqueCreateRequest) = safe { api.addTechnique(id, body).technique }
    suspend fun deleteTechnique(id: String, tid: String, approved: Boolean) = safe { api.deleteTechnique(id, tid, if (approved) 1 else 0).ok }
    suspend fun feedback(id: String) = safe { api.feedback(id).feedback }
    suspend fun addFeedback(id: String, body: FeedbackCreateRequest) = safe { api.addFeedback(id, body).feedback }
    suspend fun learning(id: String) = safe { api.learning(id) }
    suspend fun extractLearning(id: String) = safe { api.extractLearning(id) }
    suspend fun skillDraft(id: String) = safe { api.skillDraft(id) }
    suspend fun learningStatus(id: String, lid: String, status: String, approved: Boolean) = safe { api.learningStatus(id, lid, LearningStatusRequest(status, approved)).log }
    suspend fun learningRollback(id: String, lid: String, reason: String? = null) = safe { api.learningRollback(id, lid, LearningRollbackRequest(reason)).log }
    suspend fun applySkillImprovement(id: String, lid: String, approved: Boolean) = safe { api.applySkillImprovement(id, lid, LearningStatusRequest("applied", approved)) }
    suspend fun skillTests(skill: String) = safe { api.skillTests(skill).result }

    /* ───────── Phase 4 ───────── */
    suspend fun growth(id: String) = safe { api.growth(id) }
    suspend fun saveGrowthSnapshot(id: String) = safe { api.saveGrowthSnapshot(id).snapshot }
    suspend fun qualityReports(id: String, chapterId: String? = null) = safe { api.qualityReports(id, chapterId).reports }
    suspend fun evaluateQuality(id: String, chapterId: String) = safe { api.evaluateQuality(id, QualityEvaluateRequest(chapterId)).report }
    suspend fun skillTestSuite(skill: String? = null) = safe { api.skillTestSuite(skill) }
    suspend fun runAllSkillTests() = safe { api.runAllSkillTests().result }
    suspend fun comparisons(id: String) = safe { api.comparisons(id).comparisons }
    suspend fun compareModels(id: String, body: CompareRequest) = safe { api.compareModels(id, body).comparison }
    suspend fun selectComparison(id: String, cid: String, itemId: String, approved: Boolean = true) =
        safe { api.selectComparison(id, cid, CompareSelectRequest(itemId, approved)) }
    suspend fun dreamingLogs(id: String) = safe { api.dreamingLogs(id).logs }
    suspend fun runDreaming(id: String) = safe { api.runDreaming(id).log }

    /* ───────── Phase 5：长篇小说记忆 ───────── */
    suspend fun memoryOverview(id: String) = safe { api.memoryOverview(id).overview }
    suspend fun memoryItems(id: String, type: String? = null, subject: String? = null, status: String? = null, limit: Int? = null) =
        safe { api.memoryItems(id, type, subject, status, limit).items }
    suspend fun patchMemoryItem(id: String, itemId: String, body: MemoryItemPatchRequest) =
        safe { api.patchMemoryItem(id, itemId, body).item }
    suspend fun memoryCharacters(id: String) = safe { api.memoryCharacters(id).characters }
    suspend fun memoryEvents(id: String) = safe { api.memoryEvents(id).events }
    suspend fun memoryForeshadowing(id: String) = safe { api.memoryForeshadowing(id).foreshadowing }
    suspend fun memorySearch(id: String, q: String) = safe { api.memorySearch(id, q) }
    suspend fun memoryProposals(id: String, status: String? = null) = safe { api.memoryProposals(id, status).proposals }
    suspend fun acceptMemoryProposal(id: String, pid: String) = safe { api.acceptMemoryProposal(id, pid) }
    suspend fun rejectMemoryProposal(id: String, pid: String) = safe { api.rejectMemoryProposal(id, pid) }
    suspend fun modifyMemoryProposal(id: String, pid: String, proposedData: JsonObject) =
        safe { api.modifyMemoryProposal(id, pid, MemoryProposalModifyRequest(proposedData)) }
    suspend fun memoryConflicts(id: String, status: String? = null) = safe { api.memoryConflicts(id, status).conflicts }
    suspend fun rebuildMemory(id: String, chapterId: String? = null) = safe { api.rebuildMemory(id, MemoryRebuildRequest(chapterId)).jobs }
    suspend fun memoryJobs(id: String, chapterId: String? = null) = safe { api.memoryJobs(id, chapterId).jobs }
    suspend fun retryMemoryJob(id: String, jid: String) = safe { api.retryMemoryJob(id, jid).job }
    suspend fun memoryContext(id: String, chapterId: String? = null, taskText: String? = null) =
        safe { api.memoryContext(id, chapterId, taskText).context }

    /* ───────── 阅读器本地偏好与书签 ───────── */

    data class ReaderPrefs(val fontSize: Float = 18f, val lineHeight: Float = 1.7f, val background: String = "paper")

    fun readerPrefs(): ReaderPrefs = ReaderPrefs(
        fontSize = prefs.getFloat("font_size", 18f).coerceIn(14f, 28f),
        lineHeight = prefs.getFloat("line_height", 1.7f).coerceIn(1.3f, 2.4f),
        background = prefs.getString("background", "paper") ?: "paper",
    )

    fun saveReaderPrefs(p: ReaderPrefs) {
        prefs.edit()
            .putFloat("font_size", p.fontSize)
            .putFloat("line_height", p.lineHeight)
            .putString("background", p.background)
            .apply()
    }

    fun bookmarks(novelId: String, chapterId: String): Set<Int> {
        val raw = prefs.getString("bm:$novelId:$chapterId", "") ?: ""
        if (raw.isBlank()) return emptySet()
        return runCatching { raw.split(',').mapNotNull { it.toIntOrNull() }.toSet() }.getOrDefault(emptySet())
    }

    fun toggleBookmark(novelId: String, chapterId: String, scrollY: Int): Set<Int> {
        val cur = bookmarks(novelId, chapterId).toMutableSet()
        val key = scrollY / 400 // 按屏段归档，避免像素级抖动产生一堆书签
        if (!cur.add(key)) cur.remove(key)
        prefs.edit().putString("bm:$novelId:$chapterId", cur.sorted().joinToString(",")).apply()
        return cur
    }

    fun readingProgress(novelId: String): Pair<String, Int> {
        val cid = prefs.getString("prog:$novelId:id", "") ?: ""
        val pos = prefs.getInt("prog:$novelId:pos", 0)
        return cid to pos
    }

    fun saveReadingProgress(novelId: String, chapterId: String, scrollY: Int) {
        prefs.edit()
            .putString("prog:$novelId:id", chapterId)
            .putInt("prog:$novelId:pos", scrollY)
            .apply()
    }
}
