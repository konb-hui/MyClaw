package com.myclaw.app

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.myclaw.app.data.AnnotationCreateRequest
import com.myclaw.app.data.AnnotationDto
import com.myclaw.app.data.BibleDto
import com.myclaw.app.data.ChapterCreateRequest
import com.myclaw.app.data.ChapterDto
import com.myclaw.app.data.ChapterPatchRequest
import com.myclaw.app.data.CharacterDto
import com.myclaw.app.data.CharacterSaveRequest
import com.myclaw.app.data.NovelDto
import com.myclaw.app.data.CheckRequest
import com.myclaw.app.data.ConsistencyJobDto
import com.myclaw.app.data.ConsistencyReportDto
import com.myclaw.app.data.ForeshadowCreateRequest
import com.myclaw.app.data.FeedbackCreateRequest
import com.myclaw.app.data.FeedbackDto
import com.myclaw.app.data.ForeshadowDto
import com.myclaw.app.data.LearningLogDto
import com.myclaw.app.data.LearningOverviewDto
import com.myclaw.app.data.ResearchCreateRequest
import com.myclaw.app.data.ResearchSourceDto
import com.myclaw.app.data.SkillTestResultDto
import com.myclaw.app.data.TechniqueCreateRequest
import com.myclaw.app.data.TechniqueDto
import com.myclaw.app.data.NovelPatchRequest
import com.myclaw.app.data.NovelRepository
import com.myclaw.app.data.NovelSkillDto
import com.myclaw.app.data.RecommendedSkillDto
import com.myclaw.app.data.TimelineCreateRequest
import com.myclaw.app.data.TimelineEventDto
import com.myclaw.app.data.OutlineDto
import com.myclaw.app.data.OutlineSaveRequest
import com.myclaw.app.data.RelationDto
import com.myclaw.app.data.RelationSaveRequest
import com.myclaw.app.data.RevisionResult
import com.myclaw.app.data.RevisionTaskDto
import com.myclaw.app.data.VersionDto
import com.myclaw.app.data.ComparisonDto
import com.myclaw.app.data.CompareRequest
import com.myclaw.app.data.DreamingLogDto
import com.myclaw.app.data.GrowthOverviewDto
import com.myclaw.app.data.GrowthSnapshotDto
import com.myclaw.app.data.QualityReportDto
import com.myclaw.app.data.NovelWriteStatus
import com.myclaw.app.data.WriteOutcome
import com.myclaw.app.data.SkillTestAllResultDto
import com.myclaw.app.data.SkillTestRunDto
import com.myclaw.app.data.MemoryCharacterDto
import com.myclaw.app.data.MemoryConflictDto
import com.myclaw.app.data.MemoryEventDto
import com.myclaw.app.data.MemoryForeshadowDto
import com.myclaw.app.data.MemoryJobDto
import com.myclaw.app.data.MemoryOverviewDto
import com.myclaw.app.data.MemoryProposalDto
import com.myclaw.app.data.MemorySearchResponse
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull

class NovelViewModel(app: Application) : AndroidViewModel(app) {
    private val repo: NovelRepository
        get() = getApplication<MyClawApp>().container.novelRepo

    private val _toast = MutableSharedFlow<String>(extraBufferCapacity = 8)
    val toast: SharedFlow<String> = _toast.asSharedFlow()

    val _novels = MutableStateFlow<List<NovelDto>>(emptyList())
    val novels: StateFlow<List<NovelDto>> = _novels.asStateFlow()
    val _shelfLoading = MutableStateFlow(false)
    val shelfLoading: StateFlow<Boolean> = _shelfLoading.asStateFlow()
    var search: String = ""
    var sort: String = "updated"
    var showArchived: Boolean = false

    val _novel = MutableStateFlow<NovelDto?>(null)
    val novel: StateFlow<NovelDto?> = _novel.asStateFlow()
    val _bible = MutableStateFlow<BibleDto?>(null)
    val bible: StateFlow<BibleDto?> = _bible.asStateFlow()
    val _bibles = MutableStateFlow<List<BibleDto>>(emptyList())
    val bibles: StateFlow<List<BibleDto>> = _bibles.asStateFlow()
    val _characters = MutableStateFlow<List<CharacterDto>>(emptyList())
    val characters: StateFlow<List<CharacterDto>> = _characters.asStateFlow()
    val _relations = MutableStateFlow<List<RelationDto>>(emptyList())
    val relations: StateFlow<List<RelationDto>> = _relations.asStateFlow()
    val _outlines = MutableStateFlow<List<OutlineDto>>(emptyList())
    val outlines: StateFlow<List<OutlineDto>> = _outlines.asStateFlow()
    val _chapters = MutableStateFlow<List<ChapterDto>>(emptyList())
    val chapters: StateFlow<List<ChapterDto>> = _chapters.asStateFlow()

    val _chapter = MutableStateFlow<ChapterDto?>(null)
    val chapter: StateFlow<ChapterDto?> = _chapter.asStateFlow()
    val _versions = MutableStateFlow<List<VersionDto>>(emptyList())
    val versions: StateFlow<List<VersionDto>> = _versions.asStateFlow()
    val _annotations = MutableStateFlow<List<AnnotationDto>>(emptyList())
    val annotations: StateFlow<List<AnnotationDto>> = _annotations.asStateFlow()
    /** 批注 AI 修改任务的实时状态与进度：key = annotation id */
    val _revisionTasks = MutableStateFlow<Map<String, RevisionTaskDto>>(emptyMap())
    val revisionTasks: StateFlow<Map<String, RevisionTaskDto>> = _revisionTasks.asStateFlow()
    private val watchedRevisionTasks = mutableSetOf<String>()

