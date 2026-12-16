use std::collections::HashMap;

use axum::{
    extract::{Path, Query, State},
    Extension, Json,
};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

use crate::{
    auth::AuthUser,
    error::{AppError, AppResult},
    models::{NotificationDto, NotificationRow, PublicUser, UserRow},
    state::{AppState, EventEnvelope},
};

#[derive(Debug, Deserialize)]
pub struct NotificationQuery {
    pub limit: Option<i64>,
    pub unread: Option<bool>,
}

#[derive(Debug, serde::Serialize)]
pub struct NotificationPage {
    pub items: Vec<NotificationDto>,
    pub unread_count: i64,
}

pub async fn list_notifications(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Query(query): Query<NotificationQuery>,
) -> AppResult<Json<NotificationPage>> {
    let limit = query.limit.unwrap_or(30).clamp(1, 100);
    let unread_only = query.unread.unwrap_or(false);

    let rows = sqlx::query_as::<_, NotificationRow>(
        r#"
        SELECT id, user_id, type AS notification_type, reference_id, conversation_id, actor_id, payload, read_at, created_at
        FROM notifications
        WHERE user_id = $1 AND ($2 = FALSE OR read_at IS NULL)
        ORDER BY created_at DESC
        LIMIT $3
        "#,
    )
    .bind(auth.id)
    .bind(unread_only)
    .bind(limit)
    .fetch_all(&state.db)
    .await?;

    let actor_ids: Vec<Uuid> = rows.iter().filter_map(|row| row.actor_id).collect();
    let actors = if actor_ids.is_empty() {
        Vec::new()
    } else {
        sqlx::query_as::<_, UserRow>("SELECT * FROM users WHERE id = ANY($1)")
            .bind(&actor_ids)
            .fetch_all(&state.db)
            .await?
    };
    let actor_map: HashMap<Uuid, PublicUser> = actors
        .iter()
        .map(|user| (user.id, PublicUser::from(user)))
        .collect();

    let unread_count = unread_count_internal(&state, auth.id).await?;

    let items = rows
        .into_iter()
        .map(|row| NotificationDto {
            id: row.id,
            notification_type: row.notification_type,
            reference_id: row.reference_id,
            conversation_id: row.conversation_id,
            actor: row.actor_id.and_then(|id| actor_map.get(&id).cloned()),
            payload: row.payload,
            read_at: row.read_at,
            created_at: row.created_at,
        })
        .collect();

    Ok(Json(NotificationPage {
        items,
        unread_count,
    }))
}

pub async fn unread_count(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
) -> AppResult<Json<Value>> {
    let count = unread_count_internal(&state, auth.id).await?;
    Ok(Json(json!({ "unread_count": count })))
}

pub async fn mark_read(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Path(notification_id): Path<Uuid>,
) -> AppResult<Json<Value>> {
    let result = sqlx::query(
        "UPDATE notifications SET read_at = now() WHERE id = $1 AND user_id = $2 AND read_at IS NULL",
    )
    .bind(notification_id)
    .bind(auth.id)
    .execute(&state.db)
    .await?;

    if result.rows_affected() == 0 {
        let exists: Option<(Uuid,)> =
            sqlx::query_as("SELECT id FROM notifications WHERE id = $1 AND user_id = $2")
                .bind(notification_id)
                .bind(auth.id)
                .fetch_optional(&state.db)
                .await?;
        if exists.is_none() {
            return Err(AppError::NotFound("Notification not found".to_string()));
        }
    }

    Ok(Json(json!({ "read": true })))
}

pub async fn mark_all_read(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
) -> AppResult<Json<Value>> {
    sqlx::query("UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL")
        .bind(auth.id)
        .execute(&state.db)
        .await?;
    Ok(Json(json!({ "read": true })))
}

async fn unread_count_internal(state: &AppState, user_id: Uuid) -> AppResult<i64> {
    let count: (i64,) = sqlx::query_as(
        "SELECT count(*)::bigint FROM notifications WHERE user_id = $1 AND read_at IS NULL",
    )
    .bind(user_id)
    .fetch_one(&state.db)
    .await?;
    Ok(count.0)
}

pub fn notification_event(
    notification_id: Uuid,
    user_id: Uuid,
    conversation_id: Option<Uuid>,
) -> EventEnvelope {
    let mut data = json!({
        "notification_id": notification_id,
        "user_id": user_id,
    });
    if let Some(conversation_id) = conversation_id {
        data["conversation_id"] = json!(conversation_id);
    }
    EventEnvelope::new("notification.new", data)
}
