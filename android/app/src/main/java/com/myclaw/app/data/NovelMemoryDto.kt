package com.myclaw.app.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/* ───────────── Phase 5：长篇小说记忆系统 ───────────── */

@Serializable
data class MemoryJobDto(
    val id: String,
    @SerialName("project_id") val projectId: String = "",
    @SerialName("chapter_id") val chapterId: String? = null,
    @SerialName("chapter_version") val chapterVersion: String? = null,
    @SerialName("job_type") val jobType: String = "",
    val status: String = "",
    @SerialName("retry_count") val retryCount: Int = 0,
    @SerialName("error_message") val errorMessage: String? = null,
    @SerialName("created_at") val createdAt: Long = 0,
    @SerialName("completed_at") val completedAt: Long? = null,
)

@Serializable
data class MemoryOverviewDto(
    val total: Int = 0,
    val active: Int = 0,
    val characters: Int = 0,
    val events: Int = 0,
    @SerialName("world_rules") val worldRules: Int = 0,
    val locations: Int = 0,
    val items: Int = 0,
    val relations: Int = 0,
    @SerialName("foreshadowing_total") val foreshadowingTotal: Int = 0,
    @SerialName("open_foreshadowing") val openForeshadowing: Int = 0,
    @SerialName("pending_proposals") val pendingProposals: Int = 0,
    @SerialName("pending_items") val pendingItems: Int = 0,
    @SerialName("stale_items") val staleItems: Int = 0,
    @SerialName("open_conflicts") val openConflicts: Int = 0,
    @SerialName("last_job") val lastJob: MemoryJobDto? = null,
    val types: Map<String, Int> = emptyMap(),
)
@Serializable data class MemoryOverviewResponse(val overview: MemoryOverviewDto = MemoryOverviewDto())

@Serializable
data class MemorySourceDto(
    val id: String = "",
    @SerialName("chapter_id") val chapterId: String? = null,
    @SerialName("chapter_version") val chapterVersion: String? = null,
    @SerialName("evidence_text") val evidenceText: String? = null,
    @SerialName("evidence_start") val evidenceStart: Int? = null,
    @SerialName("evidence_end") val evidenceEnd: Int? = null,
)

@Serializable
data class MemoryItemDto(
    val id: String,
    @SerialName("project_id") val projectId: String = "",
    val type: String = "",
    @SerialName("subject_id") val subjectId: String? = null,
    val predicate: String? = null,
    val value: JsonElement? = null,
    val status: String = "",
    val confidence: Double = 0.0,
    val importance: Int = 3,
    @SerialName("source_chapter_id") val sourceChapterId: String? = null,
    @SerialName("source_version") val sourceVersion: String? = null,
    @SerialName("source_chapter_no") val sourceChapterNo: Int? = null,
    @SerialName("evidence_text") val evidenceText: String? = null,
    @SerialName("story_time_start") val storyTimeStart: String? = null,
    @SerialName("story_time_end") val storyTimeEnd: String? = null,
    val sources: List<MemorySourceDto> = emptyList(),
)

@Serializable data class MemoryItemsResponse(val items: List<MemoryItemDto> = emptyList())
@Serializable data class MemoryItemResponse(val item: MemoryItemDto)
@Serializable data class MemoryItemPatchRequest(
    val importance: Int? = null,
    val status: String? = null,
    val predicate: String? = null,
    val value: JsonElement? = null,
)

@Serializable
data class MemoryCharacterBasicDto(
    val id: String = "",
    val predicate: String? = null,
    val value: JsonElement? = null,
    val status: String? = null,
    @SerialName("chapter_no") val chapterNo: Int? = null,
    val evidence: String? = null,
)

@Serializable
data class MemoryCharacterStateDto(
    val id: String = "",
    val predicate: String? = null,
    val value: JsonElement? = null,
    @SerialName("chapter_no") val chapterNo: Int? = null,
    @SerialName("story_time") val storyTime: String? = null,
    val evidence: String? = null,
)

@Serializable
data class MemoryCharacterRelationDto(
    val source: String = "",
    val relation: String = "",
    val target: String = "",
    val status: String = "",
)

@Serializable
data class MemoryCharacterHistoryDto(
    val id: String = "",
    val predicate: String? = null,
    val value: JsonElement? = null,
    val status: String = "",
    @SerialName("chapter_no") val chapterNo: Int? = null,
    @SerialName("story_time") val storyTime: String? = null,
    @SerialName("story_time_end") val storyTimeEnd: String? = null,
    val evidence: String? = null,
)

