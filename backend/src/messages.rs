use std::{collections::HashMap, path::PathBuf};

use axum::{
    extract::{Path, Query, State},
    Extension, Json,
};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::FromRow;
use uuid::Uuid;

use crate::{
    auth::{audit, AuthUser},
    common::clean_text,
    error::{AppError, AppResult},
    models::{
        AttachmentDto, AttachmentRow, MessageDto, MessagePreview, MessageRow, PublicUser,
        ReactionGroup, UserRow,
    },
    notifications::notification_event,
    permissions::{
        conversation_type, ensure_not_blocked, is_group_admin, member_ids, require_member,
        require_permission,
    },
    privacy,
    state::{AppState, EventEnvelope},
};

const ALLOWED_TYPES: [&str; 7] = [
    "text", "image", "video", "audio", "document", "link", "system",
];

#[derive(Debug, Deserialize)]
pub struct MessageQuery {
    pub before: Option<i64>,
    pub limit: Option<i64>,
}

#[derive(Debug, Deserialize, Clone)]
pub struct SendMessageRequest {
    pub content: Option<String>,
    pub message_type: Option<String>,
    pub reply_to_message_id: Option<Uuid>,
    pub thread_root_id: Option<Uuid>,
    pub attachment_ids: Option<Vec<Uuid>>,
    pub mentions: Option<Vec<Uuid>>,
    pub client_id: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct EditMessageRequest {
    pub content: String,
}

#[derive(Debug, Deserialize)]
pub struct ReactionRequest {
    pub emoji: String,
}

#[derive(Debug, Deserialize)]
pub struct ReadRequest {
    pub sequence: i64,
}

#[derive(Debug, Deserialize)]
pub struct PinRequest {
    pub pinned: bool,
}

#[derive(Debug, Deserialize)]
pub struct ForwardRequest {
    pub conversation_ids: Vec<Uuid>,
}

#[derive(Debug, FromRow)]
struct ReplyRow {
    id: Uuid,
    content: String,
    sender_id: Uuid,
    sender_name: String,
    deleted_at: Option<DateTime<Utc>>,
}

#[derive(Debug, FromRow)]
struct ReactionRow {
    message_id: Uuid,
    emoji: String,
    user_id: Uuid,
}

pub async fn list_messages(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Path(conversation_id): Path<Uuid>,
    Query(query): Query<MessageQuery>,
) -> AppResult<Json<Vec<MessageDto>>> {
    require_member(&state.db, conversation_id, auth.id).await?;
    let limit = query.limit.unwrap_or(50).clamp(1, 100);

    let mut rows = sqlx::query_as::<_, MessageRow>(
        r#"
        SELECT * FROM messages
        WHERE conversation_id = $1
          AND ($2::bigint IS NULL OR sequence_number < $2)
        ORDER BY sequence_number DESC
        LIMIT $3
        "#,
    )
    .bind(conversation_id)
    .bind(query.before)
    .bind(limit)
    .fetch_all(&state.db)
    .await?;

    rows.reverse();
    Ok(Json(build_messages(&state, auth.id, rows).await?))
}

pub async fn send_message(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Path(conversation_id): Path<Uuid>,
    Json(payload): Json<SendMessageRequest>,
) -> AppResult<Json<MessageDto>> {
    let message = send_message_internal(&state, auth.id, conversation_id, payload).await?;
    Ok(Json(message))
}

pub async fn send_message_internal(
    state: &AppState,
    sender_id: Uuid,
    conversation_id: Uuid,
    payload: SendMessageRequest,
) -> AppResult<MessageDto> {
    require_member(&state.db, conversation_id, sender_id).await?;

    let client_id = payload
        .client_id
        .as_deref()
        .map(|value| value.trim().chars().take(80).collect::<String>())
        .filter(|value| !value.is_empty());

    if let Some(client_id) = client_id.as_deref() {
        let existing: Option<(Uuid,)> = sqlx::query_as(
            "SELECT id FROM messages WHERE sender_id = $1 AND client_id = $2 LIMIT 1",
        )
        .bind(sender_id)
        .bind(client_id)
        .fetch_optional(&state.db)
        .await?;
        if let Some((message_id,)) = existing {
            return load_message(state, sender_id, message_id).await;
        }
    }

    let message_type = normalize_message_type(payload.message_type.as_deref())?;
    let content = normalize_message_content(payload.content.as_deref())?;
    let attachment_ids = payload.attachment_ids.unwrap_or_default();
    validate_message_body(&content, attachment_ids.len(), &message_type)?;

    let conv_type = conversation_type(&state.db, conversation_id).await?;
    if conv_type == "group" {
        require_permission(&state.db, conversation_id, sender_id, "send_messages").await?;
    }
    if conv_type == "direct" {
        let members = member_ids(&state.db, conversation_id).await?;
        if let Some(other_id) = members.into_iter().find(|id| *id != sender_id) {
            ensure_not_blocked(&state.db, sender_id, other_id).await?;
        }
    }

    if let Some(reply_to) = payload.reply_to_message_id {
        let exists: Option<(Uuid,)> =
            sqlx::query_as("SELECT id FROM messages WHERE id = $1 AND conversation_id = $2")
                .bind(reply_to)
                .bind(conversation_id)
                .fetch_optional(&state.db)
                .await?;
        if exists.is_none() {
            return Err(AppError::BadRequest(
                "The message you are replying to is not in this conversation".to_string(),
            ));
        }
    }

    if let Some(root) = payload.thread_root_id {
        let exists: Option<(Uuid,)> =
            sqlx::query_as("SELECT id FROM messages WHERE id = $1 AND conversation_id = $2")
                .bind(root)
                .bind(conversation_id)
                .fetch_optional(&state.db)
                .await?;
        if exists.is_none() {
            return Err(AppError::BadRequest(
                "That thread does not exist in this conversation".to_string(),
            ));
        }
    }

    let mut mentions = payload.mentions.unwrap_or_default();
    if conv_type == "group" && contains_everyone(&content) {
        require_permission(&state.db, conversation_id, sender_id, "mention_everyone").await?;
        mentions = member_ids(&state.db, conversation_id).await?;
    }
    let message_id = Uuid::now_v7();
    let mut unhidden_recipients: Vec<Uuid> = Vec::new();

    let mut transaction = state.db.begin().await?;
    sqlx::query("SELECT id FROM conversations WHERE id = $1 FOR UPDATE")
        .bind(conversation_id)
        .fetch_one(&mut *transaction)
        .await?;

    let sequence: (i64,) = sqlx::query_as(
        "SELECT COALESCE(MAX(sequence_number), 0) + 1 FROM messages WHERE conversation_id = $1",
    )
    .bind(conversation_id)
    .fetch_one(&mut *transaction)
    .await?;

    sqlx::query(
        r#"
        INSERT INTO messages (id, conversation_id, sender_id, sequence_number, content, message_type, reply_to_message_id, thread_root_id, client_id)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        "#,
    )
    .bind(message_id)
    .bind(conversation_id)
    .bind(sender_id)
    .bind(sequence.0)
    .bind(&content)
    .bind(&message_type)
    .bind(payload.reply_to_message_id)
    .bind(payload.thread_root_id)
    .bind(&client_id)
    .execute(&mut *transaction)
    .await?;

    if !attachment_ids.is_empty() {
        sqlx::query(
            "UPDATE message_attachments SET message_id = $1 WHERE id = ANY($2) AND uploader_id = $3 AND message_id IS NULL",
        )
        .bind(message_id)
        .bind(&attachment_ids)
        .bind(sender_id)
        .execute(&mut *transaction)
        .await?;
    }

    if !mentions.is_empty() {
        sqlx::query(
            r#"
            INSERT INTO message_mentions (message_id, user_id)
            SELECT $1, cm.user_id
            FROM conversation_members cm
            WHERE cm.conversation_id = $2 AND cm.user_id = ANY($3)
            ON CONFLICT DO NOTHING
            "#,
        )
        .bind(message_id)
        .bind(conversation_id)
        .bind(&mentions)
        .execute(&mut *transaction)
        .await?;
    }

    sqlx::query(
        "UPDATE conversation_members SET last_read_sequence = GREATEST(last_read_sequence, $1) WHERE conversation_id = $2 AND user_id = $3",
    )
    .bind(sequence.0)
    .bind(conversation_id)
    .bind(sender_id)
    .execute(&mut *transaction)
    .await?;

    if conv_type == "direct" {
        unhidden_recipients = sqlx::query_scalar::<_, Uuid>(
            "UPDATE conversation_members SET hidden_at = NULL WHERE conversation_id = $1 AND user_id <> $2 AND hidden_at IS NOT NULL RETURNING user_id",
        )
        .bind(conversation_id)
        .bind(sender_id)
        .fetch_all(&mut *transaction)
        .await?;
    }

    sqlx::query(
        "UPDATE conversations SET last_message_at = now(), updated_at = now() WHERE id = $1",
    )
    .bind(conversation_id)
    .execute(&mut *transaction)
    .await?;

    let snippet: String = content.chars().take(140).collect();
    let recipients = sqlx::query_as::<_, (Uuid, Value)>(
        r#"
        SELECT cm.user_id, u.settings
        FROM conversation_members cm
        JOIN users u ON u.id = cm.user_id
        WHERE cm.conversation_id = $1
          AND cm.user_id <> $2
          AND (cm.muted_until IS NULL OR cm.muted_until < now())
        "#,
    )
    .bind(conversation_id)
    .bind(sender_id)
    .fetch_all(&mut *transaction)
    .await?;

    let mut notification_events = Vec::new();
    for (user_id, settings) in recipients {
        if privacy::in_dnd_schedule(&settings, Utc::now()) {
            continue;
        }
        let is_mention = mentions.contains(&user_id);
        if !privacy::notifications_enabled(&settings, is_mention, conv_type == "group") {
            continue;
        }

        let notification_id = Uuid::now_v7();
        sqlx::query(
            r#"
            INSERT INTO notifications (id, user_id, type, reference_id, conversation_id, actor_id, payload)
            VALUES ($1, $2, $3, $4, $5, $6, $7)
            "#,
        )
        .bind(notification_id)
        .bind(user_id)
        .bind(if is_mention { "mention" } else { "message" })
        .bind(message_id)
        .bind(conversation_id)
        .bind(sender_id)
        .bind(json!({
            "preview": snippet,
            "sender_id": sender_id,
            "message_id": message_id,
            "message_type": message_type,
        }))
        .execute(&mut *transaction)
        .await?;
        notification_events.push((notification_id, user_id));
    }

    transaction.commit().await?;

    for (notification_id, user_id) in notification_events {
        state.publish(notification_event(
            notification_id,
            user_id,
            Some(conversation_id),
        ));
    }

    if !unhidden_recipients.is_empty() {
        state.publish(EventEnvelope::new(
            "conversation.updated",
            json!({ "conversation_id": conversation_id, "action": "unhidden" }),
        ));
    }

    if message_type != "system" {
        let recipients = member_ids(&state.db, conversation_id).await?;
        let mut delivered_to_online = false;
        for user_id in recipients {
            if user_id == sender_id || !state.presence.is_online(user_id).await {
                continue;
            }
            let inserted = sqlx::query(
                "INSERT INTO message_deliveries (message_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
            )
            .bind(message_id)
            .bind(user_id)
            .execute(&state.db)
            .await;
            if inserted.is_ok() {
                delivered_to_online = true;
            }
        }
        if delivered_to_online {
            state.publish(EventEnvelope::new(
                "message.delivered",
                json!({
                    "message_id": message_id,
                    "conversation_id": conversation_id,
                    "delivered_at": Utc::now(),
                }),
            ));
        }
    }

    let message = load_message(state, sender_id, message_id).await?;
    state.publish(EventEnvelope::new(
        "message.new",
        serde_json::to_value(&message).unwrap_or(Value::Null),
    ));

    Ok(message)
}

pub async fn forward_message(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Path(message_id): Path<Uuid>,
    Json(payload): Json<ForwardRequest>,
) -> AppResult<Json<Vec<MessageDto>>> {
    let source = load_message_row(&state, message_id).await?;
    require_member(&state.db, source.conversation_id, auth.id).await?;

    if source.deleted_at.is_some() {
        return Err(AppError::BadRequest(
            "Deleted messages cannot be forwarded".to_string(),
        ));
    }
    if source.message_type == "system" {
        return Err(AppError::BadRequest(
            "System messages cannot be forwarded".to_string(),
        ));
    }

    let mut targets = Vec::new();
    for conversation_id in payload.conversation_ids {
        if !targets.contains(&conversation_id) {
            targets.push(conversation_id);
        }
    }
    if targets.is_empty() {
        return Err(AppError::Validation(
            "Choose at least one conversation".to_string(),
        ));
    }
    if targets.len() > 20 {
        return Err(AppError::Validation(
            "Forward to 20 conversations at a time".to_string(),
        ));
    }

    let attachments = sqlx::query_as::<_, AttachmentRow>(
        "SELECT * FROM message_attachments WHERE message_id = $1 ORDER BY created_at ASC",
    )
    .bind(source.id)
    .fetch_all(&state.db)
    .await?;

    let mut forwarded = Vec::with_capacity(targets.len());
    for conversation_id in targets {
        require_member(&state.db, conversation_id, auth.id).await?;
        if conversation_type(&state.db, conversation_id).await? == "direct" {
            let members = member_ids(&state.db, conversation_id).await?;
            if let Some(other_id) = members.into_iter().find(|id| *id != auth.id) {
                ensure_not_blocked(&state.db, auth.id, other_id).await?;
            }
        }

        let mut copied_attachments = Vec::with_capacity(attachments.len());
        for attachment in &attachments {
            let extension = PathBuf::from(&attachment.storage_key)
                .extension()
                .and_then(|value| value.to_str())
                .unwrap_or("bin")
                .to_string();
            let new_id = Uuid::now_v7();
            let storage_key = format!("{new_id}.{extension}");
            state
                .storage
                .copy(&attachment.storage_key, &storage_key, &attachment.mime_type)
                .await?;

            let inserted = sqlx::query(
                r#"
                INSERT INTO message_attachments (id, uploader_id, storage_key, file_name, mime_type, file_size, kind)
                VALUES ($1, $2, $3, $4, $5, $6, $7)
                "#,
            )
            .bind(new_id)
            .bind(auth.id)
            .bind(&storage_key)
            .bind(&attachment.file_name)
            .bind(&attachment.mime_type)
            .bind(attachment.file_size)
            .bind(&attachment.kind)
            .execute(&state.db)
            .await;

            if let Err(error) = inserted {
                let _ = state.storage.delete(&storage_key).await;
                return Err(AppError::from(error));
            }
            copied_attachments.push(new_id);
        }

        let message_type = if copied_attachments.is_empty() {
            "text".to_string()
        } else {
            source.message_type.clone()
        };
        let sent = send_message_internal(
            &state,
            auth.id,
            conversation_id,
            SendMessageRequest {
                content: Some(source.content.clone()).filter(|value| !value.is_empty()),
                message_type: Some(message_type),
                reply_to_message_id: None,
                thread_root_id: None,
                attachment_ids: Some(copied_attachments),
                mentions: None,
                client_id: None,
            },
        )
        .await?;
        forwarded.push(sent);
    }

    audit(
        &state,
        Some(auth.id),
        "message.forward",
        "message",
        Some(message_id),
        json!({ "targets": forwarded.iter().map(|message| message.conversation_id).collect::<Vec<_>>() }),
    )
    .await;

    Ok(Json(forwarded))
}

pub async fn system_event(
    state: &AppState,
    conversation_id: Uuid,
    actor_id: Uuid,
    content: &str,
) -> AppResult<MessageDto> {
    let message_id = Uuid::now_v7();
    let mut transaction = state.db.begin().await?;

    sqlx::query("SELECT id FROM conversations WHERE id = $1 FOR UPDATE")
        .bind(conversation_id)
        .fetch_one(&mut *transaction)
        .await?;

    let sequence: (i64,) = sqlx::query_as(
        "SELECT COALESCE(MAX(sequence_number), 0) + 1 FROM messages WHERE conversation_id = $1",
    )
    .bind(conversation_id)
    .fetch_one(&mut *transaction)
    .await?;

    sqlx::query(
        r#"
        INSERT INTO messages (id, conversation_id, sender_id, sequence_number, content, message_type)
        VALUES ($1, $2, $3, $4, $5, 'system')
        "#,
    )
    .bind(message_id)
    .bind(conversation_id)
    .bind(actor_id)
    .bind(sequence.0)
    .bind(content)
    .execute(&mut *transaction)
    .await?;

    sqlx::query(
        "UPDATE conversations SET last_message_at = now(), updated_at = now() WHERE id = $1",
    )
    .bind(conversation_id)
    .execute(&mut *transaction)
    .await?;

    transaction.commit().await?;

    let message = load_message(state, actor_id, message_id).await?;
    state.publish(EventEnvelope::new(
        "message.new",
        serde_json::to_value(&message).unwrap_or(Value::Null),
    ));
    Ok(message)
}

pub async fn get_message(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Path(message_id): Path<Uuid>,
) -> AppResult<Json<MessageDto>> {
    Ok(Json(load_message(&state, auth.id, message_id).await?))
}

pub async fn edit_message(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Path(message_id): Path<Uuid>,
    Json(payload): Json<EditMessageRequest>,
) -> AppResult<Json<MessageDto>> {
    let updated = edit_message_internal(&state, auth.id, message_id, payload.content).await?;
    Ok(Json(updated))
}

pub async fn edit_message_internal(
    state: &AppState,
    user_id: Uuid,
    message_id: Uuid,
    raw_content: String,
) -> AppResult<MessageDto> {
    let message = load_message_row(state, message_id).await?;
    require_member(&state.db, message.conversation_id, user_id).await?;

    if message.sender_id != user_id {
        return Err(AppError::Forbidden(
            "You can only edit your own messages".to_string(),
        ));
    }
    if message.deleted_at.is_some() {
        return Err(AppError::BadRequest(
            "Deleted messages cannot be edited".to_string(),
        ));
    }

    let content = clean_text(&raw_content, 8000);
    if content.is_empty() {
        return Err(AppError::Validation("Message cannot be empty".to_string()));
    }

    sqlx::query("UPDATE messages SET content = $1, edited_at = now() WHERE id = $2")
        .bind(&content)
        .bind(message_id)
        .execute(&state.db)
        .await?;

    let updated = load_message(state, user_id, message_id).await?;
    state.publish(EventEnvelope::new(
        "message.updated",
        serde_json::to_value(&updated).unwrap_or(Value::Null),
    ));
    Ok(updated)
}

pub async fn delete_message(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Path(message_id): Path<Uuid>,
) -> AppResult<Json<Value>> {
    delete_message_internal(&state, auth.id, message_id).await?;
    Ok(Json(json!({ "deleted": true })))
}

pub async fn delete_message_internal(
    state: &AppState,
    user_id: Uuid,
    message_id: Uuid,
) -> AppResult<()> {
    let message = load_message_row(state, message_id).await?;
    let role = require_member(&state.db, message.conversation_id, user_id).await?;

    if message.sender_id != user_id {
        if !is_group_admin(&role) {
            return Err(AppError::Forbidden(
                "You cannot delete this message".to_string(),
            ));
        }
        if conversation_type(&state.db, message.conversation_id).await? == "group" {
            require_permission(&state.db, message.conversation_id, user_id, "delete_messages")
                .await?;
        }
    }

    sqlx::query(
        "UPDATE messages SET deleted_at = now(), content = '', edited_at = NULL WHERE id = $1",
    )
    .bind(message_id)
    .execute(&state.db)
    .await?;

    state.publish(EventEnvelope::new(
        "message.deleted",
        json!({
            "message_id": message_id,
            "conversation_id": message.conversation_id,
            "sequence": message.sequence_number,
        }),
    ));

    audit(
        state,
        Some(user_id),
        "message.delete",
        "message",
        Some(message_id),
        json!({ "conversation_id": message.conversation_id }),
    )
    .await;

    Ok(())
}

pub async fn toggle_reaction(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Path(message_id): Path<Uuid>,
    Json(payload): Json<ReactionRequest>,
) -> AppResult<Json<Value>> {
    let reactions = toggle_reaction_internal(&state, auth.id, message_id, payload.emoji).await?;
    Ok(Json(json!({ "reactions": reactions })))
}

pub async fn toggle_reaction_internal(
    state: &AppState,
    user_id: Uuid,
    message_id: Uuid,
    raw_emoji: String,
) -> AppResult<Vec<ReactionGroup>> {
    let message = load_message_row(state, message_id).await?;
    require_member(&state.db, message.conversation_id, user_id).await?;

    let emoji = normalize_emoji(&raw_emoji)?;

    let existing: Option<(Uuid,)> = sqlx::query_as(
        "SELECT id FROM message_reactions WHERE message_id = $1 AND user_id = $2 AND emoji = $3",
    )
    .bind(message_id)
    .bind(user_id)
    .bind(&emoji)
    .fetch_optional(&state.db)
    .await?;

    if let Some((id,)) = existing {
        sqlx::query("DELETE FROM message_reactions WHERE id = $1")
            .bind(id)
            .execute(&state.db)
            .await?;
    } else {
        sqlx::query(
            "INSERT INTO message_reactions (id, message_id, user_id, emoji) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING",
        )
        .bind(Uuid::now_v7())
        .bind(message_id)
        .bind(user_id)
        .bind(&emoji)
        .execute(&state.db)
        .await?;
    }

    let reactions = load_reactions(state, message_id, user_id).await?;
    state.publish(EventEnvelope::new(
        "message.reaction.updated",
        json!({
            "message_id": message_id,
            "conversation_id": message.conversation_id,
            "reactions": reactions,
        }),
    ));

    Ok(reactions)
}

pub async fn remove_reaction(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Path(message_id): Path<Uuid>,
    Json(payload): Json<ReactionRequest>,
) -> AppResult<Json<Value>> {
    let message = load_message_row(&state, message_id).await?;
    require_member(&state.db, message.conversation_id, auth.id).await?;

    let emoji = normalize_emoji(&payload.emoji)?;

    sqlx::query(
        "DELETE FROM message_reactions WHERE message_id = $1 AND user_id = $2 AND emoji = $3",
    )
    .bind(message_id)
    .bind(auth.id)
    .bind(&emoji)
    .execute(&state.db)
    .await?;

    let reactions = load_reactions(&state, message_id, auth.id).await?;
    state.publish(EventEnvelope::new(
        "message.reaction.updated",
        json!({
            "message_id": message_id,
            "conversation_id": message.conversation_id,
            "reactions": reactions,
        }),
    ));

    Ok(Json(json!({ "reactions": reactions })))
}

pub async fn mark_read(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Path(conversation_id): Path<Uuid>,
    Json(payload): Json<ReadRequest>,
) -> AppResult<Json<Value>> {
    require_member(&state.db, conversation_id, auth.id).await?;
    let sequence = payload.sequence.max(0);

    sqlx::query(
        "UPDATE conversation_members SET last_read_sequence = GREATEST(last_read_sequence, $1) WHERE conversation_id = $2 AND user_id = $3",
    )
    .bind(sequence)
    .bind(conversation_id)
    .bind(auth.id)
    .execute(&state.db)
    .await?;

    if sequence > 0 {
        sqlx::query(
            r#"
            INSERT INTO message_deliveries (message_id, user_id)
            SELECT id, $1 FROM messages
            WHERE conversation_id = $2
              AND sequence_number <= $3
              AND sender_id <> $1
              AND message_type <> 'system'
            ON CONFLICT DO NOTHING
            "#,
        )
        .bind(auth.id)
        .bind(conversation_id)
        .bind(sequence)
        .execute(&state.db)
        .await?;
    }

    let privacy_row: (Value, Value) =
        sqlx::query_as("SELECT settings, privacy FROM users WHERE id = $1")
            .bind(auth.id)
            .fetch_one(&state.db)
            .await?;
    let receipts_enabled = privacy::read_receipts_enabled(&privacy_row.0, &privacy_row.1);

    if sequence > 0 && receipts_enabled {
        sqlx::query(
            r#"
            INSERT INTO message_reads (id, message_id, user_id)
            SELECT gen_random_uuid(), id, $1 FROM messages
            WHERE conversation_id = $2 AND sequence_number = $3
            ON CONFLICT DO NOTHING
            "#,
        )
        .bind(auth.id)
        .bind(conversation_id)
        .bind(sequence)
        .execute(&state.db)
        .await?;

        state.publish(EventEnvelope::new(
            "message.read",
            json!({
                "conversation_id": conversation_id,
                "user_id": auth.id,
                "sequence": sequence,
            }),
        ));
    }

    Ok(Json(json!({ "unread_count": 0 })))
}

pub async fn thread_messages(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Path(message_id): Path<Uuid>,
) -> AppResult<Json<Vec<MessageDto>>> {
    let root = load_message_row(&state, message_id).await?;
    require_member(&state.db, root.conversation_id, auth.id).await?;

    let rows = sqlx::query_as::<_, MessageRow>(
        "SELECT * FROM messages WHERE thread_root_id = $1 ORDER BY sequence_number ASC LIMIT 200",
    )
    .bind(message_id)
    .fetch_all(&state.db)
    .await?;

    Ok(Json(build_messages(&state, auth.id, rows).await?))
}

pub async fn pin_message(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Path(message_id): Path<Uuid>,
    Json(payload): Json<PinRequest>,
) -> AppResult<Json<Value>> {
    let message = load_message_row(&state, message_id).await?;
    require_member(&state.db, message.conversation_id, auth.id).await?;
    let conv_type = conversation_type(&state.db, message.conversation_id).await?;

    if conv_type == "group" {
        require_permission(&state.db, message.conversation_id, auth.id, "pin_messages").await?;
    }

    sqlx::query(
        "UPDATE messages SET pinned_at = CASE WHEN $1 THEN now() ELSE NULL END WHERE id = $2",
    )
    .bind(payload.pinned)
    .bind(message_id)
    .execute(&state.db)
    .await?;

    let updated = load_message(&state, auth.id, message_id).await?;
    state.publish(EventEnvelope::new(
        "message.updated",
        serde_json::to_value(&updated).unwrap_or(Value::Null),
    ));

    Ok(Json(json!({ "pinned": payload.pinned })))
}

pub async fn pinned_messages(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Path(conversation_id): Path<Uuid>,
) -> AppResult<Json<Vec<MessageDto>>> {
    require_member(&state.db, conversation_id, auth.id).await?;
    let rows = sqlx::query_as::<_, MessageRow>(
        "SELECT * FROM messages WHERE conversation_id = $1 AND pinned_at IS NOT NULL AND deleted_at IS NULL ORDER BY pinned_at DESC LIMIT 50",
    )
    .bind(conversation_id)
    .fetch_all(&state.db)
    .await?;
    Ok(Json(build_messages(&state, auth.id, rows).await?))
}

pub async fn conversation_media(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Path(conversation_id): Path<Uuid>,
) -> AppResult<Json<Vec<AttachmentDto>>> {
    require_member(&state.db, conversation_id, auth.id).await?;
    let rows = sqlx::query_as::<_, AttachmentRow>(
        r#"
        SELECT a.* FROM message_attachments a
        JOIN messages m ON m.id = a.message_id
        WHERE m.conversation_id = $1 AND m.deleted_at IS NULL
        ORDER BY a.created_at DESC LIMIT 100
        "#,
    )
    .bind(conversation_id)
    .fetch_all(&state.db)
    .await?;

    Ok(Json(
        rows.iter().map(|row| attachment_dto(&state, row)).collect(),
    ))
}

fn normalize_message_type(value: Option<&str>) -> AppResult<String> {
    let message_type = value.unwrap_or("text");
    if !ALLOWED_TYPES.contains(&message_type) {
        return Err(AppError::Validation("Unsupported message type".to_string()));
    }
    Ok(message_type.to_string())
}

fn normalize_message_content(value: Option<&str>) -> AppResult<String> {
    let content = value.map(|value| value.trim().to_string()).unwrap_or_default();
    if content.chars().count() > 8000 {
        return Err(AppError::Validation(
            "Messages must be 8000 characters or fewer".to_string(),
        ));
    }
    Ok(content)
}

fn validate_message_body(
    content: &str,
    attachment_count: usize,
    message_type: &str,
) -> AppResult<()> {
    if content.is_empty() && attachment_count == 0 && message_type != "system" {
        return Err(AppError::Validation(
            "Write a message or attach a file".to_string(),
        ));
    }
    Ok(())
}

fn normalize_emoji(value: &str) -> AppResult<String> {
    let emoji: String = value.trim().chars().take(16).collect();
    if emoji.is_empty() {
        return Err(AppError::Validation("Choose a reaction".to_string()));
    }
    Ok(emoji)
}

fn contains_everyone(content: &str) -> bool {
    content
        .split(|character: char| character.is_whitespace() || character == ',' || character == '.')
        .any(|word| word.trim_matches(|character: char| !character.is_ascii_alphanumeric() && character != '@') == "@everyone")
}

async fn load_message(
    state: &AppState,
    viewer_id: Uuid,
    message_id: Uuid,
) -> AppResult<MessageDto> {
    let row = load_message_row(state, message_id).await?;
    require_member(&state.db, row.conversation_id, viewer_id).await?;
    let mut messages = build_messages(state, viewer_id, vec![row]).await?;
    messages
        .pop()
        .ok_or_else(|| AppError::NotFound("Message not found".to_string()))
}

pub async fn load_message_row(state: &AppState, message_id: Uuid) -> AppResult<MessageRow> {
    sqlx::query_as::<_, MessageRow>("SELECT * FROM messages WHERE id = $1")
        .bind(message_id)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound("Message not found".to_string()))
}

