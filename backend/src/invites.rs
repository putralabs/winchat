use axum::{
    extract::{Path, State},
    Extension, Json,
};
use chrono::{DateTime, Duration, Utc};
use serde::Deserialize;
use serde_json::json;
use sqlx::FromRow;
use uuid::Uuid;

use crate::{
    auth::{audit, AuthUser},
    common::{hash_token, random_token},
    error::{AppError, AppResult},
    notifications::notification_event,
    permissions::{conversation_type, require_permission},
    state::{AppState, EventEnvelope},
};

#[derive(Debug, Deserialize)]
pub struct CreateInviteRequest {
    pub expires_in_hours: Option<i64>,
    pub max_uses: Option<i64>,
}

#[derive(Debug, FromRow, serde::Serialize)]
pub struct InviteView {
    pub id: Uuid,
    pub conversation_id: Uuid,
    pub created_by: Uuid,
    pub expires_at: Option<DateTime<Utc>>,
    pub max_uses: Option<i32>,
    pub usage_count: i32,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, serde::Serialize)]
pub struct CreatedInvite {
    #[serde(flatten)]
    pub invite: InviteView,
    pub code: String,
}

#[derive(Debug, FromRow)]
struct InviteRow {
    id: Uuid,
    conversation_id: Uuid,
    created_by: Uuid,
    expires_at: Option<DateTime<Utc>>,
    max_uses: Option<i32>,
    usage_count: i32,
    created_at: DateTime<Utc>,
}

impl From<InviteRow> for InviteView {
    fn from(row: InviteRow) -> Self {
        Self {
            id: row.id,
            conversation_id: row.conversation_id,
            created_by: row.created_by,
            expires_at: row.expires_at,
            max_uses: row.max_uses,
            usage_count: row.usage_count,
            created_at: row.created_at,
        }
    }
}

pub async fn create_invite(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Path(conversation_id): Path<Uuid>,
    Json(payload): Json<CreateInviteRequest>,
) -> AppResult<Json<CreatedInvite>> {
    require_permission(&state.db, conversation_id, auth.id, "invite_members").await?;
    if conversation_type(&state.db, conversation_id).await? != "group" {
        return Err(AppError::BadRequest(
            "Only group conversations support invite links".to_string(),
        ));
    }

    let hours = payload.expires_in_hours.unwrap_or(168).clamp(1, 720);
    let expires_at = Some(Utc::now() + Duration::hours(hours));
    let max_uses = payload.max_uses.map(|value| value.clamp(1, 1000) as i32);
    let code = random_token(40);
    let id = Uuid::now_v7();

    sqlx::query(
        r#"
        INSERT INTO group_invites (id, conversation_id, invite_code_hash, created_by, expires_at, max_uses)
        VALUES ($1, $2, $3, $4, $5, $6)
        "#,
    )
    .bind(id)
    .bind(conversation_id)
    .bind(hash_token(&code))
    .bind(auth.id)
    .bind(expires_at)
    .bind(max_uses)
    .execute(&state.db)
    .await?;

    audit(
        &state,
        Some(auth.id),
        "conversation.invite.create",
        "conversation",
        Some(conversation_id),
        json!({ "invite_id": id, "expires_at": expires_at, "max_uses": max_uses }),
    )
    .await;

    Ok(Json(CreatedInvite {
        invite: InviteView {
            id,
            conversation_id,
            created_by: auth.id,
            expires_at,
            max_uses,
            usage_count: 0,
            created_at: Utc::now(),
        },
        code,
    }))
}

pub async fn list_invites(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Path(conversation_id): Path<Uuid>,
) -> AppResult<Json<Vec<InviteView>>> {
    require_permission(&state.db, conversation_id, auth.id, "invite_members").await?;
    let invites = sqlx::query_as::<_, InviteRow>(
        r#"
        SELECT id, conversation_id, created_by, expires_at, max_uses, usage_count, created_at
        FROM group_invites
        WHERE conversation_id = $1
        ORDER BY created_at DESC
        LIMIT 50
        "#,
    )
    .bind(conversation_id)
    .fetch_all(&state.db)
    .await?;

    Ok(Json(invites.into_iter().map(InviteView::from).collect()))
}

pub async fn revoke_invite(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Path((conversation_id, invite_id)): Path<(Uuid, Uuid)>,
) -> AppResult<Json<serde_json::Value>> {
    require_permission(&state.db, conversation_id, auth.id, "invite_members").await?;
    let result = sqlx::query(
        "DELETE FROM group_invites WHERE id = $1 AND conversation_id = $2",
    )
    .bind(invite_id)
    .bind(conversation_id)
    .execute(&state.db)
    .await?;

    if result.rows_affected() == 0 {
        return Err(AppError::NotFound("Invite link not found".to_string()));
    }

    audit(
        &state,
        Some(auth.id),
        "conversation.invite.revoke",
        "conversation",
        Some(conversation_id),
        json!({ "invite_id": invite_id }),
    )
    .await;

    Ok(Json(json!({ "revoked": true })))
}