    val _recommendedSkills = MutableStateFlow<List<RecommendedSkillDto>>(emptyList())
    val recommendedSkills: StateFlow<List<RecommendedSkillDto>> = _recommendedSkills.asStateFlow()
    val _installedSkills = MutableStateFlow<List<NovelSkillDto>>(emptyList())
    val installedSkills: StateFlow<List<NovelSkillDto>> = _installedSkills.asStateFlow()
    val _reports = MutableStateFlow<List<ConsistencyReportDto>>(emptyList())
    val reports: StateFlow<List<ConsistencyReportDto>> = _reports.asStateFlow()
    val _checkJob = MutableStateFlow<ConsistencyJobDto?>(null)
    val checkJob: StateFlow<ConsistencyJobDto?> = _checkJob.asStateFlow()
    val _foreshadows = MutableStateFlow<List<ForeshadowDto>>(emptyList())
    val foreshadows: StateFlow<List<ForeshadowDto>> = _foreshadows.asStateFlow()
    val _timeline = MutableStateFlow<List<TimelineEventDto>>(emptyList())
    val timeline: StateFlow<List<TimelineEventDto>> = _timeline.asStateFlow()
    val _research = MutableStateFlow<List<ResearchSourceDto>>(emptyList())
    val research: StateFlow<List<ResearchSourceDto>> = _research.asStateFlow()
    val _techniques = MutableStateFlow<List<TechniqueDto>>(emptyList())
    val techniques: StateFlow<List<TechniqueDto>> = _techniques.asStateFlow()
    val _feedback = MutableStateFlow<List<FeedbackDto>>(emptyList())
    val feedback: StateFlow<List<FeedbackDto>> = _feedback.asStateFlow()
    val _learning = MutableStateFlow<List<LearningLogDto>>(emptyList())
    val learning: StateFlow<List<LearningLogDto>> = _learning.asStateFlow()
    val _learningOverview = MutableStateFlow(LearningOverviewDto())
    val learningOverview: StateFlow<LearningOverviewDto> = _learningOverview.asStateFlow()
    val _skillTests = MutableStateFlow<SkillTestResultDto?>(null)
    val skillTests: StateFlow<SkillTestResultDto?> = _skillTests.asStateFlow()
    val _growth = MutableStateFlow(GrowthOverviewDto())
    val growth: StateFlow<GrowthOverviewDto> = _growth.asStateFlow()
    val _growthSnapshots = MutableStateFlow<List<GrowthSnapshotDto>>(emptyList())
    val growthSnapshots: StateFlow<List<GrowthSnapshotDto>> = _growthSnapshots.asStateFlow()
    val _qualityReports = MutableStateFlow<List<QualityReportDto>>(emptyList())
    val qualityReports: StateFlow<List<QualityReportDto>> = _qualityReports.asStateFlow()
    val _skillTestSuite = MutableStateFlow<SkillTestRunDto?>(null)
    val skillTestSuite: StateFlow<SkillTestRunDto?> = _skillTestSuite.asStateFlow()
    val _skillTestAll = MutableStateFlow<SkillTestAllResultDto?>(null)
    val skillTestAll: StateFlow<SkillTestAllResultDto?> = _skillTestAll.asStateFlow()
    val _skillTestHistory = MutableStateFlow<List<SkillTestRunDto>>(emptyList())
    val skillTestHistory: StateFlow<List<SkillTestRunDto>> = _skillTestHistory.asStateFlow()
    val _comparisons = MutableStateFlow<List<ComparisonDto>>(emptyList())
    val comparisons: StateFlow<List<ComparisonDto>> = _comparisons.asStateFlow()
    val _dreamingLogs = MutableStateFlow<List<DreamingLogDto>>(emptyList())
    val dreamingLogs: StateFlow<List<DreamingLogDto>> = _dreamingLogs.asStateFlow()

    /* Phase 5：长篇小说记忆 */
    val _memoryOverview = MutableStateFlow(MemoryOverviewDto())
    val memoryOverview: StateFlow<MemoryOverviewDto> = _memoryOverview.asStateFlow()
    val _memoryCharacters = MutableStateFlow<List<MemoryCharacterDto>>(emptyList())
    val memoryCharacters: StateFlow<List<MemoryCharacterDto>> = _memoryCharacters.asStateFlow()
    val _memoryEvents = MutableStateFlow<List<MemoryEventDto>>(emptyList())
    val memoryEvents: StateFlow<List<MemoryEventDto>> = _memoryEvents.asStateFlow()
    val _memoryForeshadowing = MutableStateFlow<List<MemoryForeshadowDto>>(emptyList())
    val memoryForeshadowing: StateFlow<List<MemoryForeshadowDto>> = _memoryForeshadowing.asStateFlow()
    val _memoryProposals = MutableStateFlow<List<MemoryProposalDto>>(emptyList())
    val memoryProposals: StateFlow<List<MemoryProposalDto>> = _memoryProposals.asStateFlow()
    val _memoryConflicts = MutableStateFlow<List<MemoryConflictDto>>(emptyList())
    val memoryConflicts: StateFlow<List<MemoryConflictDto>> = _memoryConflicts.asStateFlow()
    val _memoryJobs = MutableStateFlow<List<MemoryJobDto>>(emptyList())
    val memoryJobs: StateFlow<List<MemoryJobDto>> = _memoryJobs.asStateFlow()
    val _memorySearch = MutableStateFlow<MemorySearchResponse?>(null)
    val memorySearch: StateFlow<MemorySearchResponse?> = _memorySearch.asStateFlow()
    val _memoryLoading = MutableStateFlow(false)
    val memoryLoading: StateFlow<Boolean> = _memoryLoading.asStateFlow()

    val _busy = MutableStateFlow(false)
    val busy: StateFlow<Boolean> = _busy.asStateFlow()
    val _detailLoading = MutableStateFlow(false)
    val detailLoading: StateFlow<Boolean> = _detailLoading.asStateFlow()

    fun readerPrefs() = repo.readerPrefs()
    fun saveReaderPrefs(p: NovelRepository.ReaderPrefs) = repo.saveReaderPrefs(p)
    fun bookmarks(novelId: String, chapterId: String) = repo.bookmarks(novelId, chapterId)
    fun toggleBookmark(novelId: String, chapterId: String, pos: Int) = repo.toggleBookmark(novelId, chapterId, pos)
    fun readingProgress(novelId: String) = repo.readingProgress(novelId)
    fun saveReadingProgress(novelId: String, chapterId: String, pos: Int) =
        repo.saveReadingProgress(novelId, chapterId, pos)