pub async fn build_messages(
    state: &AppState,
    viewer_id: Uuid,
    rows: Vec<MessageRow>,
) -> AppResult<Vec<MessageDto>> {
    if rows.is_empty() {
        return Ok(Vec::new());
    }

    let message_ids: Vec<Uuid> = rows.iter().map(|row| row.id).collect();
    let sender_ids: Vec<Uuid> = rows.iter().map(|row| row.sender_id).collect();
    let reply_ids: Vec<Uuid> = rows
        .iter()
        .filter_map(|row| row.reply_to_message_id)
        .collect();

    let senders = if sender_ids.is_empty() {
        Vec::new()
    } else {
        sqlx::query_as::<_, UserRow>("SELECT * FROM users WHERE id = ANY($1)")
            .bind(&sender_ids)
            .fetch_all(&state.db)
            .await?
    };
    let sender_map: HashMap<Uuid, PublicUser> = senders
        .iter()
        .map(|user| (user.id, PublicUser::from(user)))
        .collect();

    let replies = if reply_ids.is_empty() {
        Vec::new()
    } else {
        sqlx::query_as::<_, ReplyRow>(
            r#"
            SELECT m.id, m.content, m.sender_id, u.display_name AS sender_name, m.deleted_at
            FROM messages m
            JOIN users u ON u.id = m.sender_id
            WHERE m.id = ANY($1)
            "#,
        )
        .bind(&reply_ids)
        .fetch_all(&state.db)
        .await?
    };
    let reply_map: HashMap<Uuid, MessagePreview> = replies
        .into_iter()
        .map(|reply| {
            let deleted = reply.deleted_at.is_some();
            (
                reply.id,
                MessagePreview {
                    id: reply.id,
                    content: if deleted {
                        "This message was deleted".to_string()
                    } else {
                        reply.content
                    },
                    sender_id: reply.sender_id,
                    sender_name: reply.sender_name,
                    deleted,
                },
            )
        })
        .collect();

    let reaction_rows = sqlx::query_as::<_, ReactionRow>(
        "SELECT message_id, emoji, user_id FROM message_reactions WHERE message_id = ANY($1)",
    )
    .bind(&message_ids)
    .fetch_all(&state.db)
    .await?;

    let mut reaction_map: HashMap<Uuid, HashMap<String, Vec<Uuid>>> = HashMap::new();
    for reaction in reaction_rows {
        reaction_map
            .entry(reaction.message_id)
            .or_default()
            .entry(reaction.emoji)
            .or_default()
            .push(reaction.user_id);
    }

    let attachments = sqlx::query_as::<_, AttachmentRow>(
        "SELECT * FROM message_attachments WHERE message_id = ANY($1)",
    )
    .bind(&message_ids)
    .fetch_all(&state.db)
    .await?;

    let delivery_rows = sqlx::query_as::<_, (Uuid, chrono::DateTime<Utc>)>(
        "SELECT message_id, MAX(delivered_at) FROM message_deliveries WHERE message_id = ANY($1) GROUP BY message_id",
    )
    .bind(&message_ids)
    .fetch_all(&state.db)
    .await?;
    let delivery_map: HashMap<Uuid, chrono::DateTime<Utc>> =
        delivery_rows.into_iter().collect();

    let mut attachment_map: HashMap<Uuid, Vec<AttachmentDto>> = HashMap::new();
    for attachment in &attachments {
        if let Some(message_id) = attachment.message_id {
            attachment_map
                .entry(message_id)
                .or_default()
                .push(attachment_dto(state, attachment));
        }
    }

    let mut output = Vec::with_capacity(rows.len());
    for row in rows {
        let deleted = row.deleted_at.is_some();
        let reactions = if deleted {
            Vec::new()
        } else {
            reaction_map
                .remove(&row.id)
                .unwrap_or_default()
                .into_iter()
                .map(|(emoji, users)| ReactionGroup {
                    count: users.len() as i64,
                    reacted_by_me: users.contains(&viewer_id),
                    emoji,
                    users,
                })
                .collect()
        };

        output.push(MessageDto {
            id: row.id,
            conversation_id: row.conversation_id,
            sender_id: row.sender_id,
            sequence_number: row.sequence_number,
            content: if deleted { String::new() } else { row.content },
            message_type: if deleted {
                "text".to_string()
            } else {
                row.message_type
            },
            reply_to_message_id: row.reply_to_message_id,
            thread_root_id: row.thread_root_id,
            client_id: row.client_id,
            pinned_at: row.pinned_at,
            edited_at: row.edited_at,
            deleted_at: row.deleted_at,
            delivered_at: delivery_map.get(&row.id).copied(),
            created_at: row.created_at,
            sender: sender_map.get(&row.sender_id).cloned(),
            reply_preview: row
                .reply_to_message_id
                .and_then(|id| reply_map.get(&id).cloned()),
            reactions,
            attachments: if deleted {
                Vec::new()
            } else {
                attachment_map.remove(&row.id).unwrap_or_default()
            },
        });
    }

    Ok(output)
}