pub async fn join_invite(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Path(code): Path<String>,
) -> AppResult<Json<serde_json::Value>> {
    let code = code.trim();
    if code.len() < 16 || code.len() > 80 {
        return Err(AppError::NotFound("Invite link is not valid".to_string()));
    }

    let mut transaction = state.db.begin().await?;
    let invite = sqlx::query_as::<_, InviteRow>(
        r#"
        SELECT id, conversation_id, created_by, expires_at, max_uses, usage_count, created_at
        FROM group_invites
        WHERE invite_code_hash = $1
        FOR UPDATE
        "#,
    )
    .bind(hash_token(code))
    .fetch_optional(&mut *transaction)
    .await?
    .ok_or_else(|| AppError::NotFound("Invite link is not valid".to_string()))?;

    if invite.expires_at.map(|value| value < Utc::now()).unwrap_or(false) {
        return Err(AppError::BadRequest(
            "This invite link has expired".to_string(),
        ));
    }
    if invite
        .max_uses
        .map(|value| invite.usage_count >= value)
        .unwrap_or(false)
    {
        return Err(AppError::Forbidden(
            "This invite link has reached its limit".to_string(),
        ));
    }

    let conversation_type: (String,) =
        sqlx::query_as("SELECT type FROM conversations WHERE id = $1")
            .bind(invite.conversation_id)
            .fetch_one(&mut *transaction)
            .await?;
    if conversation_type.0 != "group" {
        return Err(AppError::BadRequest(
            "This invite is not for a group".to_string(),
        ));
    }

    let already_member: Option<(Uuid,)> = sqlx::query_as(
        "SELECT id FROM conversation_members WHERE conversation_id = $1 AND user_id = $2",
    )
    .bind(invite.conversation_id)
    .bind(auth.id)
    .fetch_optional(&mut *transaction)
    .await?;

    let mut notification_events = Vec::new();
    if already_member.is_none() {
        sqlx::query(
            "INSERT INTO conversation_members (id, conversation_id, user_id, role) VALUES ($1, $2, $3, 'member')",
        )
        .bind(Uuid::now_v7())
        .bind(invite.conversation_id)
        .bind(auth.id)
        .execute(&mut *transaction)
        .await?;

        sqlx::query("UPDATE group_invites SET usage_count = usage_count + 1 WHERE id = $1")
            .bind(invite.id)
            .execute(&mut *transaction)
            .await?;

        let rows = sqlx::query_as::<_, (Uuid, Uuid, Uuid)>(
            r#"
            INSERT INTO notifications (id, user_id, type, reference_id, conversation_id, actor_id, payload)
            SELECT gen_random_uuid(), cm.user_id, 'new_member', $1, $1, $2,
                   jsonb_build_object('conversation_name', c.name, 'user_id', $2)
            FROM conversation_members cm
            JOIN conversations c ON c.id = cm.conversation_id
            WHERE cm.conversation_id = $1 AND cm.user_id <> $2
            RETURNING id, user_id, conversation_id
            "#,
        )
        .bind(invite.conversation_id)
        .bind(auth.id)
        .fetch_all(&mut *transaction)
        .await?;
        notification_events.extend(rows);
    }

    transaction.commit().await?;

    if already_member.is_none() {
        for (notification_id, user_id, conversation_id) in notification_events {
            state.publish(notification_event(
                notification_id,
                user_id,
                Some(conversation_id),
            ));
        }
        let display_name: String = sqlx::query_scalar("SELECT display_name FROM users WHERE id = $1")
            .bind(auth.id)
            .fetch_one(&state.db)
            .await?;
        state.publish(EventEnvelope::new(
            "membership.granted",
            json!({ "conversation_id": invite.conversation_id, "user_ids": [auth.id] }),
        ));
        let _ = crate::messages::system_event(
            &state,
            invite.conversation_id,
            auth.id,
            &format!("{display_name} joined the group"),
        )
        .await;

        state.publish(EventEnvelope::new(
            "conversation.updated",
            json!({
                "conversation_id": invite.conversation_id,
                "action": "member_joined",
                "user_id": auth.id,
            }),
        ));

        audit(
            &state,
            Some(auth.id),
            "conversation.invite.join",
            "conversation",
            Some(invite.conversation_id),
            json!({ "invite_id": invite.id }),
        )
        .await;
    }

    Ok(Json(json!({
        "conversation_id": invite.conversation_id,
        "joined": already_member.is_none(),
    })))
}
