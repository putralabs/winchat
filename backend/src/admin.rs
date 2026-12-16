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
    models::AuditLogRow,
    notifications::notification_event,
    state::{AppState, EventEnvelope},
};

#[derive(Debug, FromRow, serde::Serialize)]
pub struct AdminUser {
    pub id: Uuid,
    pub username: String,
    pub email: String,
    pub display_name: String,
    pub avatar_url: Option<String>,
    pub role: String,
    pub is_active: bool,
    pub email_verified_at: Option<DateTime<Utc>>,
    pub last_seen_at: DateTime<Utc>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct AdminUserQuery {
    pub q: Option<String>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

#[derive(Debug, Deserialize)]
pub struct SetActiveRequest {
    pub is_active: bool,
}

#[derive(Debug, Deserialize)]
pub struct AuditQuery {
    pub limit: Option<i64>,
}

#[derive(Debug, Deserialize)]
pub struct AnnouncementRequest {
    pub message: Option<String>,
}

fn require_admin(auth: &AuthUser) -> AppResult<()> {
    if auth.role != "admin" {
        return Err(AppError::Forbidden(
            "Administrator access is required".to_string(),
        ));
    }
    Ok(())
}

pub async fn stats(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
) -> AppResult<Json<Value>> {
    require_admin(&auth)?;

    let users: (i64,) =
        sqlx::query_as("SELECT count(*)::bigint FROM users WHERE deleted_at IS NULL")
            .fetch_one(&state.db)
            .await?;
    let active_users: (i64,) = sqlx::query_as(
        "SELECT count(*)::bigint FROM users WHERE deleted_at IS NULL AND is_active = TRUE",
    )
    .fetch_one(&state.db)
    .await?;
    let conversations: (i64,) = sqlx::query_as("SELECT count(*)::bigint FROM conversations")
        .fetch_one(&state.db)
        .await?;
    let messages: (i64,) =
        sqlx::query_as("SELECT count(*)::bigint FROM messages WHERE deleted_at IS NULL")
            .fetch_one(&state.db)
            .await?;
    let messages_today: (i64,) = sqlx::query_as(
        "SELECT count(*)::bigint FROM messages WHERE created_at > now() - interval '24 hours' AND deleted_at IS NULL",
    )
    .fetch_one(&state.db)
    .await?;
    let online = state.presence.online_users().await.len() as i64;
    let database_up = sqlx::query_scalar::<_, i32>("SELECT 1")
        .fetch_one(&state.db)
        .await
        .is_ok();

    Ok(Json(json!({
        "users": users.0,
        "active_users": active_users.0,
        "conversations": conversations.0,
        "messages": messages.0,
        "messages_today": messages_today.0,
        "online_now": online,
        "server": {
            "database_up": database_up,
            "redis_connected": state.redis.is_some(),
            "uptime_seconds": state.started_at.elapsed().as_secs(),
            "version": env!("CARGO_PKG_VERSION"),
        },
    })))
}

pub async fn list_users(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Query(query): Query<AdminUserQuery>,
) -> AppResult<Json<Vec<AdminUser>>> {
    require_admin(&auth)?;
    let limit = query.limit.unwrap_or(50).clamp(1, 100);
    let offset = query.offset.unwrap_or(0).max(0);
    let raw = query.q.unwrap_or_default();
    let pattern = format!("%{}%", raw.trim().to_lowercase().replace('%', ""));

    let users = sqlx::query_as::<_, AdminUser>(
        r#"
        SELECT id, username, email, display_name, avatar_url, role, is_active, email_verified_at, last_seen_at, created_at
        FROM users
        WHERE deleted_at IS NULL
          AND (lower(username) LIKE $1 OR lower(email) LIKE $1 OR lower(display_name) LIKE $1)
        ORDER BY created_at DESC
        LIMIT $2 OFFSET $3
        "#,
    )
    .bind(pattern)
    .bind(limit)
    .bind(offset)
    .fetch_all(&state.db)
    .await?;

    Ok(Json(users))
}

pub async fn set_user_active(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Path(user_id): Path<Uuid>,
    Json(payload): Json<SetActiveRequest>,
) -> AppResult<Json<Value>> {
    require_admin(&auth)?;
    if user_id == auth.id && !payload.is_active {
        return Err(AppError::BadRequest(
            "You cannot suspend your own account".to_string(),
        ));
    }

    let result = sqlx::query(
        "UPDATE users SET is_active = $1, updated_at = now() WHERE id = $2 AND deleted_at IS NULL",
    )
    .bind(payload.is_active)
    .bind(user_id)
    .execute(&state.db)
    .await?;

    if result.rows_affected() == 0 {
        return Err(AppError::NotFound("User not found".to_string()));
    }

    if !payload.is_active {
        sqlx::query(
            "UPDATE user_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL",
        )
        .bind(user_id)
        .execute(&state.db)
        .await?;

        state.publish(EventEnvelope::new(
            "account.suspended",
            json!({ "user_id": user_id }),
        ));
    }

    audit(
        &state,
        Some(auth.id),
        "admin.set_active",
        "user",
        Some(user_id),
        json!({ "is_active": payload.is_active }),
    )
    .await;

    Ok(Json(json!({ "is_active": payload.is_active })))
}

pub async fn announce(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Json(payload): Json<AnnouncementRequest>,
) -> AppResult<Json<Value>> {
    require_admin(&auth)?;
    let message = payload
        .message
        .as_deref()
        .map(|value| clean_text(value, 500))
        .filter(|value| !value.is_empty())
        .ok_or_else(|| AppError::Validation("Write an announcement first".to_string()))?;

    let recipients: Vec<(Uuid,)> = sqlx::query_as(
        "SELECT id FROM users WHERE is_active = TRUE AND deleted_at IS NULL",
    )
    .fetch_all(&state.db)
    .await?;

    for (user_id,) in &recipients {
        let notification_id = Uuid::now_v7();
        sqlx::query(
            r#"
            INSERT INTO notifications (id, user_id, type, actor_id, payload)
            VALUES ($1, $2, 'admin_announcement', $3, $4)
            "#,
        )
        .bind(notification_id)
        .bind(user_id)
        .bind(auth.id)
        .bind(json!({ "preview": message, "message": message }))
        .execute(&state.db)
        .await?;
        state.publish(notification_event(notification_id, *user_id, None));
    }

    audit(
        &state,
        Some(auth.id),
        "admin.announcement",
        "user",
        None,
        json!({ "recipients": recipients.len(), "message": message }),
    )
    .await;

    Ok(Json(json!({ "sent": recipients.len() })))
}

pub async fn audit_logs(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Query(query): Query<AuditQuery>,
) -> AppResult<Json<Vec<AuditLogRow>>> {
    require_admin(&auth)?;
    let limit = query.limit.unwrap_or(50).clamp(1, 200);
    let logs = sqlx::query_as::<_, AuditLogRow>(
        "SELECT id, actor_id, action, target_type, target_id, metadata, created_at FROM audit_logs ORDER BY created_at DESC LIMIT $1",
    )
    .bind(limit)
    .fetch_all(&state.db)
    .await?;
    Ok(Json(logs))
}
