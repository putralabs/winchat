use std::path::Path as FsPath;

use axum::{
    body::Body,
    extract::{Multipart, Path, State},
    http::{header, HeaderValue, StatusCode},
    response::Response,
    Extension, Json,
};
use serde::Serialize;
use uuid::Uuid;

use crate::{
    auth::{audit, AuthUser},
    error::{AppError, AppResult},
    models::AttachmentRow,
    permissions::require_member,
    state::AppState,
};

#[derive(Debug, Serialize)]
pub struct UploadResponse {
    pub id: Uuid,
    pub file_name: String,
    pub mime_type: String,
    pub file_size: i64,
    pub kind: String,
    pub url: String,
}

pub async fn upload_attachment(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    mut multipart: Multipart,
) -> AppResult<Json<UploadResponse>> {
    let mut file_name: Option<String> = None;
    let mut content_type: Option<String> = None;
    let mut bytes: Option<Vec<u8>> = None;

    while let Some(field) = multipart
        .next_field()
        .await
        .map_err(|error| AppError::BadRequest(format!("Could not read upload: {error}")))?
    {
        let name = field.name().unwrap_or_default().to_string();
        if name != "file" && name != "attachment" {
            continue;
        }
        file_name = field.file_name().map(|value| sanitize_file_name(value));
        content_type = field.content_type().map(|value| value.to_string());
        let data = field
            .bytes()
            .await
            .map_err(|error| AppError::BadRequest(format!("Could not read file: {error}")))?;
        bytes = Some(data.to_vec());
        break;
    }

    let bytes = bytes.ok_or_else(|| AppError::Validation("Choose a file to upload".to_string()))?;
    if bytes.is_empty() {
        return Err(AppError::Validation(
            "The uploaded file is empty".to_string(),
        ));
    }
    if bytes.len() > state.config.max_upload_bytes {
        return Err(AppError::Validation(format!(
            "Files must be {} MB or smaller",
            state.config.max_upload_bytes / 1_048_576
        )));
    }

    let file_name = file_name
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "upload".to_string());
    let mime_type = content_type
        .as_deref()
        .and_then(|value| value.split(';').next())
        .map(|value| value.trim().to_lowercase())
        .unwrap_or_else(|| "application/octet-stream".to_string());

    if !is_allowed_mime(&mime_type) {
        return Err(AppError::Validation(
            "That file type is not supported".to_string(),
        ));
    }
    if !signature_matches(&mime_type, &bytes) {
        return Err(AppError::Validation(
            "The file content does not match its type".to_string(),
        ));
    }

    let extension = FsPath::new(&file_name)
        .extension()
        .and_then(|value| value.to_str())
        .filter(|value| {
            value
                .chars()
                .all(|character| character.is_ascii_alphanumeric())
        })
        .unwrap_or("bin");
    let attachment_id = Uuid::now_v7();
    let storage_key = format!("{attachment_id}.{extension}");
    state.storage.put(&storage_key, &bytes, &mime_type).await?;

    let kind = kind_for_mime(&mime_type).to_string();
    let file_size = bytes.len() as i64;

    let inserted = sqlx::query(
        r#"
        INSERT INTO message_attachments (id, uploader_id, storage_key, file_name, mime_type, file_size, kind)
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        "#,
    )
    .bind(attachment_id)
    .bind(auth.id)
    .bind(&storage_key)
    .bind(&file_name)
    .bind(&mime_type)
    .bind(file_size)
    .bind(&kind)
    .execute(&state.db)
    .await;

    if let Err(error) = inserted {
        let _ = state.storage.delete(&storage_key).await;
        return Err(AppError::from(error));
    }

    audit(
        &state,
        Some(auth.id),
        "attachment.upload",
        "attachment",
        Some(attachment_id),
        serde_json::json!({ "file_name": file_name, "mime_type": mime_type }),
    )
    .await;

    Ok(Json(UploadResponse {
        id: attachment_id,
        file_name,
        mime_type,
        file_size,
        kind,
        url: format!(
            "{}/api/v1/attachments/{}",
            state.config.public_base_url.trim_end_matches('/'),
            attachment_id
        ),
    }))
}

