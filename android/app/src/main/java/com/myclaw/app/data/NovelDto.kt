package com.myclaw.app.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/* ───────────── 小说 ───────────── */

@Serializable
data class NovelDto(
    val id: String,
    @SerialName("user_id") val userId: String? = null,
    val title: String,
    val genre: String? = null,
    val summary: String? = null,
    @SerialName("cover_path") val coverPath: String? = null,
    val status: String = "draft",
    @SerialName("chapter_count") val chapterCount: Int = 0,
    @SerialName("done_count") val doneCount: Int = 0,
    @SerialName("created_at") val createdAt: Long = 0,
    @SerialName("updated_at") val updatedAt: Long = 0,
    @SerialName("archived_at") val archivedAt: Long? = null,
)

@Serializable data class NovelListResponse(val novels: List<NovelDto> = emptyList())
@Serializable data class NovelResponse(val novel: NovelDto, val bible: BibleDto? = null)
@Serializable data class NovelCreateRequest(val title: String, val genre: String? = null, val summary: String? = null)
@Serializable data class NovelPatchRequest(
    val title: String? = null, val genre: String? = null, val summary: String? = null,
    @SerialName("cover_path") val coverPath: String? = null, val status: String? = null,
)
@Serializable data class SimpleNovelOk(val ok: Boolean = true, val archived: Boolean = false)

/* ───────────── 企划 ───────────── */

@Serializable
data class BibleDto(
    val id: String,
    @SerialName("novel_id") val novelId: String,
    @SerialName("version_no") val versionNo: Int,
    val content: JsonObject = JsonObject(emptyMap()),
    @SerialName("change_note") val changeNote: String? = null,
    val source: String = "user",
    @SerialName("is_current") val isCurrent: Boolean = false,
    @SerialName("created_at") val createdAt: Long = 0,
)

@Serializable data class BibleResponse(val bible: BibleDto? = null)
@Serializable data class BibleListResponse(val bibles: List<BibleDto> = emptyList())
@Serializable data class BibleSaveRequest(val content: JsonObject, @SerialName("change_note") val changeNote: String? = null)
@Serializable data class BibleOrganizeRequest(val discussion: String)

/* ───────────── 人物 / 关系 ───────────── */

@Serializable
data class CharacterDto(
    val id: String,
    @SerialName("novel_id") val novelId: String,
    val name: String,
    val role: String? = null,
    val profile: JsonObject = JsonObject(emptyMap()),
    @SerialName("sort_order") val sortOrder: Int = 0,
)

@Serializable
data class RelationDto(
    val id: String,
    @SerialName("novel_id") val novelId: String,
    @SerialName("from_id") val fromId: String,
    @SerialName("to_id") val toId: String,
    val relation: String,
    val note: String? = null,
)

@Serializable data class CharacterSaveRequest(val id: String? = null, val name: String, val role: String? = null, val profile: JsonObject = JsonObject(emptyMap()), @SerialName("sort_order") val sortOrder: Int = 0)
@Serializable data class RelationSaveRequest(val id: String? = null, @SerialName("from_id") val fromId: String, @SerialName("to_id") val toId: String, val relation: String, val note: String? = null)
@Serializable data class CharactersResponse(val characters: List<CharacterDto> = emptyList(), val relations: List<RelationDto> = emptyList())
@Serializable data class CharacterResponse(val character: CharacterDto)
@Serializable data class RelationResponse(val relation: RelationDto)

/* ───────────── 大纲 ───────────── */

@Serializable
data class OutlineDto(
    val id: String,
    @SerialName("novel_id") val novelId: String,
    val kind: String,
    @SerialName("parent_id") val parentId: String? = null,
    val title: String,
    val content: String? = null,
    @SerialName("sort_order") val sortOrder: Int = 0,
)