    private fun fail(e: Throwable, fallback: String = "操作失败") {
        _toast.tryEmit(e.message?.takeIf { it.isNotBlank() } ?: fallback)
    }

    fun loadShelf() = viewModelScope.launch {
        _shelfLoading.value = true
        repo.listNovels(search.takeIf { it.isNotBlank() }, sort, showArchived)
            .onSuccess { _novels.value = it }
            .onFailure { fail(it, "书架加载失败") }
        _shelfLoading.value = false
    }

    fun openNovel(id: String) = viewModelScope.launch {
        _detailLoading.value = true
        repo.getNovel(id)
            .onSuccess { r ->
                _novel.value = r.novel
                _bible.value = r.bible
                repo.bibles(id).onSuccess { _bibles.value = it }
                repo.characters(id).onSuccess {
                    _characters.value = it.characters
                    _relations.value = it.relations
                }
                repo.outlines(id).onSuccess { _outlines.value = it }
                repo.chapters(id).onSuccess { _chapters.value = it }
            }
            .onFailure { fail(it, "小说加载失败") }
        _detailLoading.value = false
    }

    fun loadAnnotationList(novelId: String) = viewModelScope.launch {
        repo.annotations(novelId, null).onSuccess { list ->
            _annotations.value = list
            list.filter { it.status == "applying" && !it.revisionTaskId.isNullOrBlank() }.forEach { a ->
                watchAnnotationRevision(novelId, a.chapterId, a.id, a.revisionTaskId!!) {}
            }
        }
    }

    fun loadChapter(novelId: String, chapterId: String) = viewModelScope.launch {
        repo.chapterDetail(novelId, chapterId)
            .onSuccess { r ->
                _chapter.value = r.chapter
                _versions.value = r.versions
                _chapters.value = _chapters.value.map { if (it.id == chapterId) r.chapter else it }
            }
            .onFailure { fail(it, "章节加载失败") }
        repo.annotations(novelId, chapterId)
            .onSuccess { list ->
                _annotations.value = list
                // 重新进入阅读器时，继续跟进还在改的批注任务，不让状态停在「修改中」
                list.filter { it.status == "applying" && !it.revisionTaskId.isNullOrBlank() }.forEach { a ->
                    watchAnnotationRevision(novelId, chapterId, a.id, a.revisionTaskId!!) {}
                }
            }
    }

    /**
     * 后台写完后按对应的 revision task 状态判成功/失败并自动停。
     * 不看历史版本数量：已有 v1 的章节重写失败时，必须明确报失败。
     */
    fun watchWriting(novelId: String, chapterId: String, taskId: String? = null) = viewModelScope.launch {
        repeat(180) {
            delay(2000)
            val r = repo.chapterDetail(novelId, chapterId).getOrNull() ?: return@launch
            _chapter.value = r.chapter
            _versions.value = r.versions
            if (taskId != null) {
                val task = repo.revisionTask(novelId, taskId).getOrNull()
                val outcome = NovelWriteStatus.judge(task)
                if (outcome != WriteOutcome.RUNNING) {
                    repo.chapters(novelId).onSuccess { _chapters.value = it }
                    repo.annotations(novelId, chapterId).onSuccess { _annotations.value = it }
                    _toast.tryEmit(NovelWriteStatus.message(task, r.versions.size))
                    if (outcome == WriteOutcome.FAILED) {
                        val detail = task?.error?.takeIf { it.isNotBlank() } ?: "未知原因"
                        _toast.tryEmit("写作失败：$detail（旧正文和旧版本都还在）")
                    }
                    return@launch
                }
                return@repeat
            }
            // 兜底（旧服务端没返回 task_id 时）：章节回到非 writing 状态才停。
            if (r.chapter.status != "writing" && r.chapter.status != "revising") {
                repo.chapters(novelId).onSuccess { _chapters.value = it }
                _toast.tryEmit("章节状态已更新，请刷新确认")
                return@launch
            }
        }
        _toast.tryEmit("写作还在进行，稍后刷新看看")
    }

    fun createNovel(title: String, genre: String?, summary: String?, onDone: (String) -> Unit) =
        viewModelScope.launch {
            _busy.value = true
            repo.createNovel(title, genre, summary)
                .onSuccess { onDone(it.id); loadShelf() }
                .onFailure { fail(it, "新建失败") }
            _busy.value = false
        }

    fun patchNovel(id: String, body: NovelPatchRequest, onDone: (() -> Unit)? = null) =
        viewModelScope.launch {
            _busy.value = true
            repo.patchNovel(id, body)
                .onSuccess { _novel.value = it; loadShelf(); _toast.tryEmit("已保存"); onDone?.invoke() }
                .onFailure { fail(it) }
            _busy.value = false
        }

    fun archiveNovel(id: String, onDone: () -> Unit) = viewModelScope.launch {
        repo.archiveNovel(id)
            .onSuccess { _toast.tryEmit("已收进归档"); onDone(); loadShelf() }
            .onFailure { fail(it) }
    }

    fun deleteNovelPermanently(id: String, onDone: () -> Unit) = viewModelScope.launch {
        repo.deleteNovelPermanently(id)
            .onSuccess { _toast.tryEmit("已永久删除"); onDone(); loadShelf() }
            .onFailure { fail(it) }
    }

    fun unarchiveNovel(id: String) = viewModelScope.launch {
        repo.unarchiveNovel(id)
            .onSuccess { _toast.tryEmit("已恢复"); loadShelf() }
            .onFailure { fail(it) }
    }

    fun saveBible(id: String, content: JsonObject, note: String? = null) = viewModelScope.launch {
        _busy.value = true
        repo.saveBible(id, content, note)
            .onSuccess { _bible.value = it; repo.bibles(id).onSuccess { l -> _bibles.value = l }; _toast.tryEmit("企划已存新版本") }
            .onFailure { fail(it) }
        _busy.value = false
    }

