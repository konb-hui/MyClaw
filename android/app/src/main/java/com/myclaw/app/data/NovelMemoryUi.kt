package com.myclaw.app.data

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/** 记忆系统的展示/状态纯逻辑，供界面和单测共用。 */
object NovelMemoryUi {
    fun typeLabel(type: String): String = when (type) {
        "character" -> "人物资料"
        "character_state" -> "人物状态"
        "character_relationship" -> "人物关系"
        "event" -> "剧情事件"
        "world_rule" -> "世界规则"
        "location" -> "地点"
        "item" -> "物品"
        "faction" -> "组织势力"
        "foreshadowing" -> "伏笔"
        "chapter_summary" -> "章节摘要"
        "character_knowledge" -> "人物认知"
        else -> type.ifBlank { "未知类型" }
    }

    fun statusLabel(status: String): String = when (status) {
        "active" -> "生效中"
        "pending" -> "待审核"
        "uncertain" -> "推断（待核实）"
        "superseded" -> "已被新状态替代"
        "invalidated" -> "已失效"
        "stale" -> "待重新核对"
        "rejected" -> "已拒绝"
        else -> status.ifBlank { "未知" }
    }

    fun riskLabel(risk: String): String = when (risk) {
        "low" -> "低风险 · 自动接受"
        "medium" -> "中风险 · 需审核"
        "high" -> "高风险 · 必须确认"
        else -> risk
    }

    fun operationLabel(operation: String): String = when (operation) {
        "create" -> "新增记忆"
        "update" -> "补充/更新"
        "supersede" -> "替换旧记忆"
        "invalidate" -> "使旧记忆失效"
        else -> operation
    }

    fun reviewStatusLabel(status: String): String = when (status) {
        "pending" -> "待审核"
        "accepted" -> "已接受"
        "auto_accepted" -> "自动接受"
        "rejected" -> "已拒绝"
        else -> status
    }

    fun jobStatusLabel(status: String): String = when (status) {
        "queued" -> "排队中"
        "running" -> "提取中"
        "done" -> "已完成"
        "failed" -> "失败"
        "cancelled" -> "已作废"
        else -> status.ifBlank { "无任务" }
    }

    fun jobTypeLabel(type: String): String = when (type) {
        "extract" -> "提取记忆"
        "rebuild" -> "改稿重建"
        "reindex" -> "重建索引"
        else -> type
    }

    /** 结构化 value 转成可读文本，不把 JSON 花括号直接甩到界面上。 */
    fun valueText(e: JsonElement?): String = when (e) {
        null, is JsonNull -> ""
        is JsonPrimitive -> e.content.replace("\\n", "\n")
        is JsonObject -> e.entries.joinToString("\n") { (k, v) ->
            val text = valueText(v).trim()
            if (text.contains("\n")) "$k：\n$text" else "$k：$text"
        }
        is JsonArray -> e.joinToString("\n") { item ->
            val text = valueText(item).trim().replace("\n", "\n  ")
            "· $text"
        }
        else -> e.toString()
    }

    /** 故事时间缺失时必须明确显示未知，不拿章节号替代故事时间。 */
    fun eventTimeLabel(storyTime: String?, unknown: Boolean): String =
        if (!storyTime.isNullOrBlank() && !unknown) storyTime else "故事时间未知"
}