pub async fn download_attachment(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Path(attachment_id): Path<Uuid>,
) -> AppResult<Response> {
    let attachment =
        sqlx::query_as::<_, AttachmentRow>("SELECT * FROM message_attachments WHERE id = $1")
            .bind(attachment_id)
            .fetch_optional(&state.db)
            .await?
            .ok_or_else(|| AppError::NotFound("Attachment not found".to_string()))?;

    if let Some(message_id) = attachment.message_id {
        let conversation_id: Option<(Uuid,)> =
            sqlx::query_as("SELECT conversation_id FROM messages WHERE id = $1")
                .bind(message_id)
                .fetch_optional(&state.db)
                .await?;
        if let Some((conversation_id,)) = conversation_id {
            require_member(&state.db, conversation_id, auth.id).await?;
        }
    } else if attachment.uploader_id != auth.id {
        return Err(AppError::Forbidden(
            "You cannot access this attachment".to_string(),
        ));
    }

    let bytes = state.storage.get(&attachment.storage_key).await?;

    let disposition = format!(
        "inline; filename=\"{}\"",
        attachment.file_name.replace('"', "")
    );

    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, attachment.mime_type)
        .header(
            header::CONTENT_DISPOSITION,
            HeaderValue::from_str(&disposition)
                .map_err(|_| AppError::Internal("Invalid file name".to_string()))?,
        )
        .header(header::CACHE_CONTROL, "private, max-age=3600")
        .body(Body::from(bytes))
        .map_err(|_| AppError::Internal("Could not build response".to_string()))
}

pub async fn delete_attachment(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Path(attachment_id): Path<Uuid>,
) -> AppResult<Json<serde_json::Value>> {
    let attachment =
        sqlx::query_as::<_, AttachmentRow>("SELECT * FROM message_attachments WHERE id = $1")
            .bind(attachment_id)
            .fetch_optional(&state.db)
            .await?
            .ok_or_else(|| AppError::NotFound("Attachment not found".to_string()))?;

    if attachment.uploader_id != auth.id {
        return Err(AppError::Forbidden(
            "You can only remove your own uploads".to_string(),
        ));
    }
    if attachment.message_id.is_some() {
        return Err(AppError::BadRequest(
            "Attachments that belong to a message cannot be removed".to_string(),
        ));
    }

    sqlx::query("DELETE FROM message_attachments WHERE id = $1")
        .bind(attachment_id)
        .execute(&state.db)
        .await?;

    let _ = state.storage.delete(&attachment.storage_key).await;

    Ok(Json(serde_json::json!({ "deleted": true })))
}

fn sanitize_file_name(value: &str) -> String {
    let base = value
        .rsplit(|character| character == '/' || character == '\\')
        .next()
        .unwrap_or("upload")
        .chars()
        .filter(|character| !character.is_control())
        .take(120)
        .collect::<String>();
    if base.trim().is_empty() {
        "upload".to_string()
    } else {
        base
    }
}

fn is_allowed_mime(mime: &str) -> bool {
    matches!(
        mime,
        "image/jpeg"
            | "image/png"
            | "image/webp"
            | "video/mp4"
            | "video/webm"
            | "audio/mpeg"
            | "audio/wav"
            | "audio/ogg"
            | "application/pdf"
            | "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            | "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            | "text/plain"
            | "text/csv"
            | "application/zip"
    )
}

fn kind_for_mime(mime: &str) -> &'static str {
    if mime.starts_with("image/") {
        "image"
    } else if mime.starts_with("video/") {
        "video"
    } else if mime.starts_with("audio/") {
        "audio"
    } else {
        "document"
    }
}

fn signature_matches(mime: &str, bytes: &[u8]) -> bool {
    match mime {
        "image/jpeg" => bytes.starts_with(&[0xFF, 0xD8, 0xFF]),
        "image/png" => bytes.starts_with(&[0x89, 0x50, 0x4E, 0x47]),
        "image/webp" => bytes.len() > 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP",
        "video/mp4" => bytes.len() > 8 && &bytes[4..8] == b"ftyp",
        "video/webm" => bytes.starts_with(&[0x1A, 0x45, 0xDF, 0xA3]),
        "audio/ogg" => bytes.starts_with(b"OggS"),
        "audio/wav" => bytes.len() > 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WAVE",
        "audio/mpeg" => bytes.starts_with(b"ID3") || bytes.starts_with(&[0xFF, 0xFB]),
        "application/pdf" => bytes.starts_with(b"%PDF"),
        "application/zip"
        | "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        | "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" => {
            bytes.starts_with(&[0x50, 0x4B, 0x03, 0x04])
        }
        "text/plain" | "text/csv" => std::str::from_utf8(bytes).is_ok(),
        _ => false,
    }
}