    fun organizeBible(id: String, discussion: String) = viewModelScope.launch {
        _busy.value = true
        repo.organizeBible(id, discussion)
            .onSuccess { _bible.value = it; repo.bibles(id).onSuccess { l -> _bibles.value = l }; _toast.tryEmit("已整理成企划") }
            .onFailure { fail(it, "整理失败") }
        _busy.value = false
    }

    fun saveCharacter(id: String, body: CharacterSaveRequest) = viewModelScope.launch {
        repo.saveCharacter(id, body)
            .onSuccess { repo.characters(id).onSuccess { r -> _characters.value = r.characters; _relations.value = r.relations }; _toast.tryEmit("人物已保存") }
            .onFailure { fail(it) }
    }

    fun deleteCharacter(id: String, cid: String) = viewModelScope.launch {
        repo.deleteCharacter(id, cid)
            .onSuccess { repo.characters(id).onSuccess { r -> _characters.value = r.characters; _relations.value = r.relations } }
            .onFailure { fail(it) }
    }

    fun saveRelation(id: String, body: RelationSaveRequest) = viewModelScope.launch {
        repo.saveRelation(id, body)
            .onSuccess { repo.characters(id).onSuccess { r -> _characters.value = r.characters; _relations.value = r.relations }; _toast.tryEmit("关系已保存") }
            .onFailure { fail(it) }
    }

    fun saveOutline(id: String, body: OutlineSaveRequest) = viewModelScope.launch {
        repo.saveOutline(id, body)
            .onSuccess { repo.outlines(id).onSuccess { _outlines.value = it }; _toast.tryEmit("大纲已保存") }
            .onFailure { fail(it) }
    }

    fun createChapter(id: String, body: ChapterCreateRequest, onDone: (String) -> Unit) = viewModelScope.launch {
        _busy.value = true
        repo.createChapter(id, body)
            .onSuccess { repo.chapters(id).onSuccess { _chapters.value = it }; onDone(it.id) }
            .onFailure { fail(it) }
        _busy.value = false
    }

    fun patchChapter(id: String, cid: String, body: ChapterPatchRequest) = viewModelScope.launch {
        repo.patchChapter(id, cid, body)
            .onSuccess { repo.chapters(id).onSuccess { _chapters.value = it }; _toast.tryEmit("已保存") }
            .onFailure { fail(it) }
    }

    fun saveChapterContent(id: String, cid: String, content: String, onDone: (() -> Unit)? = null) =
        viewModelScope.launch {
            _busy.value = true
            repo.saveChapterContent(id, cid, content)
                .onSuccess { r ->
                    _chapter.value = r.chapter
                    r.version?.let { v ->
                        _versions.value = listOf(v) + _versions.value.filter { it.id != v.id }
                        _toast.tryEmit("已存为新版本 v${v.versionNo}")
                    }
                    repo.chapters(id).onSuccess { _chapters.value = it }
                    onDone?.invoke()
                }
                .onFailure { fail(it) }
            _busy.value = false
        }

    fun writeChapter(id: String, cid: String) = viewModelScope.launch {
        repo.writeChapter(id, cid)
            .onSuccess { accepted ->
                _chapter.value = _chapter.value?.copy(status = "writing")
                _toast.tryEmit("已交给 AI 创作")
                // 用服务端返回的 revision task ID 跟踪本轮结果，不以历史版本数量判成功。
                watchWriting(id, cid, accepted.taskId)
            }
            .onFailure { fail(it) }
    }

    fun restoreVersion(id: String, cid: String, versionId: String, onDone: (() -> Unit)? = null) =
        viewModelScope.launch {
            _busy.value = true
            repo.restoreVersion(id, cid, versionId)
                .onSuccess {
                    _toast.tryEmit("已恢复为 v${it.versionNo}（原有版本都在）")
                    loadChapter(id, cid)
                    onDone?.invoke()
                }
                .onFailure { fail(it) }
            _busy.value = false
        }

    fun createAnnotation(id: String, body: AnnotationCreateRequest, onDone: ((String) -> Unit)? = null) =
        viewModelScope.launch {
            _busy.value = true
            repo.createAnnotation(id, body)
                .onSuccess { a ->
                    _annotations.value = listOf(a) + _annotations.value
                    _toast.tryEmit("批注已记下")
                    onDone?.invoke(a.id)
                }
                .onFailure { fail(it) }
            _busy.value = false
        }

    fun patchAnnotation(id: String, aid: String, status: String) = viewModelScope.launch {
        repo.patchAnnotation(id, aid, status)
            .onSuccess { a -> _annotations.value = _annotations.value.map { if (it.id == aid) a else it } }
            .onFailure { fail(it) }
    }

    fun deleteAnnotation(id: String, aid: String) = viewModelScope.launch {
        repo.deleteAnnotation(id, aid)
            .onSuccess { _annotations.value = _annotations.value.filter { it.id != aid } }
            .onFailure { fail(it) }
    }

    /* ───────── Phase 2 ───────── */

    fun loadSkills() = viewModelScope.launch {
        repo.novelSkills()
            .onSuccess {
                _recommendedSkills.value = it.recommended
                _installedSkills.value = it.skills
            }
            .onFailure { fail(it, "Skill 列表加载失败") }
    }

    fun installSkill(name: String, approved: Boolean = false) = viewModelScope.launch {
        _busy.value = true
        repo.installSkill(com.myclaw.app.data.NovelSkillInstallRequest(name = name, approved = approved))
            .onSuccess { loadSkills(); _toast.tryEmit("已安装 $name") }
            .onFailure { fail(it, "安装失败") }
        _busy.value = false
    }

    fun skillAction(sid: String, action: String) = viewModelScope.launch {
        _busy.value = true
        repo.skillAction(sid, action)
            .onSuccess { loadSkills(); _toast.tryEmit("${action} 成功") }
            .onFailure { fail(it) }
        _busy.value = false
    }

