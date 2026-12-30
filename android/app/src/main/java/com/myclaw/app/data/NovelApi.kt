package com.myclaw.app.data

import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query

interface NovelApi {
    /* 小说 */
    @GET("api/novels")
    suspend fun novels(@Query("search") search: String? = null, @Query("sort") sort: String? = null, @Query("archived") archived: Int? = null): NovelListResponse

    @POST("api/novels")
    suspend fun createNovel(@Body body: NovelCreateRequest): NovelResponse

    @GET("api/novels/{id}")
    suspend fun novel(@Path("id") id: String): NovelResponse

    @PATCH("api/novels/{id}")
    suspend fun patchNovel(@Path("id") id: String, @Body body: NovelPatchRequest): NovelResponse

    @DELETE("api/novels/{id}")
    suspend fun deleteNovel(@Path("id") id: String, @Query("permanent") permanent: Int? = null): SimpleNovelOk

    @POST("api/novels/{id}/unarchive")
    suspend fun unarchive(@Path("id") id: String): NovelResponse

    /* 企划 */
    @GET("api/novels/{id}/bible")
    suspend fun bible(@Path("id") id: String): BibleResponse

    @PATCH("api/novels/{id}/bible")
    suspend fun saveBible(@Path("id") id: String, @Body body: BibleSaveRequest): BibleResponse

    @GET("api/novels/{id}/bibles")
    suspend fun bibles(@Path("id") id: String): BibleListResponse

    @POST("api/novels/{id}/bible/organize")
    suspend fun organizeBible(@Path("id") id: String, @Body body: BibleOrganizeRequest): BibleResponse

    /* 人物 / 关系 */
    @GET("api/novels/{id}/characters")
    suspend fun characters(@Path("id") id: String): CharactersResponse

    @POST("api/novels/{id}/characters")
    suspend fun saveCharacter(@Path("id") id: String, @Body body: CharacterSaveRequest): CharacterResponse

    @DELETE("api/novels/{id}/characters/{cid}")
    suspend fun deleteCharacter(@Path("id") id: String, @Path("cid") cid: String): SimpleNovelOk

    @POST("api/novels/{id}/relations")
    suspend fun saveRelation(@Path("id") id: String, @Body body: RelationSaveRequest): RelationResponse

    /* 大纲 */
    @GET("api/novels/{id}/outlines")
    suspend fun outlines(@Path("id") id: String): OutlinesResponse

    @POST("api/novels/{id}/outlines")
    suspend fun saveOutline(@Path("id") id: String, @Body body: OutlineSaveRequest): OutlineResponse

    /* 章节 */
    @GET("api/novels/{id}/chapters")
    suspend fun chapters(@Path("id") id: String): ChaptersResponse

    @POST("api/novels/{id}/chapters")
    suspend fun createChapter(@Path("id") id: String, @Body body: ChapterCreateRequest): ChapterResponse

    @GET("api/novels/{id}/chapters/{cid}")
    suspend fun chapter(@Path("id") id: String, @Path("cid") cid: String): ChapterResponse

    @PATCH("api/novels/{id}/chapters/{cid}")
    suspend fun patchChapter(@Path("id") id: String, @Path("cid") cid: String, @Body body: ChapterPatchRequest): ChapterResponse

    @DELETE("api/novels/{id}/chapters/{cid}")
    suspend fun deleteChapter(@Path("id") id: String, @Path("cid") cid: String): SimpleNovelOk

    @POST("api/novels/{id}/chapters/{cid}/write")
    suspend fun writeChapter(@Path("id") id: String, @Path("cid") cid: String): WriteAccepted

    /* 版本 */
    @GET("api/novels/{id}/chapters/{cid}/versions")
    suspend fun versions(@Path("id") id: String, @Path("cid") cid: String): VersionsResponse

    @GET("api/novels/{id}/versions/{vid}")
    suspend fun version(@Path("id") id: String, @Path("vid") vid: String): VersionResponse

    @POST("api/novels/{id}/chapters/{cid}/restore")
    suspend fun restore(@Path("id") id: String, @Path("cid") cid: String, @Body body: RestoreRequest): VersionResponse

    /* 批注 */
    @GET("api/novels/{id}/annotations")
    suspend fun annotations(@Path("id") id: String, @Query("chapter_id") chapterId: String? = null): AnnotationsResponse