@Serializable data class OutlineSaveRequest(val id: String? = null, val kind: String = "chapter", @SerialName("parent_id") val parentId: String? = null, val title: String, val content: String? = null, @SerialName("sort_order") val sortOrder: Int = 0)
@Serializable data class OutlinesResponse(val outlines: List<OutlineDto> = emptyList())
@Serializable data class OutlineResponse(val outline: OutlineDto)

/* ───────────── 章节 / 版本 ───────────── */

@Serializable
data class ChapterDto(
    val id: String,
    @SerialName("novel_id") val novelId: String,
    @SerialName("chapter_no") val chapterNo: Int,
    val title: String? = null,
    val outline: String? = null,
    val status: String = "outline",
    @SerialName("current_version_id") val currentVersionId: String? = null,
    @SerialName("word_count") val wordCount: Int = 0,
    @SerialName("created_at") val createdAt: Long = 0,
    @SerialName("updated_at") val updatedAt: Long = 0,
)

@Serializable
data class VersionDto(
    val id: String,
    @SerialName("novel_id") val novelId: String,
    @SerialName("chapter_id") val chapterId: String,
    @SerialName("version_no") val versionNo: Int,
    @SerialName("parent_version_id") val parentVersionId: String? = null,
    val source: String,
    val reason: String? = null,
    val content: String,
    val summary: String? = null,
    @SerialName("word_count") val wordCount: Int = 0,
    @SerialName("change_note") val changeNote: JsonElement? = null,
    @SerialName("created_at") val createdAt: Long = 0,
)

@Serializable data class ChapterCreateRequest(@SerialName("chapter_no") val chapterNo: Int? = null, val title: String? = null, val outline: String? = null)
@Serializable data class ChapterPatchRequest(val title: String? = null, val outline: String? = null, val status: String? = null, val content: String? = null)
@Serializable data class ChaptersResponse(val chapters: List<ChapterDto> = emptyList())
@Serializable data class ChapterResponse(val chapter: ChapterDto, val versions: List<VersionDto> = emptyList(), val version: VersionDto? = null)
@Serializable data class VersionsResponse(val versions: List<VersionDto> = emptyList())
@Serializable data class VersionResponse(val version: VersionDto)
@Serializable data class RestoreRequest(@SerialName("version_id") val versionId: String)
@Serializable data class WriteAccepted(
    val ok: Boolean = true,
    @SerialName("chapter_id") val chapterId: String,
    @SerialName("task_id") val taskId: String? = null,
    val task: RevisionTaskDto? = null,
)

/* ───────────── 批注 / 修改 ───────────── */

@Serializable
data class AnnotationDto(
    val id: String,
    @SerialName("novel_id") val novelId: String,
    @SerialName("chapter_id") val chapterId: String,
    @SerialName("target_version_id") val targetVersionId: String? = null,
    val quote: String,
    @SerialName("anchor_before") val anchorBefore: String? = null,
    @SerialName("anchor_after") val anchorAfter: String? = null,
    @SerialName("paragraph_index") val paragraphIndex: Int? = null,
    @SerialName("selection_start") val selectionStart: Int? = null,
    @SerialName("selection_end") val selectionEnd: Int? = null,
    val opinion: String,
    val mode: String = "local",
    val status: String = "open",
    @SerialName("ai_result") val aiResult: JsonElement? = null,
    @SerialName("revision_task_id") val revisionTaskId: String? = null,
    @SerialName("created_at") val createdAt: Long = 0,
)

@Serializable
data class AnnotationCreateRequest(
    @SerialName("chapter_id") val chapterId: String,
    @SerialName("target_version_id") val targetVersionId: String? = null,
    val quote: String,
    val opinion: String,
    val mode: String = "local",
    @SerialName("anchor_before") val anchorBefore: String? = null,
    @SerialName("anchor_after") val anchorAfter: String? = null,
    @SerialName("paragraph_index") val paragraphIndex: Int? = null,
    @SerialName("selection_start") val selectionStart: Int? = null,
    @SerialName("selection_end") val selectionEnd: Int? = null,
)

