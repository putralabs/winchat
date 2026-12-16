use axum::{
    extract::{Path, State},
    Extension, Json,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Deserializer};
use serde_json::{json, Value};
use sqlx::FromRow;
use uuid::Uuid;

use crate::{
    auth::{audit, AuthUser},
    common::clean_text,
    error::{AppError, AppResult},
    models::{
        ConversationCapabilities, ConversationDetail, ConversationListRow, ConversationMember,
        ConversationMemberRow, ConversationSummary, LastMessagePreview, PublicUser, UserRow,
    },
    notifications::notification_event,
    permissions::{
        conversation_type, default_permissions, direct_key, ensure_not_blocked, member_ids,
        normalize_permissions, permission_allowed, require_group_admin, require_member,
        require_permission, shares_conversation,
    },
    privacy,
    state::AppState,
};

#[derive(Debug, Deserialize)]
pub struct CreateConversationRequest {
    #[serde(rename = "type")]
    pub conversation_type: String,
    pub name: Option<String>,
    pub description: Option<String>,
    pub member_ids: Option<Vec<Uuid>>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateConversationRequest {
    pub name: Option<String>,
    pub description: Option<String>,
    pub avatar_url: Option<String>,
    pub permissions: Option<Value>,
}

#[derive(Debug, Deserialize)]
pub struct AddMembersRequest {
    pub user_ids: Vec<Uuid>,
}

fn deserialize_nullable_field<'de, T, D>(deserializer: D) -> Result<Option<T>, D::Error>
where
    T: Deserialize<'de>,
    D: Deserializer<'de>,
{
    T::deserialize(deserializer).map(Some)
}

#[derive(Debug, Deserialize)]
pub struct PreferencesRequest {
    #[serde(default, deserialize_with = "deserialize_nullable_field")]
    pub muted_until: Option<Option<DateTime<Utc>>>,
    pub archived: Option<bool>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateMemberRoleRequest {
    pub role: String,
}

#[derive(Debug, FromRow)]
pub struct ConversationBase {
    pub conversation_type: String,
    pub name: Option<String>,
}

pub async fn list_conversations(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
) -> AppResult<Json<Vec<ConversationSummary>>> {
    let rows = sqlx::query_as::<_, ConversationListRow>(
        r#"
        SELECT
            c.id,
            c.type AS conversation_type,
            c.name,
            c.description,
            c.avatar_url,
            c.created_by,
            c.last_message_at,
            c.permissions,
            cm.role,
            cm.last_read_sequence,
            cm.muted_until,
            cm.archived_at,
            (SELECT count(*)::bigint FROM conversation_members m2 WHERE m2.conversation_id = c.id) AS member_count,
            (SELECT count(*)::bigint FROM messages msg
                WHERE msg.conversation_id = c.id
                  AND msg.sequence_number > cm.last_read_sequence
                  AND msg.sender_id <> $1
                  AND msg.deleted_at IS NULL) AS unread_count,
            lm.content AS last_message_content,
            lm.message_type AS last_message_type,
            lu.display_name AS last_message_sender,
            lm.deleted_at AS last_message_deleted
        FROM conversations c
        JOIN conversation_members cm ON cm.conversation_id = c.id AND cm.user_id = $1
        LEFT JOIN LATERAL (
            SELECT content, message_type, deleted_at, sender_id
            FROM messages
            WHERE conversation_id = c.id
            ORDER BY sequence_number DESC
            LIMIT 1
        ) lm ON TRUE
        LEFT JOIN users lu ON lu.id = lm.sender_id
        WHERE c.type <> 'direct' OR cm.hidden_at IS NULL
        ORDER BY COALESCE(c.last_message_at, c.created_at) DESC
        LIMIT 200
        "#,
    )
    .bind(auth.id)
    .fetch_all(&state.db)
    .await?;

    let mut summaries = Vec::with_capacity(rows.len());
    for row in rows {
        summaries.push(summary_from_row(&state, auth.id, row).await?);
    }

    Ok(Json(summaries))
}

pub async fn create_conversation(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Json(payload): Json<CreateConversationRequest>,
) -> AppResult<Json<ConversationDetail>> {
    let member_ids = payload.member_ids.unwrap_or_default();
    let conversation_type = payload.conversation_type.as_str();

    match conversation_type {
        "direct" => {
            let other_id = *member_ids
                .first()
                .ok_or_else(|| AppError::Validation("Choose a person to message".to_string()))?;
            if other_id == auth.id {
                return Err(AppError::Validation(
                    "You cannot start a direct conversation with yourself".to_string(),
                ));
            }

            let other_exists: Option<(serde_json::Value, serde_json::Value)> = sqlx::query_as(
                "SELECT settings, privacy FROM users WHERE id = $1 AND is_active = TRUE AND deleted_at IS NULL",
            )
            .bind(other_id)
            .fetch_optional(&state.db)
            .await?;
            let Some((other_settings, other_privacy)) = other_exists else {
                return Err(AppError::NotFound("User not found".to_string()));
            };
            if privacy::message_permission(&other_settings, &other_privacy) == "contacts"
                && !shares_conversation(&state.db, auth.id, other_id).await?
            {
                return Err(AppError::Forbidden(
                    "This person only accepts messages from contacts".to_string(),
                ));
            }
            ensure_not_blocked(&state.db, auth.id, other_id).await?;

            let key = direct_key(auth.id, other_id);
            let existing: Option<(Uuid,)> =
                sqlx::query_as("SELECT id FROM conversations WHERE direct_key = $1")
                    .bind(&key)
                    .fetch_optional(&state.db)
                    .await?;

            let conversation_id = if let Some((id,)) = existing {
                for user_id in [auth.id, other_id] {
                    sqlx::query(
                        "INSERT INTO conversation_members (id, conversation_id, user_id, role) VALUES ($1, $2, $3, 'member') ON CONFLICT (conversation_id, user_id) DO UPDATE SET hidden_at = NULL",
                    )
                    .bind(Uuid::now_v7())
                    .bind(id)
                    .bind(user_id)
                    .execute(&state.db)
                    .await?;
                }
                id
            } else {
                let mut transaction = state.db.begin().await?;
                let conversation_id = Uuid::now_v7();
                sqlx::query(
                    "INSERT INTO conversations (id, type, direct_key, created_by) VALUES ($1, 'direct', $2, $3)",
                )
                .bind(conversation_id)
                .bind(&key)
                .bind(auth.id)
                .execute(&mut *transaction)
                .await?;

                for user_id in [auth.id, other_id] {
                    sqlx::query(
                        "INSERT INTO conversation_members (id, conversation_id, user_id, role) VALUES ($1, $2, $3, 'member')",
                    )
                    .bind(Uuid::now_v7())
                    .bind(conversation_id)
                    .bind(user_id)
                    .execute(&mut *transaction)
                    .await?;
                }
                transaction.commit().await?;

                audit(
                    &state,
                    Some(auth.id),
                    "conversation.create_direct",
                    "conversation",
                    Some(conversation_id),
                    json!({ "other_user_id": other_id }),
                )
                .await;

                conversation_id
            };

            state.publish(crate::state::EventEnvelope::new(
                "membership.granted",
                json!({ "conversation_id": conversation_id, "user_ids": [other_id] }),
            ));
            state.publish(crate::state::EventEnvelope::new(
                "conversation.updated",
                json!({ "conversation_id": conversation_id, "action": "created", "user_id": other_id }),
            ));

            let detail = load_detail(&state, auth.id, conversation_id).await?;
            Ok(Json(detail))
        }
        "group" => {
            let name = payload
                .name
                .as_deref()
                .map(|value| clean_text(value, 80))
                .filter(|value| !value.is_empty())
                .ok_or_else(|| AppError::Validation("Group name is required".to_string()))?;

            let mut unique_members = Vec::new();
            for id in member_ids {
                if id != auth.id && !unique_members.contains(&id) {
                    unique_members.push(id);
                }
            }

            let conversation_id = Uuid::now_v7();
            let owner_display_name: String = sqlx::query_scalar(
                "SELECT display_name FROM users WHERE id = $1",
            )
            .bind(auth.id)
            .fetch_one(&state.db)
            .await?;
            let mut transaction = state.db.begin().await?;

            sqlx::query(
                "INSERT INTO conversations (id, type, name, description, created_by, permissions) VALUES ($1, 'group', $2, $3, $4, $5)",
            )
            .bind(conversation_id)
            .bind(&name)
            .bind(
                payload
                    .description
                    .as_deref()
                    .map(|value| clean_text(value, 500))
                    .unwrap_or_default(),
            )
            .bind(auth.id)
            .bind(default_permissions())
            .execute(&mut *transaction)
            .await?;

            sqlx::query(
                "INSERT INTO conversation_members (id, conversation_id, user_id, role) VALUES ($1, $2, $3, 'owner')",
            )
            .bind(Uuid::now_v7())
            .bind(conversation_id)
            .bind(auth.id)
            .execute(&mut *transaction)
            .await?;

            for user_id in &unique_members {
                let exists: Option<(Uuid,)> =
                    sqlx::query_as("SELECT id FROM users WHERE id = $1 AND is_active = TRUE AND deleted_at IS NULL")
                        .bind(user_id)
                        .fetch_optional(&mut *transaction)
                        .await?;
                if exists.is_none() {
                    continue;
                }

                sqlx::query(
                    "INSERT INTO conversation_members (id, conversation_id, user_id, role) VALUES ($1, $2, $3, 'member') ON CONFLICT DO NOTHING",
                )
                .bind(Uuid::now_v7())
                .bind(conversation_id)
                .bind(user_id)
                .execute(&mut *transaction)
                .await?;

                sqlx::query(
                    "INSERT INTO notifications (id, user_id, type, reference_id, conversation_id, actor_id, payload) VALUES ($1, $2, 'group_invite', $3, $3, $4, $5)",
                )
                .bind(Uuid::now_v7())
                .bind(user_id)
                .bind(conversation_id)
                .bind(auth.id)
                .bind(json!({ "conversation_name": name }))
                .execute(&mut *transaction)
                .await?;
            }

            transaction.commit().await?;

            audit(
                &state,
                Some(auth.id),
                "conversation.create_group",
                "conversation",
                Some(conversation_id),
                json!({ "name": name, "members": unique_members }),
            )
            .await;

            let granted_members = crate::permissions::member_ids(&state.db, conversation_id).await?;
            state.publish(crate::state::EventEnvelope::new(
                "membership.granted",
                json!({ "conversation_id": conversation_id, "user_ids": granted_members }),
            ));
            state.publish(crate::state::EventEnvelope::new(
                "conversation.updated",
                json!({ "conversation_id": conversation_id, "action": "created" }),
            ));

            let _ = crate::messages::system_event(
                &state,
                conversation_id,
                auth.id,
                &format!("{} created the group", owner_display_name),
            )
            .await;

            let detail = load_detail(&state, auth.id, conversation_id).await?;
            Ok(Json(detail))
        }
        _ => Err(AppError::Validation(
            "Conversation type must be direct or group".to_string(),
        )),
    }
}

pub async fn get_conversation(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Path(conversation_id): Path<Uuid>,
) -> AppResult<Json<ConversationDetail>> {
    require_member(&state.db, conversation_id, auth.id).await?;
    Ok(Json(load_detail(&state, auth.id, conversation_id).await?))
}

pub async fn update_conversation(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Path(conversation_id): Path<Uuid>,
    Json(payload): Json<UpdateConversationRequest>,
) -> AppResult<Json<ConversationDetail>> {
    let role = require_member(&state.db, conversation_id, auth.id).await?;

    let base = load_base(&state, conversation_id).await?;
    if base.conversation_type != "group" {
        return Err(AppError::BadRequest(
            "Direct conversations do not have group settings".to_string(),
        ));
    }

    let permissions = match payload.permissions {
        Some(ref permissions) => {
            if role != "owner" {
                return Err(AppError::Forbidden(
                    "Only the group owner can change permissions".to_string(),
                ));
            }
            Some(normalize_permissions(permissions)?)
        }
        None => None,
    };

    let changes_details = payload.name.is_some()
        || payload.description.is_some()
        || payload.avatar_url.is_some();
    if changes_details {
        require_permission(&state.db, conversation_id, auth.id, "edit_info").await?;
    }

    sqlx::query(
        "UPDATE conversations SET name = COALESCE($1, name), description = COALESCE($2, description), avatar_url = COALESCE($3, avatar_url), permissions = COALESCE($4, permissions), updated_at = now() WHERE id = $5",
    )
    .bind(payload.name.as_deref().map(|value| clean_text(value, 80)).filter(|value| !value.is_empty()))
    .bind(payload.description.as_deref().map(|value| clean_text(value, 500)))
    .bind(payload.avatar_url.as_deref().map(|value| clean_text(value, 500)))
    .bind(permissions)
    .bind(conversation_id)
    .execute(&state.db)
    .await?;

    audit(
        &state,
        Some(auth.id),
        "conversation.update",
        "conversation",
        Some(conversation_id),
        json!({}),
    )
    .await;

    let actor_name: String = sqlx::query_scalar("SELECT display_name FROM users WHERE id = $1")
        .bind(auth.id)
        .fetch_one(&state.db)
        .await?;
    let _ = crate::messages::system_event(
        &state,
        conversation_id,
        auth.id,
        &format!("{actor_name} updated the group settings"),
    )
    .await;

    state.publish(crate::state::EventEnvelope::new(
        "conversation.updated",
        json!({ "conversation_id": conversation_id, "action": "updated" }),
    ));

    Ok(Json(load_detail(&state, auth.id, conversation_id).await?))
}

pub async fn delete_conversation(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Path(conversation_id): Path<Uuid>,
) -> AppResult<Json<Value>> {
    let role = require_member(&state.db, conversation_id, auth.id).await?;
    let base = load_base(&state, conversation_id).await?;

    if base.conversation_type == "direct" {
        sqlx::query(
            "UPDATE conversation_members SET hidden_at = now() WHERE conversation_id = $1 AND user_id = $2",
        )
        .bind(conversation_id)
        .bind(auth.id)
        .execute(&state.db)
        .await?;

        state.publish(crate::state::EventEnvelope::new(
            "conversation.updated",
            json!({ "conversation_id": conversation_id, "action": "hidden", "user_id": auth.id }),
        ));

        return Ok(Json(json!({ "hidden": true })));
    }

    if role == "owner" {
        let successor: Option<(Uuid,)> = sqlx::query_as(
            "SELECT user_id FROM conversation_members WHERE conversation_id = $1 AND user_id <> $2 ORDER BY CASE role WHEN 'admin' THEN 0 ELSE 1 END, joined_at ASC LIMIT 1",
        )
        .bind(conversation_id)
        .bind(auth.id)
        .fetch_optional(&state.db)
        .await?;

        if let Some((next_owner,)) = successor {
            sqlx::query("UPDATE conversation_members SET role = 'owner' WHERE conversation_id = $1 AND user_id = $2")
                .bind(conversation_id)
                .bind(next_owner)
                .execute(&state.db)
                .await?;
        }
    }

    sqlx::query("DELETE FROM conversation_members WHERE conversation_id = $1 AND user_id = $2")
        .bind(conversation_id)
        .bind(auth.id)
        .execute(&state.db)
        .await?;

    let remaining = member_ids(&state.db, conversation_id).await?;
    if remaining.is_empty() {
        sqlx::query("DELETE FROM conversations WHERE id = $1")
            .bind(conversation_id)
            .execute(&state.db)
            .await?;
    }

    state.publish(crate::state::EventEnvelope::new(
        "conversation.updated",
        json!({ "conversation_id": conversation_id, "action": "member_left", "user_id": auth.id }),
    ));
    state.publish(crate::state::EventEnvelope::new(
        "membership.revoked",
        json!({ "conversation_id": conversation_id, "user_id": auth.id }),
    ));

    Ok(Json(json!({ "left": true })))
}

pub async fn list_members(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Path(conversation_id): Path<Uuid>,
) -> AppResult<Json<Vec<ConversationMember>>> {
    require_member(&state.db, conversation_id, auth.id).await?;
    Ok(Json(load_members(&state, conversation_id, auth.id).await?))
}

pub async fn add_members(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Path(conversation_id): Path<Uuid>,
    Json(payload): Json<AddMembersRequest>,
) -> AppResult<Json<Vec<ConversationMember>>> {
    require_permission(&state.db, conversation_id, auth.id, "invite_members").await?;
    if conversation_type(&state.db, conversation_id).await? != "group" {
        return Err(AppError::BadRequest(
            "Only group conversations accept new members".to_string(),
        ));
    }
    let base = load_base(&state, conversation_id).await?;
    let conversation_name = base.name.unwrap_or_else(|| "Group".to_string());
    let current = member_ids(&state.db, conversation_id).await?;

    let mut added = Vec::new();
    let mut notification_events = Vec::new();
    for user_id in payload.user_ids {
        if current.contains(&user_id) {
            continue;
        }
        let exists: Option<(Uuid,)> = sqlx::query_as(
            "SELECT id FROM users WHERE id = $1 AND is_active = TRUE AND deleted_at IS NULL",
        )
        .bind(user_id)
        .fetch_optional(&state.db)
        .await?;
        if exists.is_none() {
            continue;
        }

        sqlx::query(
            "INSERT INTO conversation_members (id, conversation_id, user_id, role) VALUES ($1, $2, $3, 'member') ON CONFLICT DO NOTHING",
        )
        .bind(Uuid::now_v7())
        .bind(conversation_id)
        .bind(user_id)
        .execute(&state.db)
        .await?;

        let notification_id = Uuid::now_v7();
        sqlx::query(
            "INSERT INTO notifications (id, user_id, type, reference_id, conversation_id, actor_id, payload) VALUES ($1, $2, 'group_invite', $3, $3, $4, $5)",
        )
        .bind(notification_id)
        .bind(user_id)
        .bind(conversation_id)
        .bind(auth.id)
        .bind(json!({ "conversation_name": conversation_name }))
        .execute(&state.db)
        .await?;
        notification_events.push((notification_id, user_id));

        added.push(user_id);
    }

    for (notification_id, user_id) in notification_events {
        state.publish(notification_event(
            notification_id,
            user_id,
            Some(conversation_id),
        ));
    }

    if !added.is_empty() {
        let actor_name: String = sqlx::query_scalar("SELECT display_name FROM users WHERE id = $1")
            .bind(auth.id)
            .fetch_one(&state.db)
            .await?;
        let added_names: Vec<String> = sqlx::query_scalar(
            "SELECT display_name FROM users WHERE id = ANY($1)",
        )
        .bind(&added)
        .fetch_all(&state.db)
        .await?;
        state.publish(crate::state::EventEnvelope::new(
            "membership.granted",
            json!({ "conversation_id": conversation_id, "user_ids": added }),
        ));

        let member_notifications = sqlx::query_as::<_, (Uuid, Uuid, Uuid)>(
            r#"
            INSERT INTO notifications (id, user_id, type, reference_id, conversation_id, actor_id, payload)
            SELECT gen_random_uuid(), cm.user_id, 'new_member', $1, $1, added.user_id,
                   jsonb_build_object('conversation_name', $2, 'user_id', added.user_id)
            FROM conversation_members cm
            CROSS JOIN unnest($3::uuid[]) AS added(user_id)
            WHERE cm.conversation_id = $1
              AND cm.user_id <> ALL($3)
              AND cm.user_id <> $4
            RETURNING id, user_id, conversation_id
            "#,
        )
        .bind(conversation_id)
        .bind(&conversation_name)
        .bind(&added)
        .bind(auth.id)
        .fetch_all(&state.db)
        .await?;
        for (notification_id, user_id, conversation_id) in member_notifications {
            state.publish(notification_event(
                notification_id,
                user_id,
                Some(conversation_id),
            ));
        }

        let _ = crate::messages::system_event(
            &state,
            conversation_id,
            auth.id,
            &format!("{actor_name} added {}", added_names.join(", ")),
        )
        .await;

        state.publish(crate::state::EventEnvelope::new(
            "conversation.updated",
            json!({ "conversation_id": conversation_id, "action": "members_added", "user_ids": added }),
        ));
    }

    Ok(Json(load_members(&state, conversation_id, auth.id).await?))
}

pub async fn remove_member(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Path((conversation_id, user_id)): Path<(Uuid, Uuid)>,
) -> AppResult<Json<Value>> {
    let role = require_group_admin(&state.db, conversation_id, auth.id).await?;
    if role == "admin" {
        let target_role: Option<(String,)> = sqlx::query_as(
            "SELECT role FROM conversation_members WHERE conversation_id = $1 AND user_id = $2",
        )
        .bind(conversation_id)
        .bind(user_id)
        .fetch_optional(&state.db)
        .await?;

        if target_role.map(|(role,)| role).as_deref() == Some("owner") {
            return Err(AppError::Forbidden(
                "Only the group owner can remove the owner".to_string(),
            ));
        }
    }

    let target_name: String = sqlx::query_scalar("SELECT display_name FROM users WHERE id = $1")
        .bind(user_id)
        .fetch_one(&state.db)
        .await?;
    let actor_name: String = sqlx::query_scalar("SELECT display_name FROM users WHERE id = $1")
        .bind(auth.id)
        .fetch_one(&state.db)
        .await?;

    sqlx::query("DELETE FROM conversation_members WHERE conversation_id = $1 AND user_id = $2")
        .bind(conversation_id)
        .bind(user_id)
        .execute(&state.db)
        .await?;

    let _ = crate::messages::system_event(
        &state,
        conversation_id,
        auth.id,
        &format!("{actor_name} removed {target_name}"),
    )
    .await;

    state.publish(crate::state::EventEnvelope::new(
        "conversation.updated",
        json!({ "conversation_id": conversation_id, "action": "member_removed", "user_id": user_id }),
    ));
    state.publish(crate::state::EventEnvelope::new(
        "membership.revoked",
        json!({ "conversation_id": conversation_id, "user_id": user_id }),
    ));

    Ok(Json(json!({ "removed": true })))
}

pub async fn update_member_role(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Path((conversation_id, user_id)): Path<(Uuid, Uuid)>,
    Json(payload): Json<UpdateMemberRoleRequest>,
) -> AppResult<Json<Value>> {
    let actor_role = require_group_admin(&state.db, conversation_id, auth.id).await?;
    if conversation_type(&state.db, conversation_id).await? != "group" {
        return Err(AppError::BadRequest(
            "Direct conversations do not have member roles".to_string(),
        ));
    }

    let role = payload.role.trim().to_lowercase();
    if !matches!(role.as_str(), "owner" | "admin" | "member") {
        return Err(AppError::Validation(
            "Role must be owner, admin, or member".to_string(),
        ));
    }

    let target_role: Option<(String,)> = sqlx::query_as(
        "SELECT role FROM conversation_members WHERE conversation_id = $1 AND user_id = $2",
    )
    .bind(conversation_id)
    .bind(user_id)
    .fetch_optional(&state.db)
    .await?;
    let target_role = target_role
        .map(|(role,)| role)
        .ok_or_else(|| AppError::NotFound("Member not found".to_string()))?;

    if actor_role != "owner" && (target_role == "owner" || role == "owner") {
        return Err(AppError::Forbidden(
            "Only the group owner can change ownership".to_string(),
        ));
    }

    if target_role == "owner" && role != "owner" {
        let owners: (i64,) = sqlx::query_as(
            "SELECT count(*)::bigint FROM conversation_members WHERE conversation_id = $1 AND role = 'owner'",
        )
        .bind(conversation_id)
        .fetch_one(&state.db)
        .await?;
        if owners.0 <= 1 {
            return Err(AppError::BadRequest(
                "Promote another owner before changing this role".to_string(),
            ));
        }
    }

    sqlx::query(
        "UPDATE conversation_members SET role = $1 WHERE conversation_id = $2 AND user_id = $3",
    )
    .bind(&role)
    .bind(conversation_id)
    .bind(user_id)
    .execute(&state.db)
    .await?;

    let target_name: String = sqlx::query_scalar("SELECT display_name FROM users WHERE id = $1")
        .bind(user_id)
        .fetch_one(&state.db)
        .await?;
    let actor_name: String = sqlx::query_scalar("SELECT display_name FROM users WHERE id = $1")
        .bind(auth.id)
        .fetch_one(&state.db)
        .await?;
    let _ = crate::messages::system_event(
        &state,
        conversation_id,
        auth.id,
        &format!("{actor_name} made {target_name} {role}"),
    )
    .await;

    audit(
        &state,
        Some(auth.id),
        "conversation.member.role",
        "conversation",
        Some(conversation_id),
        json!({ "user_id": user_id, "role": role }),
    )
    .await;

    state.publish(crate::state::EventEnvelope::new(
        "conversation.updated",
        json!({ "conversation_id": conversation_id, "action": "member_role", "user_id": user_id, "role": role }),
    ));

    Ok(Json(json!({ "user_id": user_id, "role": role })))
}

pub async fn update_preferences(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Path(conversation_id): Path<Uuid>,
    Json(payload): Json<PreferencesRequest>,
) -> AppResult<Json<Value>> {
    require_member(&state.db, conversation_id, auth.id).await?;

    sqlx::query(
        r#"
        UPDATE conversation_members
        SET muted_until = CASE WHEN $1 = TRUE THEN $2 ELSE muted_until END,
            archived_at = CASE WHEN $3 = TRUE THEN now() WHEN $3 = FALSE THEN NULL ELSE archived_at END
        WHERE conversation_id = $4 AND user_id = $5
        "#,
    )
    .bind(payload.muted_until.is_some())
    .bind(payload.muted_until.flatten())
    .bind(payload.archived)
    .bind(conversation_id)
    .bind(auth.id)
    .execute(&state.db)
    .await?;

    Ok(Json(json!({ "updated": true })))
}

async fn summary_from_row(
    state: &AppState,
    viewer_id: Uuid,
    row: ConversationListRow,
) -> AppResult<ConversationSummary> {
    let last_message = row.last_message_content.as_ref().map(|content| {
        let deleted = row.last_message_deleted.is_some();
        LastMessagePreview {
            content: if deleted {
                "This message was deleted".to_string()
            } else {
                content.clone()
            },
            message_type: row
                .last_message_type
                .clone()
                .unwrap_or_else(|| "text".to_string()),
            sender_name: row
                .last_message_sender
                .clone()
                .unwrap_or_else(|| "Unknown".to_string()),
            deleted,
        }
    });

    let other_user = if row.conversation_type == "direct" {
        let peer = sqlx::query_as::<_, UserRow>(
            r#"
            SELECT u.* FROM conversation_members cm
            JOIN users u ON u.id = cm.user_id
            WHERE cm.conversation_id = $1 AND cm.user_id <> $2
            LIMIT 1
            "#,
        )
        .bind(row.id)
        .bind(viewer_id)
        .fetch_optional(&state.db)
        .await?;
        peer.as_ref().map(PublicUser::from)
    } else {
        None
    };

    let capabilities = ConversationCapabilities {
        send_messages: permission_allowed(&row.role, &row.permissions, "send_messages"),
        invite_members: permission_allowed(&row.role, &row.permissions, "invite_members"),
        edit_info: permission_allowed(&row.role, &row.permissions, "edit_info"),
        pin_messages: permission_allowed(&row.role, &row.permissions, "pin_messages"),
        delete_messages: permission_allowed(&row.role, &row.permissions, "delete_messages"),
        mention_everyone: permission_allowed(&row.role, &row.permissions, "mention_everyone"),
    };

    Ok(ConversationSummary {
        id: row.id,
        conversation_type: row.conversation_type,
        name: row.name,
        description: row.description,
        avatar_url: row.avatar_url,
        created_by: row.created_by,
        last_message_at: row.last_message_at,
        role: row.role,
        last_read_sequence: row.last_read_sequence,
        muted_until: row.muted_until,
        archived_at: row.archived_at,
        member_count: row.member_count,
        unread_count: row.unread_count,
        last_message,
        other_user,
        permissions: normalize_permissions(&row.permissions)
            .unwrap_or_else(|_| default_permissions()),
        capabilities,
    })
}

pub async fn load_detail(
    state: &AppState,
    viewer_id: Uuid,
    conversation_id: Uuid,
) -> AppResult<ConversationDetail> {
    let row = sqlx::query_as::<_, ConversationListRow>(
        r#"
        SELECT
            c.id,
            c.type AS conversation_type,
            c.name,
            c.description,
            c.avatar_url,
            c.created_by,
            c.last_message_at,
            c.permissions,
            cm.role,
            cm.last_read_sequence,
            cm.muted_until,
            cm.archived_at,
            (SELECT count(*)::bigint FROM conversation_members m2 WHERE m2.conversation_id = c.id) AS member_count,
            (SELECT count(*)::bigint FROM messages msg
                WHERE msg.conversation_id = c.id
                  AND msg.sequence_number > cm.last_read_sequence
                  AND msg.sender_id <> $1
                  AND msg.deleted_at IS NULL) AS unread_count,
            lm.content AS last_message_content,
            lm.message_type AS last_message_type,
            lu.display_name AS last_message_sender,
            lm.deleted_at AS last_message_deleted
        FROM conversations c
        JOIN conversation_members cm ON cm.conversation_id = c.id AND cm.user_id = $1
        LEFT JOIN LATERAL (
            SELECT content, message_type, deleted_at, sender_id
            FROM messages
            WHERE conversation_id = c.id
            ORDER BY sequence_number DESC
            LIMIT 1
        ) lm ON TRUE
        LEFT JOIN users lu ON lu.id = lm.sender_id
        WHERE c.id = $2
        "#,
    )
    .bind(viewer_id)
    .bind(conversation_id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("Conversation not found".to_string()))?;

    let summary = summary_from_row(state, viewer_id, row).await?;
    let members = load_members(state, conversation_id, viewer_id).await?;

    Ok(ConversationDetail { summary, members })
}

pub async fn load_members(
    state: &AppState,
    conversation_id: Uuid,
    viewer_id: Uuid,
) -> AppResult<Vec<ConversationMember>> {
    let rows = sqlx::query_as::<_, ConversationMemberRow>(
        r#"
        SELECT
            cm.id,
            cm.user_id,
            cm.role,
            cm.joined_at,
            cm.last_read_sequence,
            cm.muted_until,
            u.username,
            u.display_name,
            u.avatar_url,
            u.bio,
            u.custom_status,
            u.presence_state,
            u.last_seen_at,
            u.created_at AS user_created_at,
            u.settings,
            u.privacy
        FROM conversation_members cm
        JOIN users u ON u.id = cm.user_id
        WHERE cm.conversation_id = $1
        ORDER BY CASE cm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, u.display_name ASC
        "#,
    )
    .bind(conversation_id)
    .fetch_all(&state.db)
    .await?;

    Ok(rows
        .iter()
        .map(|row| ConversationMember::from_row(row, viewer_id))
        .collect())
}

async fn load_base(state: &AppState, conversation_id: Uuid) -> AppResult<ConversationBase> {
    sqlx::query_as::<_, ConversationBase>(
        "SELECT type AS conversation_type, name FROM conversations WHERE id = $1",
    )
    .bind(conversation_id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("Conversation not found".to_string()))
}

#[cfg(test)]
mod tests {
    use super::PreferencesRequest;

    #[test]
    fn preferences_distinguish_missing_and_null_mute() {
        let missing: PreferencesRequest =
            serde_json::from_value(serde_json::json!({ "archived": true })).unwrap();
        assert!(missing.muted_until.is_none());

        let cleared: PreferencesRequest =
            serde_json::from_value(serde_json::json!({ "muted_until": null })).unwrap();
        assert_eq!(cleared.muted_until, Some(None));

        let muted: PreferencesRequest = serde_json::from_value(serde_json::json!({
            "muted_until": "2026-12-12T12:00:00Z"
        }))
        .unwrap();
        assert!(matches!(muted.muted_until, Some(Some(_))));
    }
}
