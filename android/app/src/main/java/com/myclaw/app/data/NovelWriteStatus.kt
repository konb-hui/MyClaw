package com.myclaw.app.data

/** 章节写作轮次的真实结果，只看对应 revision task 的状态，不看历史版本数量。 */
enum class WriteOutcome { RUNNING, DONE, FAILED }

object NovelWriteStatus {
    fun judge(task: RevisionTaskDto?): WriteOutcome = when (task?.status) {
        "done" -> WriteOutcome.DONE
        "failed", "cancelled" -> WriteOutcome.FAILED
        else -> WriteOutcome.RUNNING
    }

    /**
     * 生成界面提示。versionCount 仅供排查/测试传入：即使章节早已有 v1 等旧版本，
     * 只要本轮 task 是 failed，也必须显示失败而不是「写好了」。
     */
    fun message(task: RevisionTaskDto?, versionCount: Int = 0): String {
        @Suppress("UNUSED_VARIABLE") val ignored = versionCount
        return when (judge(task)) {
            WriteOutcome.DONE -> "这一章写好了"
            WriteOutcome.FAILED -> "写作失败：${task?.error?.takeIf { it.isNotBlank() } ?: "未知原因"}"
            WriteOutcome.RUNNING -> "写作中"
        }
    }
}
