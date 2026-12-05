package com.myclaw.app.data.db

import androidx.room.Entity
import androidx.room.Index
import androidx.room.PrimaryKey

@Entity(tableName = "conversations")
data class ConversationEntity(
    @PrimaryKey val id: String,
    val agentId: String,
    val title: String,
    val updatedAt: Long,
    val unread: Int,
    val lastSeq: Long,
)

@Entity(
    tableName = "messages",
    indices = [
        Index("conversationId"),
        Index(value = ["serverId"], unique = true),
        Index("clientMsgId"),
    ],
)
data class MessageEntity(
    @PrimaryKey val uid: String,
    val serverId: String?,
    val seq: Long,
    val conversationId: String,
    val agentId: String,
    val sender: String,
    val messageType: String,
    val content: String,
    val metadataJson: String?,
    val clientMsgId: String?,
    val createdAt: Long,
    val readAt: Long?,
    /** 本地非空：pending | accepted | failed；服务端消息一律 accepted。 */
    val sendStatus: String = "accepted",
    val pending: Boolean,
)

@Entity(tableName = "tasks")
data class TaskEntity(
    @PrimaryKey val id: String,
    val conversationId: String?,
    val title: String,
    val status: String,
    val progress: Int?,
    val steps: Int,
    val result: String?,
    val error: String?,
    val createdAt: Long,
    val updatedAt: Long,
    val finishedAt: Long?,
    val durationMs: Long,
)

@Entity(tableName = "task_events", primaryKeys = ["taskId", "seq"])
data class TaskEventEntity(
    val taskId: String,
    val seq: Long,
    val kind: String,
    val payloadJson: String?,
    val at: Long,
)