    private var pollingJobId: String? = null

    fun loadPhase2(novelId: String) = viewModelScope.launch {
        repo.consistencyReportsAndJobs(novelId).onSuccess { resp ->
            _reports.value = resp.reports
            val active = resp.jobs.firstOrNull { it.isActive }
            when {
                active != null -> { _checkJob.value = active; beginPolling(novelId, active) }
                _checkJob.value == null -> _checkJob.value = resp.jobs.firstOrNull { it.status == "failed" }
            }
        }
        repo.foreshadows(novelId).onSuccess { _foreshadows.value = it }
        repo.timeline(novelId).onSuccess { _timeline.value = it }
    }

    fun runConsistencyCheck(novelId: String, chapterId: String? = null) = viewModelScope.launch {
        if (_busy.value) return@launch
        _busy.value = true
        _checkJob.value = null
        repo.startConsistencyCheck(novelId, chapterId)
            .onSuccess { job -> _checkJob.value = job; beginPolling(novelId, job) }
            .onFailure { _busy.value = false; fail(it, "检查失败") }
    }

    /** 常识与逻辑七维专项审查：只出报告，作者逐项确认前不改正式正文。 */
    fun runCommonsenseReview(novelId: String, chapterId: String?) = viewModelScope.launch {
        if (_busy.value) return@launch
        _busy.value = true
        repo.commonsenseReview(novelId, chapterId)
            .onSuccess { r ->
                _reports.value = listOf(r) + _reports.value.filter { it.id != r.id }
                _toast.tryEmit(
                    if (r.summary.complete == false) "七维审查完成但不完整：${r.summary.needsManual.joinToString("、")} 需人工检查"
                    else "七维审查完成：${r.items.size} 个问题待你确认"
                )
            }
            .onFailure { fail(it, "常识审查失败") }
        _busy.value = false
    }

    fun fixConsistency(novelId: String, reportId: String, indices: List<Int>, chapterId: String? = null) = viewModelScope.launch {
        if (_busy.value) return@launch
        _busy.value = true
        repo.fixConsistency(novelId, reportId, indices, chapterId)
            .onSuccess { job -> _checkJob.value = job; beginPolling(novelId, job) }
            .onFailure { _busy.value = false; fail(it, "发起修订失败") }
    }

    fun markConsistencyItem(novelId: String, reportId: String, index: Int, status: String) = viewModelScope.launch {
        repo.patchConsistencyItem(novelId, reportId, index, status)
            .onSuccess { r ->
                _reports.value = _reports.value.map { if (it.id == r.id) r else it }
                _toast.tryEmit(
                    when (status) {
                        "ignored" -> "已忽略这条"
                        "confirmed" -> "已确认，可进入修订"
                        "resolved" -> "已标为已处理"
                        else -> "已恢复待处理"
                    }
                )
            }
            .onFailure { fail(it, "标记失败") }
    }

    fun deleteConsistencyItem(novelId: String, reportId: String, index: Int) = viewModelScope.launch {
        repo.deleteConsistencyItem(novelId, reportId, index)
            .onSuccess { r ->
                _reports.value = _reports.value.map { if (it.id == r.id) r else it }
                _toast.tryEmit("已删除这条检查项")
            }
            .onFailure { fail(it, "删除失败") }
    }

    private suspend fun refreshAfterJob(novelId: String) {
        repo.consistencyReportsAndJobs(novelId).onSuccess { resp ->
            _reports.value = resp.reports
            val active = resp.jobs.firstOrNull { it.isActive }
            if (active != null) {
                _checkJob.value = active
                beginPolling(novelId, active)
            } else if (_checkJob.value == null) {
                _checkJob.value = resp.jobs.firstOrNull { it.status == "failed" }
            }
        }
        repo.foreshadows(novelId).onSuccess { _foreshadows.value = it }
        repo.timeline(novelId).onSuccess { _timeline.value = it }
    }

    /** 轮询检查/修订任务：每 0.6~1.5 秒刷新阶段与百分比，直到完成或失败。 */
    private fun beginPolling(novelId: String, initial: ConsistencyJobDto) {
        if (pollingJobId == initial.id) return
        pollingJobId = initial.id
        viewModelScope.launch {
            var wait = 600L
            try {
                while (isActive) {
                    delay(wait)
                    wait = (wait + 200L).coerceAtMost(1500L)
                    val job = repo.consistencyJob(novelId, initial.id).getOrNull()
                    if (job == null) {
                        _busy.value = false
                        _toast.tryEmit((if (initial.kind == "fix") "修订" else "检查") + "进度查询失败")
                        break
                    }
                    _checkJob.value = job
                    if (!job.isActive) {
                        _busy.value = false
                        if (job.status == "done") {
                            if (job.kind == "fix") {
                                _toast.tryEmit(job.message ?: "修订完成，已生成新版本；旧版仍可回退")
                                repo.chapters(novelId).onSuccess { _chapters.value = it }
                            }
                            refreshAfterJob(novelId)
                            if (job.kind == "check") {
                                val c = _reports.value.firstOrNull()?.summary?.counts
                                _toast.tryEmit(if (c != null) "检查完成：确定错误 ${c.error}、高风险 ${c.highRisk}" else "检查完成")
                            }
                        } else {
                            _toast.tryEmit((if (job.kind == "fix") "修订失败：" else "检查失败：") + (job.error ?: "未知错误"))
                            refreshAfterJob(novelId)
                        }
                        break
                    }
                }
            } finally {
                if (pollingJobId == initial.id) pollingJobId = null
            }
        }
    }

    fun addForeshadow(novelId: String, title: String, detail: String?) = viewModelScope.launch {
        repo.addForeshadow(novelId, ForeshadowCreateRequest(title = title, detail = detail))
            .onSuccess { _foreshadows.value = listOf(it) + _foreshadows.value; _toast.tryEmit("伏笔已记下") }
            .onFailure { fail(it) }
    }