@Serializable data class AnnotationPatchRequest(val status: String)
@Serializable data class ApplyAnnotationRequest(
    @SerialName("branch_from_stale") val branchFromStale: Boolean = false,
    @SerialName("async") val background: Boolean = false,
)
@Serializable data class AnnotationsResponse(val annotations: List<AnnotationDto> = emptyList())
@Serializable data class AnnotationResponse(val annotation: AnnotationDto)
@Serializable data class DiffDto(val added: List<String> = emptyList(), val removed: List<String> = emptyList())

@Serializable
data class RevisionResult(
    val ok: Boolean = true,
    val pending: Boolean = false,
    val version: VersionDto? = null,
    val diff: DiffDto? = null,
    val meta: JsonElement? = null,
    val plan: String? = null,
    val task: RevisionTaskDto? = null,
    @SerialName("task_id") val taskId: String? = null,
    val conflict: Boolean = false,
    val code: String? = null,
    val error: String? = null,
    @SerialName("current_version_id") val currentVersionId: String? = null,
    @SerialName("target_version_id") val targetVersionId: String? = null,
)

@Serializable
data class RevisionTaskDto(
    val id: String,
    @SerialName("novel_id") val novelId: String,
    @SerialName("chapter_id") val chapterId: String,
    @SerialName("annotation_id") val annotationId: String? = null,
    val mode: String,
    val status: String,
    val progress: Int? = null,
    val error: String? = null,
    @SerialName("result_version_id") val resultVersionId: String? = null,
)

@Serializable data class RevisionTaskResponse(val task: RevisionTaskDto)

/* ───────────── 事件 ───────────── */

@Serializable
data class NovelEventDto(
    val id: Long,
    @SerialName("novel_id") val novelId: String,
    @SerialName("event_type") val eventType: String,
    val payload: JsonElement? = null,
    @SerialName("created_at") val createdAt: Long = 0,
)
@Serializable data class NovelEventsResponse(val events: List<NovelEventDto> = emptyList())

/* ───────────── Skill / 研究 ───────────── */

@Serializable
data class NovelSkillDto(
    val id: String,
    @SerialName("novel_id") val novelId: String? = null,
    val name: String,
    val version: String? = null,
    val description: String? = null,
    val source: String? = null,
    @SerialName("source_path") val sourcePath: String? = null,
    val manifest: JsonElement? = null,
    val enabled: Boolean = true,
    val permission: String = "text",
    val approved: Boolean = false,
)
@Serializable
data class RecommendedSkillDto(
    val name: String,
    val version: String? = null,
    val description: String? = null,
    val scenario: String? = null,
    @SerialName("input_format") val inputFormat: String? = null,
    @SerialName("output_format") val outputFormat: String? = null,
    val steps: List<String> = emptyList(),
    val rules: List<String> = emptyList(),
    val source: String? = null,
    val permission: String = "text",
    val installed: Boolean = false,
    @SerialName("installed_id") val installedId: String? = null,
    val enabled: Boolean = false,
)
@Serializable data class NovelSkillResponse(val skill: NovelSkillDto)
@Serializable data class NovelSkillsResponse(val skills: List<NovelSkillDto> = emptyList(), val recommended: List<RecommendedSkillDto> = emptyList())
@Serializable data class NovelSkillInstallRequest(val name: String, val version: String? = null, val description: String? = null, val source: String? = null, val manifest: JsonObject? = null, val permission: String = "text", val approved: Boolean = false, @SerialName("source_path") val sourcePath: String? = null)

/* ───────────── Phase 2：连贯性 / 伏笔 / 时间线 ───────────── */

