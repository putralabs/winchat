use axum::{
    extract::{Path, Query, State},
    Extension, Json,
};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::FromRow;
use uuid::Uuid;
use validator::{Validate, ValidationError, ValidationErrors};

use crate::{
    auth::{audit, AuthUser},
    common::clean_text,
    error::{AppError, AppResult},
    permissions::require_member,
    state::AppState,
};

#[derive(Debug, Deserialize, Validate)]
pub struct CreateReportRequest {
    pub message_id: Option<Uuid>,
    pub target_user_id: Option<Uuid>,
    #[validate(custom(function = "validate_report_reason"))]
    pub reason: String,
    pub details: Option<String>,
}

fn validate_report_reason(reason: &str) -> Result<(), ValidationError> {
    let length = reason.trim().chars().count();
    if !(1..=120).contains(&length) {
        let mut error = ValidationError::new("length");
        error.message = Some("Choose a reason of 120 characters or fewer".into());
        return Err(error);
    }
    Ok(())
}

fn validation_error(errors: ValidationErrors) -> AppError {
    let message = errors
        .field_errors()
        .values()
        .flat_map(|errors| errors.iter())
        .filter_map(|error| error.message.as_ref())
        .map(|message| message.to_string())
        .next()
        .unwrap_or_else(|| "Invalid request".to_string());
    AppError::Validation(message)
}