@Serializable
data class MemoryCharacterDto(
    val name: String,
    val role: String? = null,
    val profile: JsonObject = JsonObject(emptyMap()),
    @SerialName("profile_id") val profileId: String? = null,
    val basic: List<MemoryCharacterBasicDto> = emptyList(),
    @SerialName("current_state") val currentState: List<MemoryCharacterStateDto> = emptyList(),
    val relations: List<MemoryCharacterRelationDto> = emptyList(),
    val history: List<MemoryCharacterHistoryDto> = emptyList(),
    val knowledge: List<MemoryCharacterBasicDto> = emptyList(),
    @SerialName("source_chapters") val sourceChapters: List<Int> = emptyList(),
)
@Serializable data class MemoryCharactersResponse(val characters: List<MemoryCharacterDto> = emptyList())

@Serializable
data class MemoryEventDto(
    val id: String,
    val title: String? = null,
    val detail: String? = null,
    val status: String = "",
    @SerialName("story_time") val storyTime: String? = null,
    @SerialName("story_time_unknown") val storyTimeUnknown: Boolean = true,
    @SerialName("chapter_no") val chapterNo: Int? = null,
    @SerialName("evidence_text") val evidenceText: String? = null,
    val sources: List<MemorySourceDto> = emptyList(),
    val participants: List<String> = emptyList(),
    val location: String? = null,
    val result: String? = null,
)
@Serializable data class MemoryEventsResponse(val events: List<MemoryEventDto> = emptyList())

@Serializable
data class MemoryForeshadowDto(
    val id: String,
    val title: String? = null,
    val detail: String? = null,
    val status: String = "",
    @SerialName("status_label") val statusLabel: String? = null,
    @SerialName("needs_payoff") val needsPayoff: Boolean = false,
    @SerialName("first_chapter_no") val firstChapterNo: Int? = null,
    @SerialName("related_chapters") val relatedChapters: List<Int> = emptyList(),
    @SerialName("item_status") val itemStatus: String? = null,
    @SerialName("evidence_text") val evidenceText: String? = null,
    val sources: List<MemorySourceDto> = emptyList(),
)
@Serializable data class MemoryForeshadowingResponse(val foreshadowing: List<MemoryForeshadowDto> = emptyList())

@Serializable
data class MemoryProposalDto(
    val id: String,
    @SerialName("project_id") val projectId: String = "",
    val operation: String = "",
    @SerialName("target_memory_id") val targetMemoryId: String? = null,
    @SerialName("proposed_data") val proposedData: JsonObject = JsonObject(emptyMap()),
    @SerialName("source_chapter_id") val sourceChapterId: String? = null,
    @SerialName("source_version") val sourceVersion: String? = null,
    @SerialName("risk_level") val riskLevel: String = "medium",
    @SerialName("review_status") val reviewStatus: String = "pending",
    @SerialName("conflict_reason") val conflictReason: String? = null,
    @SerialName("source_chapter_no") val sourceChapterNo: Int? = null,
    @SerialName("created_at") val createdAt: Long = 0,
    @SerialName("reviewed_at") val reviewedAt: Long? = null,
    val candidate: MemoryItemDto? = null,
    val existing: MemoryItemDto? = null,
)
@Serializable data class MemoryProposalsResponse(val proposals: List<MemoryProposalDto> = emptyList())
@Serializable data class MemoryProposalActionResponse(
    val proposal: MemoryProposalDto? = null,
    val candidate: MemoryItemDto? = null,
    val existing: MemoryItemDto? = null,
)
@Serializable data class MemoryProposalModifyRequest(val proposed_data: JsonObject)

@Serializable
data class MemoryConflictDto(
    val id: String,
    val description: String? = null,
    val severity: String = "medium",
    val status: String = "open",
    @SerialName("source_chapter_id") val sourceChapterId: String? = null,
    @SerialName("created_at") val createdAt: Long = 0,
    @SerialName("resolved_at") val resolvedAt: Long? = null,
    val memory: MemoryItemDto? = null,
    @SerialName("conflicting_memory") val conflictingMemory: MemoryItemDto? = null,
)
@Serializable data class MemoryConflictsResponse(val conflicts: List<MemoryConflictDto> = emptyList())

@Serializable data class MemoryJobsResponse(val jobs: List<MemoryJobDto> = emptyList())
@Serializable data class MemoryRebuildRequest(@SerialName("chapter_id") val chapterId: String? = null)
@Serializable data class MemoryRebuildResponse(val jobs: List<MemoryJobDto> = emptyList())
@Serializable data class MemoryJobResponse(val job: MemoryJobDto? = null)

@Serializable data class MemorySearchResponse(
    val mode: String = "search",
    val query: String = "",
    val items: List<MemoryItemDto> = emptyList(),
    val note: String? = null,
)

@Serializable data class MemoryContextDto(
    val text: String = "",
    val chars: Int = 0,
    val budget: Int = 0,
    val dropped: Int = 0,
)
@Serializable data class MemoryContextResponse(val context: MemoryContextDto = MemoryContextDto())
