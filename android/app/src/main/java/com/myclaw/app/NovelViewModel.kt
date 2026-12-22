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
import com.myclaw.app.data.NovelPatchRequest
import com.myclaw.app.data.NovelRepository
import com.myclaw.app.data.OutlineDto
import com.myclaw.app.data.OutlineSaveRequest
import com.myclaw.app.data.RelationDto
import com.myclaw.app.data.RelationSaveRequest
import com.myclaw.app.data.RevisionResult
import com.myclaw.app.data.VersionDto
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject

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
        repo.annotations(novelId, null).onSuccess { _annotations.value = it }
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
            .onSuccess { _annotations.value = it }
    }

    /** 后台写完后轮询章节状态，结束或失败时自动停。 */
    fun watchWriting(novelId: String, chapterId: String) = viewModelScope.launch {
        repeat(180) {
            delay(2000)
            val r = repo.chapterDetail(novelId, chapterId).getOrNull() ?: return@launch
            _chapter.value = r.chapter
            _versions.value = r.versions
            if (r.chapter.status == "review" || r.chapter.status == "approved") {
                repo.chapters(novelId).onSuccess { _chapters.value = it }
                _toast.tryEmit(if (r.versions.isNotEmpty()) "这一章写好了" else "写作没成功，正文保持原样")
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
            .onSuccess {
                _chapter.value = _chapter.value?.copy(status = "writing")
                _toast.tryEmit("已交给 AI 创作")
                watchWriting(id, cid)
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

    /** 提交批注给 AI 修改；结果返回给界面显示原文/修改稿/差异/理由。 */
    fun applyAnnotation(
        id: String,
        aid: String,
        onResult: (RevisionResult) -> Unit,
    ) = viewModelScope.launch {
        _busy.value = true
        repo.applyAnnotation(id, aid)
            .onSuccess { r ->
                onResult(r)
                loadChapter(id, _chapter.value?.id ?: "")
            }
            .onFailure { fail(it, "修改失败") }
        _busy.value = false
    }
}
