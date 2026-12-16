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
    common::{clean_text, is_valid_username, like_pattern, normalize_username},
    error::{AppError, AppResult},
    models::{MeUser, PublicUser, UserRow},
    permissions::shares_conversation,
    privacy,
    state::{AppState, EventEnvelope},
};

#[derive(Debug, Deserialize)]
pub struct UpdateProfileRequest {
    pub display_name: Option<String>,
    pub username: Option<String>,
    pub bio: Option<String>,
    pub avatar_url: Option<String>,
    pub custom_status: Option<String>,
    pub presence_state: Option<String>,
    pub privacy: Option<Value>,
    pub settings: Option<Value>,
}

#[derive(Debug, Deserialize)]
pub struct UserSearchQuery {
    pub q: Option<String>,
    pub limit: Option<i64>,
}

#[derive(Debug, FromRow, serde::Serialize)]
pub struct BlockRow {
    pub blocker_id: Uuid,
    pub blocked_user_id: Uuid,
    pub created_at: DateTime<Utc>,
    pub username: String,
    pub display_name: String,
    pub avatar_url: Option<String>,
}

#[derive(Debug, FromRow, serde::Serialize)]
pub struct SessionView {
    pub id: Uuid,
    pub device_name: Option<String>,
    pub user_agent: Option<String>,
    pub ip_address: Option<String>,
    pub created_at: DateTime<Utc>,
    pub last_used_at: DateTime<Utc>,
    pub expires_at: DateTime<Utc>,
}

pub async fn me(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
) -> AppResult<Json<MeUser>> {
    let user = load_current_user(&state, auth.id).await?;
    Ok(Json(MeUser::from(&user)))
}

pub async fn update_me(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Json(payload): Json<UpdateProfileRequest>,
) -> AppResult<Json<MeUser>> {
    let user = load_current_user(&state, auth.id).await?;
    let previous_settings = user.settings.clone();
    let previous_privacy = user.privacy.clone();

    let display_name = payload
        .display_name
        .map(|value| clean_text(&value, 60))
        .filter(|value| !value.is_empty())
        .unwrap_or(user.display_name);

    let username = match payload.username {
        Some(value) => {
            let username = normalize_username(&value);
            if !is_valid_username(&username) {
                return Err(AppError::Validation(
                    "Username must be 3 to 24 characters using lowercase letters, numbers, or underscore"
                        .to_string(),
                ));
            }
            username
        }
        None => user.username,
    };

    let bio = payload
        .bio
        .map(|value| clean_text(&value, 280))
        .unwrap_or(user.bio);

    let custom_status = payload
        .custom_status
        .map(|value| clean_text(&value, 80))
        .unwrap_or(user.custom_status);

    let avatar_url = payload.avatar_url.map(|value| clean_text(&value, 500));
    let presence_state = payload
        .presence_state
        .map(|value| value.trim().to_lowercase())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| user.presence_state.clone());
    if !matches!(presence_state.as_str(), "online" | "away" | "dnd") {
        return Err(AppError::Validation(
            "Presence must be online, away, or dnd".to_string(),
        ));
    }
    let privacy = payload.privacy.unwrap_or(user.privacy);
    let settings = payload.settings.unwrap_or(user.settings);

    let updated = sqlx::query_as::<_, UserRow>(
        r#"
        UPDATE users
        SET display_name = $1,
            username = $2,
            bio = $3,
            avatar_url = $4,
            custom_status = $5,
            presence_state = $6,
            privacy = $7,
            settings = $8,
            updated_at = now()
        WHERE id = $9 AND deleted_at IS NULL
        RETURNING *
        "#,
    )
    .bind(display_name)
    .bind(username)
    .bind(bio)
    .bind(avatar_url)
    .bind(custom_status)
    .bind(&presence_state)
    .bind(privacy)
    .bind(settings)
    .bind(auth.id)
    .fetch_optional(&state.db)
    .await?;

    let updated = updated.ok_or_else(|| AppError::NotFound("User not found".to_string()))?;

    let was_visible = privacy::online_visible(&previous_settings, &previous_privacy);
    let now_visible = privacy::online_visible(&updated.settings, &updated.privacy);
    if presence_state != user.presence_state || was_visible != now_visible {
        let online = state.presence.is_online(auth.id).await;
        let presence = if online && now_visible {
            presence_state.as_str()
        } else {
            "offline"
        };
        let mut event = json!({
            "user_id": auth.id,
            "presence": presence,
            "custom_status": updated.custom_status,
        });
        if privacy::last_seen_visible(&updated.settings, &updated.privacy) {
            event["last_seen_at"] = json!(updated.last_seen_at);
        }
        state.publish(EventEnvelope::new("presence.updated", event));
    }

    audit(
        &state,
        Some(auth.id),
        "user.update_profile",
        "user",
        Some(auth.id),
        json!({}),
    )
    .await;

    Ok(Json(MeUser::from(&updated)))
}

