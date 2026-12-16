use sqlx::PgPool;
use uuid::Uuid;

use crate::error::{AppError, AppResult};

pub fn is_group_admin(role: &str) -> bool {
    matches!(role, "owner" | "admin")
}

pub async fn require_member(
    pool: &PgPool,
    conversation_id: Uuid,
    user_id: Uuid,
) -> AppResult<String> {
    let role: Option<(String,)> = sqlx::query_as(
        "SELECT role FROM conversation_members WHERE conversation_id = $1 AND user_id = $2",
    )
    .bind(conversation_id)
    .bind(user_id)
    .fetch_optional(pool)
    .await?;

    role.map(|(role,)| role)
        .ok_or_else(|| AppError::Forbidden("You are not a member of this conversation".to_string()))
}

pub async fn require_group_admin(
    pool: &PgPool,
    conversation_id: Uuid,
    user_id: Uuid,
) -> AppResult<String> {
    let role = require_member(pool, conversation_id, user_id).await?;
    if !is_group_admin(&role) {
        return Err(AppError::Forbidden(
            "Only group admins can do that".to_string(),
        ));
    }
    Ok(role)
}

pub async fn conversation_type(pool: &PgPool, conversation_id: Uuid) -> AppResult<String> {
    let conversation_type: Option<(String,)> =
        sqlx::query_as("SELECT type FROM conversations WHERE id = $1")
            .bind(conversation_id)
            .fetch_optional(pool)
            .await?;

    conversation_type
        .map(|(value,)| value)
        .ok_or_else(|| AppError::NotFound("Conversation not found".to_string()))
}

pub async fn ensure_not_blocked(pool: &PgPool, user_id: Uuid, other_id: Uuid) -> AppResult<()> {
    let blocked: Option<(bool,)> = sqlx::query_as(
        "SELECT EXISTS(SELECT 1 FROM user_blocks WHERE (blocker_id = $1 AND blocked_user_id = $2) OR (blocker_id = $2 AND blocked_user_id = $1))",
    )
    .bind(user_id)
    .bind(other_id)
    .fetch_optional(pool)
    .await?;

    if blocked.map(|(value,)| value).unwrap_or(false) {
        return Err(AppError::Forbidden(
            "This conversation is unavailable because of a block".to_string(),
        ));
    }
    Ok(())
}

pub fn direct_key(first: Uuid, second: Uuid) -> String {
    let mut ids = [first.to_string(), second.to_string()];
    ids.sort();
    format!("{}:{}", ids[0], ids[1])
}

pub async fn member_ids(pool: &PgPool, conversation_id: Uuid) -> AppResult<Vec<Uuid>> {
    let rows: Vec<(Uuid,)> =
        sqlx::query_as("SELECT user_id FROM conversation_members WHERE conversation_id = $1")
            .bind(conversation_id)
            .fetch_all(pool)
            .await?;
    Ok(rows.into_iter().map(|(id,)| id).collect())
}

pub const PERMISSION_KEYS: [&str; 6] = [
    "send_messages",
    "invite_members",
    "edit_info",
    "pin_messages",
    "delete_messages",
    "mention_everyone",
];

pub fn default_permission(key: &str) -> &'static str {
    match key {
        "send_messages" => "everyone",
        _ => "admin",
    }
}

pub fn default_permissions() -> serde_json::Value {
    let mut permissions = serde_json::Map::new();
    for key in PERMISSION_KEYS {
        permissions.insert(
            key.to_string(),
            serde_json::json!(default_permission(key)),
        );
    }
    serde_json::Value::Object(permissions)
}

pub fn permission_allowed(role: &str, permissions: &serde_json::Value, key: &str) -> bool {
    if role == "owner" {
        return true;
    }
    let policy = permissions
        .get(key)
        .and_then(serde_json::Value::as_str)
        .unwrap_or_else(|| default_permission(key));
    match policy {
        "everyone" => true,
        "admin" => matches!(role, "owner" | "admin"),
        _ => false,
    }
}

pub async fn load_permissions(
    pool: &PgPool,
    conversation_id: Uuid,
) -> AppResult<serde_json::Value> {
    let row: Option<(serde_json::Value,)> =
        sqlx::query_as("SELECT permissions FROM conversations WHERE id = $1")
            .bind(conversation_id)
            .fetch_optional(pool)
            .await?;
    row.map(|(value,)| value)
        .ok_or_else(|| AppError::NotFound("Conversation not found".to_string()))
}