@Serializable
data class ConsistencyDocChangeDto(
    val target: String? = null,
    val label: String? = null,
    val field: String? = null,
    val old: String? = null,
    val new: String? = null,
    val reason: String? = null,
)
@Serializable
data class ConsistencyItemDto(
    val level: String = "suggestion",
    val category: String? = null,
    val location: String? = null,
    val description: String,
    val suggestion: String? = null,
    val status: String? = null,
    val dimension: String? = null,
    val quote: String? = null,
    val impact: String? = null,
    val severity: String? = null,
    @SerialName("new_version_id") val newVersionId: String? = null,
    @SerialName("new_version_no") val newVersionNo: Int? = null,
    @SerialName("handled_chapter_no") val handledChapterNo: Int? = null,
    @SerialName("manual_reason") val manualReason: String? = null,
    @SerialName("last_error") val lastError: String? = null,
    @SerialName("doc_changes") val docChanges: List<ConsistencyDocChangeDto>? = null,
)
@Serializable
data class ConsistencyCountsDto(
    val error: Int = 0,
    @SerialName("high_risk") val highRisk: Int = 0,
    @SerialName("needs_confirm") val needsConfirm: Int = 0,
    val suggestion: Int = 0,
)
@Serializable
@Serializable
data class DimensionStatusDto(
    val dimension: String,
    val status: String = "unknown",
    val note: String? = null,
    @SerialName("item_count") val itemCount: Int = 0,
)
@Serializable
data class ConsistencySummaryDto(
    val counts: ConsistencyCountsDto = ConsistencyCountsDto(),
    @SerialName("aiError") val aiError: String? = null,
    val mode: String? = null,
    @SerialName("dimension_status") val dimensionStatus: List<DimensionStatusDto> = emptyList(),
    val complete: Boolean? = null,
    @SerialName("needs_manual") val needsManual: List<String> = emptyList(),
)
@Serializable
data class ConsistencyReportDto(
    val id: String,
    @SerialName("novel_id") val novelId: String,
    @SerialName("chapter_id") val chapterId: String? = null,
    val scope: String = "novel",
    val items: List<ConsistencyItemDto> = emptyList(),
    val summary: ConsistencySummaryDto = ConsistencySummaryDto(),
    @SerialName("created_at") val createdAt: Long = 0,
)
@Serializable
data class ConsistencyJobDto(
    val id: String,
    @SerialName("novel_id") val novelId: String = "",
    val kind: String = "check",
    @SerialName("chapter_id") val chapterId: String? = null,
    @SerialName("report_id") val reportId: String? = null,
    val status: String = "queued",
    val stage: String? = null,
    val progress: Int = 0,
    val message: String? = null,
    val error: String? = null,
    val result: JsonObject? = null,
    @SerialName("created_at") val createdAt: Long = 0,
    @SerialName("updated_at") val updatedAt: Long = 0,
) {
    val isActive: Boolean get() = status == "queued" || status == "running"
}
@Serializable data class ConsistencyJobsResponse(val jobs: List<ConsistencyJobDto> = emptyList())
@Serializable data class ConsistencyJobResponse(val job: ConsistencyJobDto)
@Serializable data class ConsistencyItemStatusRequest(val status: String)
@Serializable data class ConsistencyFixRequest(
    @SerialName("item_indices") val itemIndices: List<Int> = emptyList(),
    @SerialName("chapter_id") val chapterId: String? = null,
)
@Serializable data class ConsistencyReportsResponse(
    val reports: List<ConsistencyReportDto> = emptyList(),
    val jobs: List<ConsistencyJobDto> = emptyList(),
)
@Serializable data class CheckRequest(@SerialName("chapter_id") val chapterId: String? = null)
@Serializable data class CheckResponse(val report: ConsistencyReportDto)