pub async fn get_user(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Path(user_id): Path<Uuid>,
) -> AppResult<Json<PublicUser>> {
    let user = sqlx::query_as::<_, UserRow>(
        "SELECT * FROM users WHERE id = $1 AND deleted_at IS NULL AND is_active = TRUE",
    )
    .bind(user_id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("User not found".to_string()))?;

    if user_id != auth.id
        && privacy::profile_visibility(&user.settings, &user.privacy) == "contacts"
        && !shares_conversation(&state.db, auth.id, user_id).await?
    {
        return Err(AppError::Forbidden(
            "This profile is only visible to contacts".to_string(),
        ));
    }

    Ok(Json(PublicUser::from(&user)))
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
        WHERE deleted_at IS NULL
          AND is_active = TRUE
          AND id <> $1
          AND (lower(username) LIKE $2 OR lower(display_name) LIKE $2)
        ORDER BY
          CASE WHEN lower(username) = $3 THEN 0 ELSE 1 END,
          display_name ASC
        LIMIT $4
        "#,
    )
    .bind(auth.id)
    .bind(pattern)
    .bind(search.to_lowercase())
    .bind(limit)
    .fetch_all(&state.db)
    .await?;

    let mut visible = Vec::with_capacity(users.len());
    for user in &users {
        if privacy::profile_visibility(&user.settings, &user.privacy) == "contacts"
            && !shares_conversation(&state.db, auth.id, user.id).await?
        {
            continue;
        }
        visible.push(PublicUser::from(user));
    }
    Ok(Json(visible))
}

pub async fn block_user(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Path(user_id): Path<Uuid>,
) -> AppResult<Json<serde_json::Value>> {
    if auth.id == user_id {
        return Err(AppError::BadRequest(
            "You cannot block yourself".to_string(),
        ));
    }

    let exists: Option<(Uuid,)> =
        sqlx::query_as("SELECT id FROM users WHERE id = $1 AND deleted_at IS NULL")
            .bind(user_id)
            .fetch_optional(&state.db)
            .await?;
    if exists.is_none() {
        return Err(AppError::NotFound("User not found".to_string()));
    }

    sqlx::query(
        "INSERT INTO user_blocks (blocker_id, blocked_user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
    )
    .bind(auth.id)
    .bind(user_id)
    .execute(&state.db)
    .await?;

    audit(
        &state,
        Some(auth.id),
        "user.block",
        "user",
        Some(user_id),
        json!({}),
    )
    .await;

    Ok(Json(json!({ "blocked": true })))
}

pub async fn unblock_user(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Path(user_id): Path<Uuid>,
) -> AppResult<Json<serde_json::Value>> {
    sqlx::query("DELETE FROM user_blocks WHERE blocker_id = $1 AND blocked_user_id = $2")
        .bind(auth.id)
        .bind(user_id)
        .execute(&state.db)
        .await?;

    Ok(Json(json!({ "blocked": false })))
}

pub async fn list_blocks(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
) -> AppResult<Json<Vec<BlockRow>>> {
    let blocks = sqlx::query_as::<_, BlockRow>(
        r#"
        SELECT b.blocker_id, b.blocked_user_id, b.created_at, u.username, u.display_name, u.avatar_url
        FROM user_blocks b
        JOIN users u ON u.id = b.blocked_user_id
        WHERE b.blocker_id = $1
        ORDER BY b.created_at DESC
        "#,
    )
    .bind(auth.id)
    .fetch_all(&state.db)
    .await?;

    Ok(Json(blocks))
}

pub async fn list_sessions(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
) -> AppResult<Json<Vec<SessionView>>> {
    let sessions = sqlx::query_as::<_, SessionView>(
        r#"
        SELECT id, device_name, user_agent, ip_address, created_at, last_used_at, expires_at
        FROM user_sessions
        WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now()
        ORDER BY last_used_at DESC
        "#,
    )
    .bind(auth.id)
    .fetch_all(&state.db)
    .await?;

    Ok(Json(sessions))
}

pub async fn revoke_session(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Path(session_id): Path<Uuid>,
) -> AppResult<Json<serde_json::Value>> {
    let revoked = sqlx::query(
        "UPDATE user_sessions SET revoked_at = now() WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL",
    )
    .bind(session_id)
    .bind(auth.id)
    .execute(&state.db)
    .await?;

    if revoked.rows_affected() > 0 {
        state.publish(EventEnvelope::new(
            "session.revoked",
            json!({ "user_id": auth.id, "session_id": session_id }),
        ));
    }

    Ok(Json(json!({ "revoked": true })))
}

pub async fn load_current_user(state: &AppState, user_id: Uuid) -> AppResult<UserRow> {
    sqlx::query_as::<_, UserRow>("SELECT * FROM users WHERE id = $1 AND deleted_at IS NULL")
        .bind(user_id)
        .fetch_optional(&state.db)
        .await?
        .ok_or(AppError::Unauthorized)
}