    @POST("api/novels/{id}/annotations")
    suspend fun createAnnotation(@Path("id") id: String, @Body body: AnnotationCreateRequest): AnnotationResponse

    @PATCH("api/novels/{id}/annotations/{aid}")
    suspend fun patchAnnotation(@Path("id") id: String, @Path("aid") aid: String, @Body body: AnnotationPatchRequest): AnnotationResponse

    @DELETE("api/novels/{id}/annotations/{aid}")
    suspend fun deleteAnnotation(@Path("id") id: String, @Path("aid") aid: String): SimpleNovelOk

    @POST("api/novels/{id}/annotations/{aid}/apply")
    suspend fun applyAnnotation(
        @Path("id") id: String,
        @Path("aid") aid: String,
        @Body body: ApplyAnnotationRequest = ApplyAnnotationRequest(),
    ): RevisionResult

    /* 修改任务 */
    @GET("api/novels/{id}/revision-tasks/{tid}")
    suspend fun revisionTask(@Path("id") id: String, @Path("tid") tid: String): RevisionTaskResponse

    /* 事件 */
    @GET("api/novels/{id}/events")
    suspend fun events(@Path("id") id: String, @Query("after") after: Long = 0): NovelEventsResponse

    /* Skill */
    @GET("api/novel-skills")
    suspend fun novelSkills(): NovelSkillsResponse

    @POST("api/novel-skills/install")
    suspend fun installSkill(@Body body: NovelSkillInstallRequest): NovelSkillResponse

    @POST("api/novel-skills/{sid}/{action}")
    suspend fun skillAction(@Path("sid") sid: String, @Path("action") action: String): NovelSkillResponse

    /* 研究 */
    @GET("api/novels/{id}/research")
    suspend fun research(@Path("id") id: String): ResearchSourcesResponse

    @POST("api/novels/{id}/research")
    suspend fun addResearch(@Path("id") id: String, @Body body: ResearchCreateRequest): com.myclaw.app.data.ResearchAddResponse

    /* Phase 2：连贯性 / 伏笔 / 时间线 / 摘要 */
    @GET("api/novels/{id}/consistency")
    suspend fun consistencyReports(@Path("id") id: String): ConsistencyReportsResponse

    @POST("api/novels/{id}/consistency/check")
    suspend fun checkConsistency(@Path("id") id: String, @Body body: CheckRequest = CheckRequest()): CheckResponse

    @POST("api/novels/{id}/consistency/jobs")
    suspend fun startConsistencyCheck(@Path("id") id: String, @Body body: CheckRequest = CheckRequest()): ConsistencyJobResponse

    @GET("api/novels/{id}/consistency/jobs")
    suspend fun consistencyJobs(@Path("id") id: String): ConsistencyJobsResponse

    @GET("api/novels/{id}/consistency/jobs/{jid}")
    suspend fun consistencyJob(@Path("id") id: String, @Path("jid") jid: String): ConsistencyJobResponse

    @PATCH("api/novels/{id}/consistency/reports/{rid}/items/{idx}")
    suspend fun patchConsistencyItem(
        @Path("id") id: String, @Path("rid") rid: String, @Path("idx") idx: Int,
        @Body body: ConsistencyItemStatusRequest,
    ): CheckResponse

    @DELETE("api/novels/{id}/consistency/reports/{rid}/items/{idx}")
    suspend fun deleteConsistencyItem(
        @Path("id") id: String, @Path("rid") rid: String, @Path("idx") idx: Int,
    ): CheckResponse

    @POST("api/novels/{id}/commonsense-review")
    suspend fun commonsenseReview(@Path("id") id: String, @Body body: CheckRequest = CheckRequest()): CheckResponse

    @POST("api/novels/{id}/consistency/reports/{rid}/fix")
    suspend fun fixConsistency(
        @Path("id") id: String, @Path("rid") rid: String,
        @Body body: ConsistencyFixRequest = ConsistencyFixRequest(),
    ): ConsistencyJobResponse

    @GET("api/novels/{id}/foreshadows")
    suspend fun foreshadows(@Path("id") id: String, @Query("status") status: String? = null): ForeshadowsResponse

    @POST("api/novels/{id}/foreshadows")
    suspend fun addForeshadow(@Path("id") id: String, @Body body: ForeshadowCreateRequest): ForeshadowResponse