async fn load_reactions(
    state: &AppState,
    message_id: Uuid,
    viewer_id: Uuid,
) -> AppResult<Vec<ReactionGroup>> {
    let rows = sqlx::query_as::<_, ReactionRow>(
        "SELECT message_id, emoji, user_id FROM message_reactions WHERE message_id = $1",
    )
    .bind(message_id)
    .fetch_all(&state.db)
    .await?;

    let mut grouped: HashMap<String, Vec<Uuid>> = HashMap::new();
    for row in rows {
        grouped.entry(row.emoji).or_default().push(row.user_id);
    }

    Ok(grouped
        .into_iter()
        .map(|(emoji, users)| ReactionGroup {
            count: users.len() as i64,
            reacted_by_me: users.contains(&viewer_id),
            emoji,
            users,
        })
        .collect())
}

fn attachment_dto(state: &AppState, attachment: &AttachmentRow) -> AttachmentDto {
    AttachmentDto {
        id: attachment.id,
        message_id: attachment.message_id,
        file_name: attachment.file_name.clone(),
        mime_type: attachment.mime_type.clone(),
        file_size: attachment.file_size,
        kind: attachment.kind.clone(),
        url: format!(
            "{}/api/v1/attachments/{}",
            state.config.public_base_url.trim_end_matches('/'),
            attachment.id
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn message_types_are_allowlisted() {
        assert_eq!(normalize_message_type(None).unwrap(), "text");
        assert_eq!(normalize_message_type(Some("image")).unwrap(), "image");
        assert!(normalize_message_type(Some("html")).is_err());
    }

    #[test]
    fn message_content_is_trimmed_and_bounded() {
        assert_eq!(normalize_message_content(Some("  hello  ")).unwrap(), "hello");
        assert!(normalize_message_content(Some(&"x".repeat(8001))).is_err());
    }

    #[test]
    fn empty_messages_need_attachments() {
        assert!(validate_message_body("", 0, "text").is_err());
        assert!(validate_message_body("", 1, "image").is_ok());
        assert!(validate_message_body("", 0, "system").is_ok());
    }

    #[test]
    fn reactions_reject_empty_and_trim_long_values() {
        assert!(normalize_emoji("   ").is_err());
        assert_eq!(normalize_emoji("  fire  ").unwrap(), "fire");
        assert_eq!(normalize_emoji(&"x".repeat(20)).unwrap().chars().count(), 16);
    }

    #[test]
    fn everyone_mentions_are_detected_at_word_boundaries() {
        assert!(contains_everyone("hello @everyone"));
        assert!(contains_everyone("@everyone, please read"));
        assert!(!contains_everyone("mail me at not@everyone.com"));
    }
}