    fun setForeshadowStatus(novelId: String, fid: String, status: String) = viewModelScope.launch {
        repo.patchForeshadow(novelId, fid, status)
            .onSuccess { _foreshadows.value = _foreshadows.value.map { if (it.id == fid) it.copy(status = status) else it } }
            .onFailure { fail(it) }
    }

    fun addTimeline(novelId: String, title: String, eventTime: String?, detail: String?) = viewModelScope.launch {
        repo.addTimeline(novelId, TimelineCreateRequest(title = title, eventTime = eventTime, detail = detail))
            .onSuccess { _timeline.value = _timeline.value + it; _toast.tryEmit("时间线已记下") }
            .onFailure { fail(it) }
    }

    fun summarizeChapter(novelId: String, cid: String) = viewModelScope.launch {
        _busy.value = true
        repo.summarize(novelId, cid)
            .onSuccess { r ->
                _toast.tryEmit(r.summary?.let { "摘要已保存：$it" } ?: "摘要已保存")
                loadChapter(novelId, cid)
                loadPhase2(novelId)
            }
            .onFailure { fail(it, "摘要失败") }
        _busy.value = false
    }

    /* ───────── Phase 3 ───────── */

    fun loadPhase3(novelId: String) = viewModelScope.launch {
        repo.researchList(novelId).onSuccess { _research.value = it }
        repo.techniques(novelId).onSuccess { _techniques.value = it }
        repo.feedback(novelId).onSuccess { _feedback.value = it }
        repo.learning(novelId).onSuccess { r ->
            _learning.value = r.logs
            _learningOverview.value = r.overview
        }
    }

    fun addResearch(
        novelId: String,
        body: ResearchCreateRequest,
        onDone: (() -> Unit)? = null,
    ) = viewModelScope.launch {
        _busy.value = true
        repo.addResearch(novelId, body)
            .onSuccess { _research.value = listOf(it) + _research.value; _toast.tryEmit("资料已记下"); onDone?.invoke() }
            .onFailure { fail(it, "资料保存失败") }
        _busy.value = false
    }

    fun analyzeResearch(novelId: String, rid: String, legalConfirmed: Boolean = false) = viewModelScope.launch {
        _busy.value = true
        repo.analyzeResearch(novelId, rid, legalConfirmed)
            .onSuccess { r ->
                _research.value = _research.value.map { if (it.id == rid) r.source else it }
                loadPhase3(novelId)
                _toast.tryEmit("提炼出 ${r.techniques.size} 张技法卡")
            }
            .onFailure { fail(it, "提炼失败") }
        _busy.value = false
    }

    fun confirmResearch(novelId: String, rid: String, note: String? = null) = viewModelScope.launch {
        repo.confirmResearch(novelId, rid, note)
            .onSuccess { s ->
                _research.value = _research.value.map { if (it.id == rid) s else it }
                _toast.tryEmit("已确认合法使用")
            }
            .onFailure { fail(it, "确认失败") }
    }

    fun deleteResearch(novelId: String, rid: String, approved: Boolean) = viewModelScope.launch {
        repo.deleteResearch(novelId, rid, approved)
            .onSuccess { _research.value = _research.value.filter { it.id != rid }; loadPhase3(novelId); _toast.tryEmit("资料已删除") }
            .onFailure { fail(it) }
    }

    fun addTechnique(novelId: String, body: TechniqueCreateRequest, onDone: (() -> Unit)? = null) = viewModelScope.launch {
        repo.addTechnique(novelId, body)
            .onSuccess { _techniques.value = listOf(it) + _techniques.value; _toast.tryEmit("技法卡已存"); onDone?.invoke() }
            .onFailure { fail(it) }
    }

    fun deleteTechnique(novelId: String, tid: String, approved: Boolean) = viewModelScope.launch {
        repo.deleteTechnique(novelId, tid, approved)
            .onSuccess { _techniques.value = _techniques.value.filter { it.id != tid }; _toast.tryEmit("已删除") }
            .onFailure { fail(it) }
    }

    fun addFeedback(novelId: String, kind: String, content: String) = viewModelScope.launch {
        repo.addFeedback(novelId, FeedbackCreateRequest(kind = kind, content = content))
            .onSuccess { _feedback.value = listOf(it) + _feedback.value; _toast.tryEmit("记下了") }
            .onFailure { fail(it) }
    }

    fun extractLearning(novelId: String) = viewModelScope.launch {
        _busy.value = true
        repo.extractLearning(novelId)
            .onSuccess { r ->
                loadPhase3(novelId)
                _toast.tryEmit(if (r.logs.isEmpty()) (r.note ?: "暂时没有可提炼的反馈") else "归纳出 ${r.logs.size} 条候选经验，等你批准")
            }
            .onFailure { fail(it, "提炼失败") }
        _busy.value = false
    }

    fun setLearningStatus(novelId: String, lid: String, status: String, approved: Boolean = false) = viewModelScope.launch {
        repo.learningStatus(novelId, lid, status, approved)
            .onSuccess { l ->
                l?.let { x -> _learning.value = _learning.value.map { if (it.id == lid) x else it } }
                loadPhase3(novelId)
                _toast.tryEmit("已更新")
            }
            .onFailure { fail(it) }
    }

    fun rollbackLearning(novelId: String, lid: String) = viewModelScope.launch {
        repo.learningRollback(novelId, lid)
            .onSuccess { l ->
                l?.let { x -> _learning.value = _learning.value.map { if (it.id == lid) x else it } }
                loadPhase3(novelId)
                _toast.tryEmit("已回滚，记录留着可查")
            }
            .onFailure { fail(it) }
    }

    fun skillDraft(novelId: String) = viewModelScope.launch {
        _busy.value = true
        repo.skillDraft(novelId)
            .onSuccess { r ->
                r.baseline?.let { _skillTests.value = it }
                loadPhase3(novelId)
                _toast.tryEmit(if (r.logs.isEmpty()) (r.note ?: "还没足够反馈") else "生成 ${r.logs.size} 份 Skill 改进草稿")
            }
            .onFailure { fail(it) }
        _busy.value = false
    }