#[derive(Debug, Deserialize)]
pub struct ReportQuery {
    pub status: Option<String>,
    pub limit: Option<i64>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateReportRequest {
    pub status: String,
    pub resolution_note: Option<String>,
}

#[derive(Debug, FromRow, serde::Serialize)]
pub struct AbuseReport {
    pub id: Uuid,
    pub reporter_id: Uuid,
    pub reporter_name: String,
    pub target_user_id: Option<Uuid>,
    pub target_name: Option<String>,
    pub message_id: Option<Uuid>,
    pub message_content: Option<String>,
    pub reason: String,
    pub details: String,
    pub status: String,
    pub handled_by: Option<Uuid>,
    pub resolution_note: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub resolved_at: Option<DateTime<Utc>>,
}

fn require_admin(auth: &AuthUser) -> AppResult<()> {
    if auth.role != "admin" {
        return Err(AppError::Forbidden(
            "Administrator access is required".to_string(),
        ));
    }
    Ok(())
}

pub async fn create_report(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Json(payload): Json<CreateReportRequest>,
) -> AppResult<Json<Value>> {
    payload.validate().map_err(validation_error)?;
    let reason = clean_text(&payload.reason, 120);
    let details = payload
        .details
        .as_deref()
        .map(|value| clean_text(value, 2000))
        .unwrap_or_default();

    let (target_user_id, message_id) = if let Some(message_id) = payload.message_id {
        let message: Option<(Uuid, Uuid)> =
            sqlx::query_as("SELECT conversation_id, sender_id FROM messages WHERE id = $1")
                .bind(message_id)
                .fetch_optional(&state.db)
                .await?;
        let (conversation_id, sender_id) =
            message.ok_or_else(|| AppError::NotFound("Message not found".to_string()))?;
        require_member(&state.db, conversation_id, auth.id).await?;
        if sender_id == auth.id {
            return Err(AppError::Validation(
                "You cannot report your own message".to_string(),
            ));
        }
        (Some(sender_id), Some(message_id))
    } else if let Some(target_user_id) = payload.target_user_id {
        if target_user_id == auth.id {
            return Err(AppError::Validation(
                "You cannot report your own account".to_string(),
            ));
        }
        let exists: Option<(Uuid,)> =
            sqlx::query_as("SELECT id FROM users WHERE id = $1 AND deleted_at IS NULL")
                .bind(target_user_id)
                .fetch_optional(&state.db)
                .await?;
        if exists.is_none() {
            return Err(AppError::NotFound("User not found".to_string()));
        }
        (Some(target_user_id), None)
    } else {
        return Err(AppError::Validation(
            "Choose a message or account to report".to_string(),
        ));
    };

    let duplicate: Option<(Uuid,)> = sqlx::query_as(
        r#"
        SELECT id FROM abuse_reports
        WHERE reporter_id = $1
          AND status IN ('open', 'reviewing')
          AND (
            ($2::uuid IS NOT NULL AND message_id = $2)
            OR ($2::uuid IS NULL AND message_id IS NULL AND target_user_id = $3)
          )
        LIMIT 1
        "#,
    )
    .bind(auth.id)
    .bind(message_id)
    .bind(target_user_id)
    .fetch_optional(&state.db)
    .await?;
    if duplicate.is_some() {
        return Err(AppError::BadRequest(
            "You already have an open report for this".to_string(),
        ));
    }

    let report_id = Uuid::now_v7();
    sqlx::query(
        r#"
        INSERT INTO abuse_reports (id, reporter_id, target_user_id, message_id, reason, details)
        VALUES ($1, $2, $3, $4, $5, $6)
        "#,
    )
    .bind(report_id)
    .bind(auth.id)
    .bind(target_user_id)
    .bind(message_id)
    .bind(&reason)
    .bind(&details)
    .execute(&state.db)
    .await?;

    audit(
        &state,
        Some(auth.id),
        "report.create",
        "abuse_report",
        Some(report_id),
        json!({ "target_user_id": target_user_id, "message_id": message_id, "reason": reason }),
    )
    .await;

    Ok(Json(json!({ "id": report_id, "status": "open" })))
}

pub async fn list_reports(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Query(query): Query<ReportQuery>,
) -> AppResult<Json<Vec<AbuseReport>>> {
    require_admin(&auth)?;
    let limit = query.limit.unwrap_or(50).clamp(1, 100);
    let status = query
        .status
        .as_deref()
        .map(|value| value.trim().to_lowercase())
        .filter(|value| matches!(value.as_str(), "open" | "reviewing" | "resolved" | "dismissed"));

    let reports = sqlx::query_as::<_, AbuseReport>(
        r#"
        SELECT r.id, r.reporter_id, reporter.display_name AS reporter_name,
               r.target_user_id, target.display_name AS target_name,
               r.message_id, m.content AS message_content,
               r.reason, r.details, r.status, r.handled_by, r.resolution_note,
               r.created_at, r.updated_at, r.resolved_at
        FROM abuse_reports r
        JOIN users reporter ON reporter.id = r.reporter_id
        LEFT JOIN users target ON target.id = r.target_user_id
        LEFT JOIN messages m ON m.id = r.message_id
        WHERE ($1::text IS NULL OR r.status = $1)
        ORDER BY CASE r.status WHEN 'open' THEN 0 WHEN 'reviewing' THEN 1 ELSE 2 END,
                 r.created_at DESC
        LIMIT $2
        "#,
    )
    .bind(status.as_deref())
    .bind(limit)
    .fetch_all(&state.db)
    .await?;

    Ok(Json(reports))
}

pub async fn update_report(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Path(report_id): Path<Uuid>,
    Json(payload): Json<UpdateReportRequest>,
) -> AppResult<Json<Value>> {
    require_admin(&auth)?;
    let status = payload.status.trim().to_lowercase();
    if !matches!(
        status.as_str(),
        "open" | "reviewing" | "resolved" | "dismissed"
    ) {
        return Err(AppError::Validation(
            "Report status must be open, reviewing, resolved, or dismissed".to_string(),
        ));
    }
    let note = payload
        .resolution_note
        .as_deref()
        .map(|value| clean_text(value, 2000))
        .unwrap_or_default();

    let result = sqlx::query(
        r#"
        UPDATE abuse_reports
        SET status = $1,
            resolution_note = $2,
            handled_by = $3,
            updated_at = now(),
            resolved_at = CASE WHEN $1 IN ('resolved', 'dismissed') THEN now() ELSE NULL END
        WHERE id = $4
        "#,
    )
    .bind(&status)
    .bind(&note)
    .bind(auth.id)
    .bind(report_id)
    .execute(&state.db)
    .await?;

    if result.rows_affected() == 0 {
        return Err(AppError::NotFound("Report not found".to_string()));
    }

    audit(
        &state,
        Some(auth.id),
        "admin.report.update",
        "abuse_report",
        Some(report_id),
        json!({ "status": status, "resolution_note": note }),
    )
    .await;

    Ok(Json(json!({ "status": status })))
}