    @PATCH("api/novels/{id}/foreshadows/{fid}")
    suspend fun patchForeshadow(@Path("id") id: String, @Path("fid") fid: String, @Body body: ForeshadowStatusRequest): SimpleNovelOk

    @GET("api/novels/{id}/timeline")
    suspend fun timeline(@Path("id") id: String): TimelineResponse

    @POST("api/novels/{id}/timeline")
    suspend fun addTimeline(@Path("id") id: String, @Body body: TimelineCreateRequest): TimelineCreateResponse

    @POST("api/novels/{id}/chapters/{cid}/summarize")
    suspend fun summarize(@Path("id") id: String, @Path("cid") cid: String): SummaryResponse

    /* Phase 3：研究 / 技法卡 / 反馈 / 学习 */
    @POST("api/novels/{id}/research/{rid}/analyze")
    suspend fun analyzeResearch(
        @Path("id") id: String,
        @Path("rid") rid: String,
        @Body body: AnalyzeResearchRequest = AnalyzeResearchRequest(),
    ): ResearchAnalyzeResponse

    @POST("api/novels/{id}/research/{rid}/confirm")
    suspend fun confirmResearch(@Path("id") id: String, @Path("rid") rid: String, @Body body: ConfirmResearchRequest): ResearchConfirmResponse

    @DELETE("api/novels/{id}/research/{rid}")
    suspend fun deleteResearch(@Path("id") id: String, @Path("rid") rid: String, @Query("approved") approved: Int? = null): SimpleNovelOk

    @GET("api/novels/{id}/techniques")
    suspend fun techniques(@Path("id") id: String): TechniquesResponse

    @POST("api/novels/{id}/techniques")
    suspend fun addTechnique(@Path("id") id: String, @Body body: TechniqueCreateRequest): com.myclaw.app.data.TechniqueCreateResponse

    @DELETE("api/novels/{id}/techniques/{tid}")
    suspend fun deleteTechnique(@Path("id") id: String, @Path("tid") tid: String, @Query("approved") approved: Int? = null): SimpleNovelOk

    @GET("api/novels/{id}/feedback")
    suspend fun feedback(@Path("id") id: String): FeedbacksResponse

    @POST("api/novels/{id}/feedback")
    suspend fun addFeedback(@Path("id") id: String, @Body body: FeedbackCreateRequest): com.myclaw.app.data.FeedbackCreateResponse

    @GET("api/novels/{id}/learning")
    suspend fun learning(@Path("id") id: String): LearningResponse

    @POST("api/novels/{id}/learning/extract")
    suspend fun extractLearning(@Path("id") id: String): LearningExtractResponse

    @POST("api/novels/{id}/learning/skill-draft")
    suspend fun skillDraft(@Path("id") id: String): SkillDraftResponse

    @POST("api/novels/{id}/learning/{lid}/status")
    suspend fun learningStatus(@Path("id") id: String, @Path("lid") lid: String, @Body body: LearningStatusRequest): LearningActionResponse

    @POST("api/novels/{id}/learning/{lid}/rollback")
    suspend fun learningRollback(@Path("id") id: String, @Path("lid") lid: String, @Body body: LearningRollbackRequest = LearningRollbackRequest()): LearningActionResponse

    @POST("api/novels/{id}/learning/{lid}/apply")
    suspend fun applySkillImprovement(@Path("id") id: String, @Path("lid") lid: String, @Body body: LearningStatusRequest): SkillApplyResponse

    @GET("api/novel-learning/skill-tests")
    suspend fun skillTests(@Query("skill") skill: String): com.myclaw.app.data.SkillTestsResponse

    /* Phase 4：质量评估 / Skill 自测 / 多模型对比 / Dreaming / 长期成长 */
    @GET("api/novels/{id}/growth")
    suspend fun growth(@Path("id") id: String): GrowthResponse

    @POST("api/novels/{id}/growth/snapshot")
    suspend fun saveGrowthSnapshot(@Path("id") id: String): GrowthSnapshotResponse

    @GET("api/novels/{id}/quality")
    suspend fun qualityReports(@Path("id") id: String, @Query("chapter_id") chapterId: String? = null): QualityReportsResponse

    @POST("api/novels/{id}/quality/evaluate")
    suspend fun evaluateQuality(@Path("id") id: String, @Body body: QualityEvaluateRequest): QualityEvaluateResponse