@Serializable
data class ForeshadowDto(
    val id: String,
    @SerialName("novel_id") val novelId: String,
    @SerialName("chapter_id") val chapterId: String? = null,
    val title: String,
    val detail: String? = null,
    val status: String = "open",
    @SerialName("target_chapter_no") val targetChapterNo: Int? = null,
    @SerialName("created_at") val createdAt: Long = 0,
)
@Serializable data class ForeshadowsResponse(val foreshadows: List<ForeshadowDto> = emptyList())
@Serializable data class ForeshadowResponse(val foreshadow: ForeshadowDto)
@Serializable data class ForeshadowCreateRequest(val title: String, val detail: String? = null, @SerialName("chapter_id") val chapterId: String? = null, @SerialName("target_chapter_no") val targetChapterNo: Int? = null)
@Serializable data class ForeshadowStatusRequest(val status: String)

@Serializable
data class TimelineEventDto(
    val id: String,
    @SerialName("novel_id") val novelId: String,
    @SerialName("chapter_id") val chapterId: String? = null,
    @SerialName("chapter_no") val chapterNo: Int? = null,
    @SerialName("event_time") val eventTime: String? = null,
    val title: String,
    val detail: String? = null,
    @SerialName("created_at") val createdAt: Long = 0,
)
@Serializable data class TimelineResponse(val events: List<TimelineEventDto> = emptyList())
@Serializable data class TimelineCreateRequest(val title: String, @SerialName("event_time") val eventTime: String? = null, val detail: String? = null, @SerialName("chapter_no") val chapterNo: Int? = null)
@Serializable data class TimelineCreateResponse(val event: TimelineEventDto)
@Serializable data class SummaryResponse(val summary: String? = null, val meta: JsonElement? = null, val synced: JsonElement? = null)

/* ───────────── Phase 3：研究 / 技法卡 / 反馈 / 学习 ───────────── */

@Serializable data class ResearchCreateRequest(
    val name: String,
    val author: String? = null,
    @SerialName("source_url") val sourceUrl: String? = null,
    @SerialName("license_status") val licenseStatus: String = "unknown",
    @SerialName("rights_note") val rightsNote: String? = null,
    @SerialName("research_task") val researchTask: String? = null,
    val excerpt: String? = null,
)
@Serializable data class ResearchAnalyzeResponse(val source: ResearchSourceDto, val techniques: List<TechniqueDto> = emptyList())

@Serializable
data class TechniqueDto(
    val id: String,
    @SerialName("novel_id") val novelId: String,
    @SerialName("source_id") val sourceId: String? = null,
    val title: String,
    val category: String? = null,
    val content: String,
    val applicable: String? = null,
    @SerialName("created_at") val createdAt: Long = 0,
)
@Serializable data class TechniquesResponse(val techniques: List<TechniqueDto> = emptyList())
@Serializable data class TechniqueCreateRequest(val title: String, val category: String? = null, val content: String, val applicable: String? = null)

@Serializable
data class FeedbackDto(
    val id: String,
    @SerialName("novel_id") val novelId: String,
    @SerialName("chapter_id") val chapterId: String? = null,
    val kind: String,
    val content: String,
    @SerialName("created_at") val createdAt: Long = 0,
)
@Serializable data class FeedbacksResponse(val feedback: List<FeedbackDto> = emptyList())
@Serializable data class FeedbackCreateRequest(val kind: String = "rating", val content: String, @SerialName("chapter_id") val chapterId: String? = null)

