use axum::{extract::State, Extension, Json};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::{
    auth::{audit, AuthUser},
    common::{clean_text, is_valid_email},
    error::{AppError, AppResult},
    state::AppState,
};

fn require_admin(auth: &AuthUser) -> AppResult<()> {
    if auth.role != "admin" {
        return Err(AppError::Forbidden(
            "Administrator access is required".to_string(),
        ));
    }
    Ok(())
}

fn default_settings() -> Value {
    json!({
        "registration_enabled": true,
        "support_email": "",
    })
}

pub async fn load_settings(pool: &sqlx::PgPool) -> AppResult<Value> {
    let rows: Vec<(String, Value)> =
        sqlx::query_as("SELECT key, value FROM platform_settings")
            .fetch_all(pool)
            .await?;
    let mut settings = default_settings();
    if let Some(object) = settings.as_object_mut() {
        for (key, value) in rows {
            object.insert(key, value);
        }
    }
    Ok(settings)
}

pub async fn registration_enabled(pool: &sqlx::PgPool) -> AppResult<bool> {
    let value: Option<(Value,)> =
        sqlx::query_as("SELECT value FROM platform_settings WHERE key = 'registration_enabled'")
            .fetch_optional(pool)
            .await?;
    Ok(value
        .and_then(|(value,)| value.as_bool())
        .unwrap_or(true))
}

#[derive(Debug, Deserialize)]
pub struct UpdateSettingsRequest {
    pub registration_enabled: Option<bool>,
    pub support_email: Option<String>,
}

pub async fn public_settings(State(state): State<AppState>) -> AppResult<Json<Value>> {
    let settings = load_settings(&state.db).await?;
    Ok(Json(json!({
        "support_email": settings.get("support_email").and_then(Value::as_str).unwrap_or(""),
    })))
}

pub async fn get_settings(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
) -> AppResult<Json<Value>> {
    require_admin(&auth)?;
    Ok(Json(load_settings(&state.db).await?))
}

pub async fn update_settings(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
    Json(payload): Json<UpdateSettingsRequest>,
) -> AppResult<Json<Value>> {
    require_admin(&auth)?;

    let support_email = payload
        .support_email
        .as_deref()
        .map(|value| clean_text(value, 160))
        .filter(|value| !value.is_empty());
    if let Some(email) = support_email.as_deref() {
        if !is_valid_email(email) {
            return Err(AppError::Validation(
                "Support email must be a valid address".to_string(),
            ));
        }
    }

    let mut transaction = state.db.begin().await?;
    if let Some(enabled) = payload.registration_enabled {
        sqlx::query(
            r#"
            INSERT INTO platform_settings (key, value, updated_by, updated_at)
            VALUES ('registration_enabled', $1, $2, now())
            ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()
            "#,
        )
        .bind(json!(enabled))
        .bind(auth.id)
        .execute(&mut *transaction)
        .await?;
    }
    if payload.support_email.is_some() {
        sqlx::query(
            r#"
            INSERT INTO platform_settings (key, value, updated_by, updated_at)
            VALUES ('support_email', $1, $2, now())
            ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()
            "#,
        )
        .bind(json!(support_email.unwrap_or_default()))
        .bind(auth.id)
        .execute(&mut *transaction)
        .await?;
    }
    transaction.commit().await?;

    let settings = load_settings(&state.db).await?;
    audit(
        &state,
        Some(auth.id),
        "admin.settings",
        "platform",
        None,
        settings.clone(),
    )
    .await;

    Ok(Json(settings))
}