    @GET("api/novel-growth/skill-tests")
    suspend fun skillTestSuite(@Query("skill") skill: String? = null): SkillTestSuiteResponse

    @POST("api/novel-growth/skill-tests/run-all")
    suspend fun runAllSkillTests(): SkillTestAllResponse

    @GET("api/novels/{id}/compare")
    suspend fun comparisons(@Path("id") id: String): ComparisonsResponse

    @POST("api/novels/{id}/compare")
    suspend fun compareModels(@Path("id") id: String, @Body body: CompareRequest): CompareResponse

    @POST("api/novels/{id}/compare/{cid}/select")
    suspend fun selectComparison(@Path("id") id: String, @Path("cid") cid: String, @Body body: CompareSelectRequest): CompareSelectResponse

    @GET("api/novels/{id}/dreaming")
    suspend fun dreamingLogs(@Path("id") id: String): DreamingLogsResponse

    @POST("api/novels/{id}/dreaming/run")
    suspend fun runDreaming(@Path("id") id: String): DreamingRunResponse

    /* Phase 5：长篇小说记忆系统 */
    @GET("api/novels/{id}/memory/overview")
    suspend fun memoryOverview(@Path("id") id: String): MemoryOverviewResponse

    @GET("api/novels/{id}/memory/items")
    suspend fun memoryItems(
        @Path("id") id: String,
        @Query("type") type: String? = null,
        @Query("subject") subject: String? = null,
        @Query("status") status: String? = null,
        @Query("limit") limit: Int? = null,
    ): MemoryItemsResponse

    @PATCH("api/novels/{id}/memory/items/{itemId}")
    suspend fun patchMemoryItem(@Path("id") id: String, @Path("itemId") itemId: String, @Body body: MemoryItemPatchRequest): MemoryItemResponse

    @GET("api/novels/{id}/memory/characters")
    suspend fun memoryCharacters(@Path("id") id: String): MemoryCharactersResponse

    @GET("api/novels/{id}/memory/events")
    suspend fun memoryEvents(@Path("id") id: String): MemoryEventsResponse

    @GET("api/novels/{id}/memory/foreshadowing")
    suspend fun memoryForeshadowing(@Path("id") id: String): MemoryForeshadowingResponse

    @GET("api/novels/{id}/memory/search")
    suspend fun memorySearch(@Path("id") id: String, @Query("q") q: String): MemorySearchResponse

    @GET("api/novels/{id}/memory/proposals")
    suspend fun memoryProposals(@Path("id") id: String, @Query("status") status: String? = null): MemoryProposalsResponse

    @POST("api/novels/{id}/memory/proposals/{pid}/accept")
    suspend fun acceptMemoryProposal(@Path("id") id: String, @Path("pid") pid: String): MemoryProposalActionResponse

    @POST("api/novels/{id}/memory/proposals/{pid}/reject")
    suspend fun rejectMemoryProposal(@Path("id") id: String, @Path("pid") pid: String): MemoryProposalActionResponse

    @POST("api/novels/{id}/memory/proposals/{pid}/modify")
    suspend fun modifyMemoryProposal(@Path("id") id: String, @Path("pid") pid: String, @Body body: MemoryProposalModifyRequest): MemoryProposalActionResponse

    @GET("api/novels/{id}/memory/conflicts")
    suspend fun memoryConflicts(@Path("id") id: String, @Query("status") status: String? = null): MemoryConflictsResponse

    @POST("api/novels/{id}/memory/rebuild")
    suspend fun rebuildMemory(@Path("id") id: String, @Body body: MemoryRebuildRequest = MemoryRebuildRequest()): MemoryRebuildResponse

    @GET("api/novels/{id}/memory/jobs")
    suspend fun memoryJobs(@Path("id") id: String, @Query("chapter_id") chapterId: String? = null): MemoryJobsResponse

    @POST("api/novels/{id}/memory/jobs/{jid}/retry")
    suspend fun retryMemoryJob(@Path("id") id: String, @Path("jid") jid: String): MemoryJobResponse

    @GET("api/novels/{id}/memory/context")
    suspend fun memoryContext(
        @Path("id") id: String,
        @Query("chapter_id") chapterId: String? = null,
        @Query("task_text") taskText: String? = null,
    ): MemoryContextResponse
}