    fun applySkillImprovement(novelId: String, lid: String, approved: Boolean = false) = viewModelScope.launch {
        repo.applySkillImprovement(novelId, lid, approved)
            .onSuccess { r ->
                loadPhase3(novelId)
                _toast.tryEmit(r.note ?: "已处理")
            }
            .onFailure { fail(it) }
    }

    fun runSkillTests(skill: String = "chapter-writer") = viewModelScope.launch {
        repo.skillTests(skill)
            .onSuccess { r ->
                _skillTests.value = r
                _toast.tryEmit(if (r.passed) "测试全过" else "有 ${r.checks.count { !it.ok }} 项没过")
            }
            .onFailure { fail(it) }
    }

    /* ───────── Phase 4：质量评估 / Skill 自测 / 模型对比 / Dreaming / 成长记录 ───────── */

    fun loadPhase4(novelId: String) = viewModelScope.launch {
        repo.growth(novelId).onSuccess { r ->
            _growth.value = r.overview
            _growthSnapshots.value = r.snapshots
        }
        repo.qualityReports(novelId).onSuccess { _qualityReports.value = it }
        repo.comparisons(novelId).onSuccess { _comparisons.value = it }
        repo.dreamingLogs(novelId).onSuccess { _dreamingLogs.value = it }
        repo.skillTestSuite().onSuccess { r ->
            _skillTestSuite.value = r.result
            _skillTestHistory.value = r.history
        }
        repo.runAllSkillTests().onSuccess { _skillTestAll.value = it }
    }

    fun saveGrowthSnapshot(novelId: String) = viewModelScope.launch {
        repo.saveGrowthSnapshot(novelId)
            .onSuccess { _toast.tryEmit("已记下这次成长快照") }
            .onFailure { fail(it) }
        loadPhase4(novelId)
    }

    fun evaluateQuality(novelId: String, chapterId: String) = viewModelScope.launch {
        _busy.value = true
        repo.evaluateQuality(novelId, chapterId)
            .onSuccess { r ->
                _qualityReports.value = listOf(r) + _qualityReports.value
                _toast.tryEmit("评估完成，综合 ${r.overall} 分")
            }
            .onFailure { fail(it, "评估失败") }
        _busy.value = false
    }

    fun runSkillTestSuite(skill: String? = null) = viewModelScope.launch {
        repo.skillTestSuite(skill)
            .onSuccess { r ->
                _skillTestSuite.value = r.result
                _skillTestHistory.value = r.history
                _toast.tryEmit(if (r.result.passed) "全部通过（${r.result.score} 分）" else "有 ${r.result.checks.count { !it.ok }} 项没过")
            }
            .onFailure { fail(it) }
    }

    fun runAllSkillTests() = viewModelScope.launch {
        repo.runAllSkillTests()
            .onSuccess { r ->
                _skillTestAll.value = r
                _toast.tryEmit("${r.passed}/${r.total} 个 Skill 通过")
            }
            .onFailure { fail(it) }
    }

    fun compareModels(novelId: String, body: CompareRequest) = viewModelScope.launch {
        _busy.value = true
        repo.compareModels(novelId, body)
            .onSuccess { r ->
                _comparisons.value = listOf(r) + _comparisons.value
                _toast.tryEmit("对比完成，${r.items.count { it.ok }} 份可用")
            }
            .onFailure { fail(it, "对比失败") }
        _busy.value = false
    }

    fun selectComparison(novelId: String, cid: String, itemId: String, approved: Boolean = true) = viewModelScope.launch {
        repo.selectComparison(novelId, cid, itemId, approved)
            .onSuccess { r ->
                if (r.chapterId != null) loadChapter(novelId, r.chapterId)
                loadPhase4(novelId)
                _toast.tryEmit("已存为该章新版本，原稿还在")
            }
            .onFailure { fail(it) }
    }

    fun runDreaming(novelId: String) = viewModelScope.launch {
        _busy.value = true
        repo.runDreaming(novelId)
            .onSuccess { r ->
                _dreamingLogs.value = listOf(r) + _dreamingLogs.value
                _toast.tryEmit("整理出 ${r.suggestions.size} 条候选建议")
            }
            .onFailure { fail(it, "整理失败") }
        _busy.value = false
    }

    /* ───────── Phase 5：长篇小说记忆 ───────── */

    fun loadMemory(novelId: String) = viewModelScope.launch {
        _memoryLoading.value = true
        repo.memoryOverview(novelId)
            .onSuccess { _memoryOverview.value = it }
            .onFailure { fail(it, "记忆总览加载失败") }
        repo.memoryCharacters(novelId).onSuccess { _memoryCharacters.value = it }
        repo.memoryEvents(novelId).onSuccess { _memoryEvents.value = it }
        repo.memoryForeshadowing(novelId).onSuccess { _memoryForeshadowing.value = it }
        repo.memoryProposals(novelId).onSuccess { _memoryProposals.value = it }
        repo.memoryConflicts(novelId).onSuccess { _memoryConflicts.value = it }
        repo.memoryJobs(novelId).onSuccess { _memoryJobs.value = it }
        _memoryLoading.value = false
    }

    fun searchMemory(novelId: String, query: String) = viewModelScope.launch {
        if (query.isBlank()) return@launch
        _memoryLoading.value = true
        repo.memorySearch(novelId, query.trim())
            .onSuccess { _memorySearch.value = it }
            .onFailure { fail(it, "记忆搜索失败") }
        _memoryLoading.value = false
    }

    fun clearMemorySearch() { _memorySearch.value = null }

    fun acceptMemoryProposal(novelId: String, pid: String) = viewModelScope.launch {
        _busy.value = true
        repo.acceptMemoryProposal(novelId, pid)
            .onSuccess { _toast.tryEmit("已接受，记忆已更新"); loadMemory(novelId) }
            .onFailure { fail(it, "接受失败") }
        _busy.value = false
    }