@Serializable
data class LearningLogDto(
    val id: String,
    @SerialName("novel_id") val novelId: String,
    val category: String,
    val status: String,
    val content: String,
    val audit: JsonElement? = null,
    @SerialName("created_at") val createdAt: Long = 0,
)
@Serializable
data class LearningOverviewDto(
    @SerialName("feedback_total") val feedbackTotal: Int = 0,
    @SerialName("feedback_by_kind") val feedbackByKind: Map<String, Int> = emptyMap(),
    @SerialName("learning_by_category") val learningByCategory: Map<String, Int> = emptyMap(),
    @SerialName("learning_by_status") val learningByStatus: Map<String, Int> = emptyMap(),
    @SerialName("research_total") val researchTotal: Int = 0,
    @SerialName("techniques_total") val techniquesTotal: Int = 0,
    @SerialName("pending_approvals") val pendingApprovals: Int = 0,
    @SerialName("skill_drafts") val skillDrafts: Int = 0,
)
@Serializable data class LearningResponse(val logs: List<LearningLogDto> = emptyList(), val overview: LearningOverviewDto = LearningOverviewDto())
@Serializable data class LearningExtractResponse(val logs: List<LearningLogDto> = emptyList(), val mode: String? = null, val note: String? = null)
@Serializable data class LearningStatusRequest(val status: String, val approved: Boolean = false)
@Serializable data class LearningRollbackRequest(val reason: String? = null)
@Serializable data class LearningActionResponse(val log: LearningLogDto? = null)
@Serializable data class SkillTestCheckDto(val name: String, val ok: Boolean, val detail: String? = null)
@Serializable data class SkillTestResultDto(val skill: String, val passed: Boolean, val checks: List<SkillTestCheckDto> = emptyList())
@Serializable data class SkillDraftResponse(val logs: List<LearningLogDto> = emptyList(), val baseline: SkillTestResultDto? = null, val note: String? = null)
@Serializable data class SkillApplyResponse(val log: LearningLogDto? = null, val applied: Boolean = false, val note: String? = null)
@Serializable data class TechniqueCreateResponse(val technique: TechniqueDto)
@Serializable data class FeedbackCreateResponse(val feedback: FeedbackDto)
@Serializable data class SkillTestsResponse(val result: SkillTestResultDto)

@Serializable
data class ResearchSourceDto(
    val id: String,
    @SerialName("novel_id") val novelId: String,
    val name: String,
    val author: String? = null,
    @SerialName("source_url") val sourceUrl: String? = null,
    @SerialName("license_status") val licenseStatus: String = "unknown",
    @SerialName("rights_note") val rightsNote: String? = null,
    @SerialName("legal_confirmed") val legalConfirmed: Boolean = false,
    val findings: JsonElement? = null,
    @SerialName("created_at") val createdAt: Long = 0,
)
@Serializable data class ResearchSourcesResponse(val sources: List<ResearchSourceDto> = emptyList())
@Serializable data class ResearchAddResponse(val source: ResearchSourceDto)

/* ───────────── Phase 4：质量评估 / Skill 自测 / 模型对比 / Dreaming / 成长记录 ───────────── */

@Serializable
data class QualityReportDto(
    val id: String,
    @SerialName("novel_id") val novelId: String,
    @SerialName("chapter_id") val chapterId: String,
    @SerialName("version_id") val versionId: String? = null,
    val overall: Int = 0,
    val dimensions: Map<String, Int> = emptyMap(),
    val metrics: JsonElement? = null,
    val issues: List<String> = emptyList(),
    val suggestions: List<String> = emptyList(),
    val mode: String = "local",
    @SerialName("created_at") val createdAt: Long = 0,
)
@Serializable data class QualityReportsResponse(val reports: List<QualityReportDto> = emptyList())
@Serializable data class QualityEvaluateRequest(@SerialName("chapter_id") val chapterId: String)
@Serializable data class QualityEvaluateResponse(val report: QualityReportDto)

@Serializable
data class SkillTestRunDto(
    val id: String,
    @SerialName("skill_name") val skillName: String,
    val passed: Boolean = false,
    val score: Int = 0,
    val checks: List<SkillTestCheckDto> = emptyList(),
    @SerialName("created_at") val createdAt: Long = 0,
)
@Serializable data class SkillTestSuiteResponse(val result: SkillTestRunDto, val history: List<SkillTestRunDto> = emptyList())
@Serializable
data class SkillTestAllResultDto(
    val total: Int = 0,
    val passed: Int = 0,
    @SerialName("avg_score") val avgScore: Int = 0,
    val results: List<SkillTestRunDto> = emptyList(),
)
@Serializable data class SkillTestAllResponse(val result: SkillTestAllResultDto)

