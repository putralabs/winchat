use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use uuid::Uuid;

#[derive(Debug, Clone, sqlx::FromRow)]
pub struct UserRow {
    pub id: Uuid,
    pub username: String,
    pub email: String,
    pub password_hash: String,
    pub display_name: String,
    pub avatar_url: Option<String>,
    pub bio: String,
    pub custom_status: String,
    pub presence_state: String,
    pub role: String,
    pub is_active: bool,
    pub email_verified_at: Option<DateTime<Utc>>,
    pub last_seen_at: DateTime<Utc>,
    pub privacy: Value,
    pub settings: Value,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PublicUser {
    pub id: Uuid,
    pub username: String,
    pub display_name: String,
    pub avatar_url: Option<String>,
    pub bio: String,
    pub custom_status: String,
    pub presence_state: String,
    pub last_seen_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

impl From<&UserRow> for PublicUser {
    fn from(user: &UserRow) -> Self {
        Self {
            id: user.id,
            username: user.username.clone(),
            display_name: user.display_name.clone(),
            avatar_url: user.avatar_url.clone(),
            bio: user.bio.clone(),
            custom_status: user.custom_status.clone(),
            presence_state: user.presence_state.clone(),
            last_seen_at: crate::privacy::last_seen_visible(&user.settings, &user.privacy)
                .then_some(user.last_seen_at),
            created_at: user.created_at,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct MeUser {
    #[serde(flatten)]
    pub user: PublicUser,
    pub email: String,
    pub role: String,
    pub is_active: bool,
    pub email_verified: bool,
    pub privacy: Value,
    pub settings: Value,
}

impl From<&UserRow> for MeUser {
    fn from(user: &UserRow) -> Self {
        Self {
            user: PublicUser::from(user),
            email: user.email.clone(),
            role: user.role.clone(),
            is_active: user.is_active,
            email_verified: user.email_verified_at.is_some(),
            privacy: user.privacy.clone(),
            settings: user.settings.clone(),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct AuthResponse {
    pub user: MeUser,
    pub access_token: String,
    pub refresh_token: String,
    pub expires_in: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dev_verification_token: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct LastMessagePreview {
    pub content: String,
    pub message_type: String,
    pub sender_name: String,
    pub deleted: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct ConversationSummary {
    pub id: Uuid,
    #[serde(rename = "type")]
    pub conversation_type: String,
    pub name: Option<String>,
    pub description: String,
    pub avatar_url: Option<String>,
    pub created_by: Option<Uuid>,
    pub last_message_at: Option<DateTime<Utc>>,
    pub role: String,
    pub last_read_sequence: i64,
    pub muted_until: Option<DateTime<Utc>>,
    pub archived_at: Option<DateTime<Utc>>,
    pub member_count: i64,
    pub unread_count: i64,
    pub last_message: Option<LastMessagePreview>,
    pub other_user: Option<PublicUser>,
    pub permissions: Value,
    pub capabilities: ConversationCapabilities,
}

#[derive(Debug, Clone, Serialize)]
pub struct ConversationCapabilities {
    pub send_messages: bool,
    pub invite_members: bool,
    pub edit_info: bool,
    pub pin_messages: bool,
    pub delete_messages: bool,
    pub mention_everyone: bool,
}

#[derive(Debug, Clone, sqlx::FromRow)]
pub struct ConversationListRow {
    pub id: Uuid,
    pub conversation_type: String,
    pub name: Option<String>,
    pub description: String,
    pub avatar_url: Option<String>,
    pub created_by: Option<Uuid>,
    pub last_message_at: Option<DateTime<Utc>>,
    pub role: String,
    pub last_read_sequence: i64,
    pub muted_until: Option<DateTime<Utc>>,
    pub archived_at: Option<DateTime<Utc>>,
    pub member_count: i64,
    pub unread_count: i64,
    pub last_message_content: Option<String>,
    pub last_message_type: Option<String>,
    pub last_message_sender: Option<String>,
    pub last_message_deleted: Option<DateTime<Utc>>,
    pub permissions: Value,
}

#[derive(Debug, Clone, sqlx::FromRow)]
pub struct ConversationMemberRow {
    pub id: Uuid,
    pub user_id: Uuid,
    pub role: String,
    pub joined_at: DateTime<Utc>,
    pub last_read_sequence: i64,
    pub muted_until: Option<DateTime<Utc>>,
    pub username: String,
    pub display_name: String,
    pub avatar_url: Option<String>,
    pub bio: String,
    pub custom_status: String,
    pub presence_state: String,
    pub last_seen_at: DateTime<Utc>,
    pub user_created_at: DateTime<Utc>,
    pub settings: Value,
    pub privacy: Value,
}

#[derive(Debug, Clone, Serialize)]
pub struct ConversationMember {
    pub id: Uuid,
    pub user_id: Uuid,
    pub role: String,
    pub joined_at: DateTime<Utc>,
    pub last_read_sequence: i64,
    pub muted_until: Option<DateTime<Utc>>,
    pub user: PublicUser,
}

impl ConversationMember {
    pub fn from_row(row: &ConversationMemberRow, viewer_id: Uuid) -> Self {
        let receipts_visible =
            row.user_id == viewer_id || crate::privacy::read_receipts_enabled(&row.settings, &row.privacy);
        Self {
            id: row.id,
            user_id: row.user_id,
            role: row.role.clone(),
            joined_at: row.joined_at,
            last_read_sequence: if receipts_visible { row.last_read_sequence } else { 0 },
            muted_until: row.muted_until,
            user: PublicUser {
                id: row.user_id,
                username: row.username.clone(),
                display_name: row.display_name.clone(),
                avatar_url: row.avatar_url.clone(),
                bio: row.bio.clone(),
                custom_status: row.custom_status.clone(),
                presence_state: row.presence_state.clone(),
                last_seen_at: crate::privacy::last_seen_visible(&row.settings, &row.privacy)
                    .then_some(row.last_seen_at),
                created_at: row.user_created_at,
            },
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct ConversationDetail {
    #[serde(flatten)]
    pub summary: ConversationSummary,
    pub members: Vec<ConversationMember>,
}

#[derive(Debug, Clone, sqlx::FromRow)]
pub struct MessageRow {
    pub id: Uuid,
    pub conversation_id: Uuid,
    pub sender_id: Uuid,
    pub sequence_number: i64,
    pub content: String,
    pub message_type: String,
    pub reply_to_message_id: Option<Uuid>,
    pub thread_root_id: Option<Uuid>,
    pub client_id: Option<String>,
    pub pinned_at: Option<DateTime<Utc>>,
    pub edited_at: Option<DateTime<Utc>>,
    pub deleted_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ReactionGroup {
    pub emoji: String,
    pub count: i64,
    pub users: Vec<Uuid>,
    pub reacted_by_me: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct AttachmentDto {
    pub id: Uuid,
    pub message_id: Option<Uuid>,
    pub file_name: String,
    pub mime_type: String,
    pub file_size: i64,
    pub kind: String,
    pub url: String,
}

#[derive(Debug, Clone, sqlx::FromRow)]
pub struct AttachmentRow {
    pub id: Uuid,
    pub message_id: Option<Uuid>,
    pub uploader_id: Uuid,
    pub storage_key: String,
    pub file_name: String,
    pub mime_type: String,
    pub file_size: i64,
    pub kind: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct MessagePreview {
    pub id: Uuid,
    pub content: String,
    pub sender_id: Uuid,
    pub sender_name: String,
    pub deleted: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct MessageDto {
    pub id: Uuid,
    pub conversation_id: Uuid,
    pub sender_id: Uuid,
    pub sequence_number: i64,
    pub content: String,
    pub message_type: String,
    pub reply_to_message_id: Option<Uuid>,
    pub thread_root_id: Option<Uuid>,
    pub client_id: Option<String>,
    pub pinned_at: Option<DateTime<Utc>>,
    pub edited_at: Option<DateTime<Utc>>,
    pub deleted_at: Option<DateTime<Utc>>,
    pub delivered_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
    pub sender: Option<PublicUser>,
    pub reply_preview: Option<MessagePreview>,
    pub reactions: Vec<ReactionGroup>,
    pub attachments: Vec<AttachmentDto>,
}

#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct NotificationRow {
    pub id: Uuid,
    pub user_id: Uuid,
    pub notification_type: String,
    pub reference_id: Option<Uuid>,
    pub conversation_id: Option<Uuid>,
    pub actor_id: Option<Uuid>,
    pub payload: Value,
    pub read_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize)]
pub struct NotificationDto {
    pub id: Uuid,
    #[serde(rename = "type")]
    pub notification_type: String,
    pub reference_id: Option<Uuid>,
    pub conversation_id: Option<Uuid>,
    pub actor: Option<PublicUser>,
    pub payload: Value,
    pub read_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct AuditLogRow {
    pub id: Uuid,
    pub actor_id: Option<Uuid>,
    pub action: String,
    pub target_type: String,
    pub target_id: Option<String>,
    pub metadata: Value,
    pub created_at: DateTime<Utc>,
}