    fun rejectMemoryProposal(novelId: String, pid: String) = viewModelScope.launch {
        _busy.value = true
        repo.rejectMemoryProposal(novelId, pid)
            .onSuccess { _toast.tryEmit("已拒绝，原记忆保持不变"); loadMemory(novelId) }
            .onFailure { fail(it, "拒绝失败") }
        _busy.value = false
    }

    fun modifyMemoryProposal(novelId: String, pid: String, proposedData: JsonObject) = viewModelScope.launch {
        _busy.value = true
        repo.modifyMemoryProposal(novelId, pid, proposedData)
            .onSuccess { _toast.tryEmit("已按修改后的内容保存"); loadMemory(novelId) }
            .onFailure { fail(it, "保存失败") }
        _busy.value = false
    }

    fun updateMemoryItem(novelId: String, itemId: String, body: com.myclaw.app.data.MemoryItemPatchRequest) = viewModelScope.launch {
        _busy.value = true
        repo.patchMemoryItem(novelId, itemId, body)
            .onSuccess { _toast.tryEmit("记忆已修正"); loadMemory(novelId) }
            .onFailure { fail(it, "修正失败") }
        _busy.value = false
    }

    fun rebuildMemory(novelId: String, chapterId: String? = null) = viewModelScope.launch {
        _busy.value = true
        repo.rebuildMemory(novelId, chapterId)
            .onSuccess { jobs ->
                _toast.tryEmit("已加入重建队列（${jobs.size} 章）")
                repo.memoryJobs(novelId).onSuccess { _memoryJobs.value = it }
                repo.memoryOverview(novelId).onSuccess { _memoryOverview.value = it }
            }
            .onFailure { fail(it, "重建失败") }
        _busy.value = false
    }

    fun retryMemoryJob(novelId: String, jobId: String) = viewModelScope.launch {
        _busy.value = true
        repo.retryMemoryJob(novelId, jobId)
            .onSuccess { _toast.tryEmit("已重新排队"); loadMemory(novelId) }
            .onFailure { fail(it, "重试失败") }
        _busy.value = false
    }

    /** 提交批注给 AI 修改：立刻返回任务并在后台轮询进度；完成后回传结果，界面展示正文/新版本/失败原因。 */
    fun applyAnnotation(
        id: String,
        aid: String,
        branchFromStale: Boolean = false,
        onResult: (RevisionResult) -> Unit,
    ) = viewModelScope.launch {
        _annotations.value = _annotations.value.map { if (it.id == aid) it.copy(status = "applying") else it }
        repo.applyAnnotation(id, aid, branchFromStale, background = true)
            .onSuccess { r ->
                val tid = r.taskId
                if (r.pending && tid != null) {
                    r.task?.let { t -> _revisionTasks.value = _revisionTasks.value + (aid to t) }
                    watchAnnotationRevision(id, _chapter.value?.id, aid, tid, onResult)
                } else {
                    onResult(r)
                    if (r.ok) loadChapter(id, _chapter.value?.id ?: "") else refreshAnnotations(id)
                }
            }
            .onFailure {
                fail(it, "修改失败")
                refreshAnnotations(id)
            }
    }

    private fun refreshAnnotations(novelId: String) = viewModelScope.launch {
        val cid = _chapter.value?.id
        repo.annotations(novelId, cid).onSuccess { _annotations.value = it }
    }

    /** 轮询批注修改任务：实时更新进度，终态后刷新批注与章节版本并回调结果。 */
    private fun watchAnnotationRevision(
        novelId: String,
        chapterId: String?,
        aid: String,
        taskId: String,
        onResult: (RevisionResult) -> Unit,
    ) = viewModelScope.launch {
        if (!watchedRevisionTasks.add(taskId)) return@launch
        try {
            var wait = 700L
            while (isActive) {
                val t = repo.revisionTask(novelId, taskId).getOrNull()
                if (t == null) {
                    _revisionTasks.value = _revisionTasks.value - aid
                    fail(IllegalStateException("批注修改进度查询失败，请刷新看看"), "修改状态查询失败")
                    break
                }
                _revisionTasks.value = _revisionTasks.value + (aid to t)
                if (t.status != "queued" && t.status != "running") {
                    val cid = chapterId ?: _chapter.value?.id
                    val detail = cid?.let { repo.chapterDetail(novelId, it).getOrNull() }
                    if (detail != null) {
                        _chapter.value = detail.chapter
                        _versions.value = detail.versions
                        _chapters.value = _chapters.value.map { if (it.id == detail.chapter.id) detail.chapter else it }
                    }
                    val list = cid?.let { repo.annotations(novelId, it).getOrNull() }
                    if (list != null) _annotations.value = list
                    val anno = list?.firstOrNull { it.id == aid } ?: _annotations.value.firstOrNull { it.id == aid }
                    _revisionTasks.value = _revisionTasks.value - aid
                    if (t.status == "done") {
                        val version = detail?.versions?.firstOrNull { it.id == t.resultVersionId }
                            ?: detail?.versions?.firstOrNull { it.id == detail?.chapter?.currentVersionId }
                        onResult(RevisionResult(ok = true, version = version, task = t, taskId = t.id))
                    } else {
                        val msg = t.error?.takeIf { it.isNotBlank() }
                            ?: annotationErrorText(anno?.aiResult)
                            ?: "AI 修改失败"
                        onResult(RevisionResult(ok = false, error = msg, code = "failed", task = t, taskId = t.id))
                    }
                    break
                }
                delay(wait)
                wait = (wait + 150L).coerceAtMost(1200L)
            }
        } finally {
            watchedRevisionTasks.remove(taskId)
        }
    }

    private fun annotationErrorText(aiResult: kotlinx.serialization.json.JsonElement?): String? {
        val obj = aiResult as? JsonObject ?: return null
        return (obj["error"] ?: obj["message"])?.let { el ->
            (el as? kotlinx.serialization.json.JsonPrimitive)?.contentOrNull
        }
    }
}