@Serializable
data class ComparisonItemDto(
    val id: String,
    @SerialName("comparison_id") val comparisonId: String,
    val model: String,
    val ok: Boolean = false,
    val content: String? = null,
    val metrics: JsonElement? = null,
    val error: String? = null,
    @SerialName("created_at") val createdAt: Long = 0,
)
@Serializable
data class ComparisonDto(
    val id: String,
    @SerialName("novel_id") val novelId: String,
    @SerialName("chapter_id") val chapterId: String? = null,
    val prompt: String,
    val note: String? = null,
    val items: List<ComparisonItemDto> = emptyList(),
    @SerialName("created_at") val createdAt: Long = 0,
)
@Serializable data class ComparisonsResponse(val comparisons: List<ComparisonDto> = emptyList())
@Serializable
data class CompareRequest(
    @SerialName("chapter_id") val chapterId: String? = null,
    val models: List<String>,
    val prompt: String? = null,
    val note: String? = null,
)
@Serializable data class CompareResponse(val comparison: ComparisonDto)
@Serializable data class CompareSelectRequest(@SerialName("item_id") val itemId: String, val approved: Boolean = true)
@Serializable data class CompareSelectResponse(
    @SerialName("version_id") val versionId: String? = null,
    @SerialName("chapter_id") val chapterId: String? = null,
    val model: String? = null,
)

@Serializable
data class DreamingSuggestionDto(val kind: String = "quality", val content: String, val reason: String? = null, val status: String = "candidate")
@Serializable
data class DreamingLogDto(
    val id: String,
    @SerialName("novel_id") val novelId: String,
    val mode: String = "local",
    val summary: String? = null,
    val suggestions: List<DreamingSuggestionDto> = emptyList(),
    val stats: JsonElement? = null,
    @SerialName("created_at") val createdAt: Long = 0,
)
@Serializable data class DreamingLogsResponse(val logs: List<DreamingLogDto> = emptyList())
@Serializable data class DreamingRunResponse(val log: DreamingLogDto)

@Serializable
data class GrowthOverviewDto(
    val chapters: Int = 0,
    @SerialName("total_chars") val totalChars: Int = 0,
    val versions: Int = 0,
    val annotations: Int = 0,
    @SerialName("feedback_total") val feedbackTotal: Int = 0,
    val techniques: Int = 0,
    @SerialName("research_sources") val researchSources: Int = 0,
    @SerialName("pending_foreshadows") val pendingForeshadows: Int = 0,
    @SerialName("learning_by_status") val learningByStatus: Map<String, Int> = emptyMap(),
    @SerialName("quality_count") val qualityCount: Int = 0,
    @SerialName("quality_avg") val qualityAvg: Double? = null,
    @SerialName("quality_trend") val qualityTrend: List<JsonElement> = emptyList(),
    @SerialName("skill_test_count") val skillTestCount: Int = 0,
    @SerialName("skill_test_avg") val skillTestAvg: Int? = null,
    @SerialName("dreaming_count") val dreamingCount: Int = 0,
    @SerialName("comparison_count") val comparisonCount: Int = 0,
)
@Serializable
data class GrowthSnapshotDto(
    val id: String,
    @SerialName("novel_id") val novelId: String,
    val stats: GrowthOverviewDto = GrowthOverviewDto(),
    @SerialName("created_at") val createdAt: Long = 0,
)
@Serializable data class GrowthResponse(val overview: GrowthOverviewDto = GrowthOverviewDto(), val snapshots: List<GrowthSnapshotDto> = emptyList())
@Serializable data class GrowthSnapshotResponse(val snapshot: GrowthSnapshotDto)


@Serializable data class AnalyzeResearchRequest(
    @SerialName("legal_confirmed") val legalConfirmed: Boolean = false,
    val note: String? = null,
)
@Serializable data class ConfirmResearchRequest(val approved: Boolean = true, val note: String? = null)
@Serializable data class ResearchConfirmResponse(val source: ResearchSourceDto)