pub async fn require_permission(
    pool: &PgPool,
    conversation_id: Uuid,
    user_id: Uuid,
    key: &str,
) -> AppResult<String> {
    let role = require_member(pool, conversation_id, user_id).await?;
    let permissions = load_permissions(pool, conversation_id).await?;
    if !permission_allowed(&role, &permissions, key) {
        return Err(AppError::Forbidden(
            "Your group role does not allow this action".to_string(),
        ));
    }
    Ok(role)
}

pub fn normalize_permissions(
    input: &serde_json::Value,
) -> AppResult<serde_json::Value> {
    let Some(object) = input.as_object() else {
        return Err(AppError::Validation(
            "Group permissions must be an object".to_string(),
        ));
    };
    let mut normalized = serde_json::Map::new();
    for key in PERMISSION_KEYS {
        if let Some(value) = object.get(key) {
            let Some(value) = value.as_str() else {
                return Err(AppError::Validation(
                    "Group permission values must be strings".to_string(),
                ));
            };
            if !matches!(value, "everyone" | "admin") {
                return Err(AppError::Validation(
                    "Group permissions must be everyone or admin".to_string(),
                ));
            }
            normalized.insert(key.to_string(), serde_json::json!(value));
        } else {
            normalized.insert(
                key.to_string(),
                serde_json::json!(default_permission(key)),
            );
        }
    }
    Ok(serde_json::Value::Object(normalized))
}

pub async fn shares_conversation(
    pool: &PgPool,
    first: Uuid,
    second: Uuid,
) -> AppResult<bool> {
    let row: (bool,) = sqlx::query_as(
        r#"
        SELECT EXISTS(
            SELECT 1
            FROM conversation_members a
            JOIN conversation_members b ON b.conversation_id = a.conversation_id
            WHERE a.user_id = $1 AND b.user_id = $2
        )
        "#,
    )
    .bind(first)
    .bind(second)
    .fetch_one(pool)
    .await?;
    Ok(row.0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn group_admin_roles_are_recognized() {
        assert!(is_group_admin("owner"));
        assert!(is_group_admin("admin"));
        assert!(!is_group_admin("member"));
        assert!(!is_group_admin("Owner"));
    }

    #[test]
    fn direct_keys_are_stable_and_order_independent() {
        let first = Uuid::parse_str("00000000-0000-0000-0000-000000000001").unwrap();
        let second = Uuid::parse_str("00000000-0000-0000-0000-000000000002").unwrap();
        assert_eq!(direct_key(first, second), direct_key(second, first));
        assert!(direct_key(first, second).starts_with("00000000"));
    }

    #[test]
    fn default_permissions_match_product_rules() {
        assert_eq!(default_permission("send_messages"), "everyone");
        for key in PERMISSION_KEYS {
            if key != "send_messages" {
                assert_eq!(default_permission(key), "admin");
            }
        }
    }

    #[test]
    fn owner_bypasses_permission_policy() {
        let permissions = json!({ "pin_messages": "admin" });
        assert!(permission_allowed("owner", &permissions, "pin_messages"));
        assert!(permission_allowed("admin", &permissions, "pin_messages"));
        assert!(!permission_allowed("member", &permissions, "pin_messages"));
    }

    #[test]
    fn everyone_policy_allows_members() {
        let permissions = json!({ "send_messages": "everyone" });
        assert!(permission_allowed("member", &permissions, "send_messages"));
    }

    #[test]
    fn permissions_are_normalized_and_validated() {
        let normalized = normalize_permissions(&json!({
            "send_messages": "admin",
            "pin_messages": "everyone"
        }))
        .unwrap();
        assert_eq!(normalized["send_messages"], "admin");
        assert_eq!(normalized["pin_messages"], "everyone");
        assert_eq!(normalized["edit_info"], "admin");
        assert!(normalize_permissions(&json!({ "send_messages": "nobody" })).is_err());
        assert!(normalize_permissions(&json!({ "send_messages": 1 })).is_err());
        assert!(normalize_permissions(&json!([])).is_err());
    }
}
