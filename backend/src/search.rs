use axum::{
    extract::{Query, State},
    Extension, Json,
};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use uuid::Uuid;

use crate::{
    auth::AuthUser,
    common::like_pattern,
    error::{AppError, AppResult},
    messages::build_messages,
    models::{MessageDto, MessageRow, PublicUser, UserRow},
    state::AppState,
};

#[derive(Debug, Deserialize)]
pub struct MessageSearchQuery {
    pub q: Option<String>,
    pub conversation_id: Option<Uuid>,
    pub sender_id: Option<Uuid>,
    pub from: Option<DateTime<Utc>>,
    pub to: Option<DateTime<Utc>>,
    pub message_type: Option<String>,
    pub has_link: Option<bool>,
    pub before: Option<i64>,
    pub limit: Option<i64>,
}

#[derive(Debug, Deserialize)]
pub struct UserSearchQuery {
    pub q: Option<String>,
    pub limit: Option<i64>,
}

pub async fn search_messages(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Query(query): Query<MessageSearchQuery>,
) -> AppResult<Json<Vec<MessageDto>>> {
    let raw = query.q.unwrap_or_default();
    let search = raw.trim();
    if search.chars().count() > 100 {
        return Err(AppError::Validation(
            "Search terms must be 100 characters or fewer".to_string(),
        ));
    }

    let message_type = query
        .message_type
        .as_deref()
        .map(|value| value.trim().to_lowercase())
        .filter(|value| !value.is_empty());
    let has_link = query.has_link.unwrap_or(false);
    let has_filters = query.conversation_id.is_some()
        || query.sender_id.is_some()
        || query.from.is_some()
        || query.to.is_some()
        || message_type.is_some()
        || has_link;
    if search.is_empty() && !has_filters {
        return Ok(Json(Vec::new()));
    }

    let limit = query.limit.unwrap_or(30).clamp(1, 50);
    let pattern = if search.is_empty() {
        "%".to_string()
    } else {
        like_pattern(search)
    };

    let rows = sqlx::query_as::<_, MessageRow>(
        r#"
        SELECT m.* FROM messages m
        WHERE m.deleted_at IS NULL
          AND m.content ILIKE $1
          AND EXISTS (
              SELECT 1 FROM conversation_members cm
              WHERE cm.conversation_id = m.conversation_id AND cm.user_id = $2
          )
          AND ($3::uuid IS NULL OR m.conversation_id = $3)
          AND ($4::uuid IS NULL OR m.sender_id = $4)
          AND ($5::timestamptz IS NULL OR m.created_at >= $5)
          AND ($6::timestamptz IS NULL OR m.created_at <= $6)
          AND ($7::text IS NULL OR m.message_type = $7)
          AND ($8::boolean IS NULL OR ($8 = TRUE AND m.content ~* 'https?://'))
          AND ($9::bigint IS NULL OR m.sequence_number < $9)
        ORDER BY m.created_at DESC
        LIMIT $10
        "#,
    )
    .bind(pattern)
    .bind(auth.id)
    .bind(query.conversation_id)
    .bind(query.sender_id)
    .bind(query.from)
    .bind(query.to)
    .bind(message_type)
    .bind(if has_link { Some(true) } else { None })
    .bind(query.before)
    .bind(limit)
    .fetch_all(&state.db)
    .await?;

    Ok(Json(build_messages(&state, auth.id, rows).await?))
}

pub async fn search_users(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Query(query): Query<UserSearchQuery>,
) -> AppResult<Json<Vec<PublicUser>>> {
    let raw = query.q.unwrap_or_default();
    let search = raw.trim();
    if search.is_empty() {
        return Ok(Json(Vec::new()));
    }

    let limit = query.limit.unwrap_or(12).clamp(1, 30);
    let pattern = like_pattern(search);

    let users = sqlx::query_as::<_, UserRow>(
        r#"
        SELECT * FROM users
        WHERE deleted_at IS NULL AND is_active = TRUE AND id <> $1
          AND (lower(username) LIKE $2 OR lower(display_name) LIKE $2)
        ORDER BY display_name ASC
        LIMIT $3
        "#,
    )
    .bind(auth.id)
    .bind(pattern)
    .bind(limit)
    .fetch_all(&state.db)
    .await?;

    if search.len() > 100 {
        return Err(AppError::Validation(
            "Search terms must be 100 characters or fewer".to_string(),
        ));
    }

    Ok(Json(users.iter().map(PublicUser::from).collect()))
}
