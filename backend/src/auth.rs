use std::sync::Arc;

use argon2::{
    password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};
use axum::{
    extract::{Request, State},
    http::{header::AUTHORIZATION, HeaderMap},
    middleware::Next,
    response::Response,
    Extension, Json,
};
use chrono::{Duration, Utc};
use jsonwebtoken::{decode, encode, DecodingKey, EncodingKey, Header, Validation};
use rand::rngs::OsRng;
use serde::{Deserialize, Serialize};
use serde_json::json;
use uuid::Uuid;

use crate::{
    common::{
        hash_token, is_valid_email, is_valid_username, normalize_email, normalize_username,
        random_token, validate_password,
    },
    config::Config,
    error::{AppError, AppResult},
    models::{AuthResponse, MeUser, UserRow},
    notifications::notification_event,
    state::{AppState, EventEnvelope},
};

#[derive(Debug, Clone)]
pub struct AuthUser {
    pub id: Uuid,
    pub role: String,
    pub session_id: Uuid,
}

#[derive(Debug, Serialize, Deserialize)]
struct Claims {
    sub: String,
    role: String,
    kind: String,
    sid: String,
    iat: usize,
    exp: usize,
}

#[derive(Debug, Deserialize)]
pub struct RegisterRequest {
    pub email: String,
    pub username: String,
    pub password: String,
    pub display_name: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct LoginRequest {
    pub identifier: String,
    pub password: String,
    pub device_name: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct RefreshRequest {
    pub refresh_token: String,
    pub device_name: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct LogoutRequest {
    pub refresh_token: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct ForgotPasswordRequest {
    pub email: String,
}

#[derive(Debug, Deserialize)]
pub struct ResetPasswordRequest {
    pub token: String,
    pub new_password: String,
}

#[derive(Debug, Deserialize)]
pub struct VerifyEmailRequest {
    pub token: String,
}

#[derive(Debug, Serialize)]
pub struct MessageResponse {
    pub message: String,
}

#[derive(Debug, Serialize)]
pub struct DevTokenResponse {
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dev_token: Option<String>,
}

#[derive(Debug, Clone)]
pub struct SessionMeta {
    pub device_name: Option<String>,
    pub user_agent: Option<String>,
    pub ip_address: Option<String>,
}

impl SessionMeta {
    pub fn from_headers(headers: &HeaderMap) -> Self {
        Self {
            device_name: None,
            user_agent: headers
                .get("user-agent")
                .and_then(|value| value.to_str().ok())
                .map(|value| value.chars().take(200).collect()),
            ip_address: headers
                .get("x-forwarded-for")
                .and_then(|value| value.to_str().ok())
                .map(|value| value.to_string()),
        }
    }
}

pub async fn register(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<RegisterRequest>,
) -> AppResult<Json<AuthResponse>> {
    if !crate::platform::registration_enabled(&state.db).await? {
        return Err(AppError::Forbidden(
            "Registration is currently closed".to_string(),
        ));
    }

    let email = normalize_email(&payload.email);
    let username = normalize_username(&payload.username);
    let display_name = payload
        .display_name
        .as_deref()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| username.clone());

    if !is_valid_email(&email) {
        return Err(AppError::Validation(
            "Enter a valid email address".to_string(),
        ));
    }
    if !is_valid_username(&username) {
        return Err(AppError::Validation(
            "Username must be 3 to 24 characters using lowercase letters, numbers, or underscore"
                .to_string(),
        ));
    }
    if display_name.chars().count() > 60 {
        return Err(AppError::Validation(
            "Display name must be 60 characters or fewer".to_string(),
        ));
    }
    validate_password(&payload.password)?;

    let existing: Option<(Uuid, Uuid)> = sqlx::query_as(
        "SELECT id, id FROM users WHERE lower(email) = $1 OR lower(username) = $2 LIMIT 1",
    )
    .bind(&email)
    .bind(&username)
    .fetch_optional(&state.db)
    .await?;

    if existing.is_some() {
        return Err(AppError::Conflict(
            "An account with that email or username already exists".to_string(),
        ));
    }

    let password_hash = hash_password(&payload.password)?;
    let user_id = Uuid::now_v7();
    let verification_token = random_token(48);
    let verification_hash = hash_token(&verification_token);

    sqlx::query(
        r#"
        INSERT INTO users (id, username, email, password_hash, display_name, email_verification_token_hash)
        VALUES ($1, $2, $3, $4, $5, $6)
        "#,
    )
    .bind(user_id)
    .bind(&username)
    .bind(&email)
    .bind(&password_hash)
    .bind(&display_name)
    .bind(&verification_hash)
    .execute(&state.db)
    .await?;

    let emailed = match state
        .mailer
        .send_verification(&email, &display_name, &verification_token)
        .await
    {
        Ok(sent) => sent,
        Err(error) => {
            tracing::warn!(user_id = %user_id, error = %error, "could not send verification email");
            false
        }
    };
    if state.config.expose_dev_tokens {
        tracing::info!(user_id = %user_id, token = %verification_token, "development email verification token");
    } else if emailed {
        tracing::info!(user_id = %user_id, "verification email sent");
    } else {
        tracing::warn!(user_id = %user_id, "verification email not delivered, SMTP is unavailable");
    }

    audit(
        &state,
        Some(user_id),
        "auth.register",
        "user",
        Some(user_id),
        json!({ "username": username }),
    )
    .await;

    let meta = SessionMeta::from_headers(&headers);
    let (access_token, refresh_token, expires_in) =
        create_session(&state, &state.config, user_id, meta).await?;
    let user = load_user(&state, user_id).await?;

    Ok(Json(AuthResponse {
        user: MeUser::from(&user),
        access_token,
        refresh_token,
        expires_in,
        dev_verification_token: state.config.expose_dev_tokens.then_some(verification_token),
    }))
}

pub async fn login(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<LoginRequest>,
) -> AppResult<Json<AuthResponse>> {
    let identifier = payload.identifier.trim().to_lowercase();
    if identifier.is_empty() || payload.password.is_empty() {
        return Err(AppError::Validation(
            "Enter your email or username and password".to_string(),
        ));
    }

    let user: Option<UserRow> = sqlx::query_as(
        "SELECT * FROM users WHERE (lower(email) = $1 OR lower(username) = $1) AND deleted_at IS NULL LIMIT 1",
    )
    .bind(&identifier)
    .fetch_optional(&state.db)
    .await?;

    let user = user.ok_or(AppError::Unauthorized)?;
    if !user.is_active {
        return Err(AppError::Forbidden(
            "This account has been suspended".to_string(),
        ));
    }
    if !verify_password(&payload.password, &user.password_hash)? {
        return Err(AppError::Unauthorized);
    }

    let mut meta = SessionMeta::from_headers(&headers);
    if let Some(device_name) = payload.device_name {
        meta.device_name = Some(device_name.chars().take(80).collect());
    }

    let (access_token, refresh_token, expires_in) =
        create_session(&state, &state.config, user.id, meta).await?;

    audit(
        &state,
        Some(user.id),
        "auth.login",
        "user",
        Some(user.id),
        json!({}),
    )
    .await;

    Ok(Json(AuthResponse {
        user: MeUser::from(&user),
        access_token,
        refresh_token,
        expires_in,
        dev_verification_token: None,
    }))
}

pub async fn refresh(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<RefreshRequest>,
) -> AppResult<Json<AuthResponse>> {
    let token_hash = hash_token(&payload.refresh_token);
    let mut transaction = state.db.begin().await?;

    let session: Option<(Uuid, Uuid, chrono::DateTime<Utc>, Option<chrono::DateTime<Utc>>)> =
        sqlx::query_as(
            "SELECT id, user_id, expires_at, revoked_at FROM user_sessions WHERE refresh_token_hash = $1 FOR UPDATE",
        )
        .bind(&token_hash)
        .fetch_optional(&mut *transaction)
        .await?;

    let (session_id, user_id, expires_at, revoked_at) = session.ok_or(AppError::Unauthorized)?;
    if revoked_at.is_some() || expires_at < Utc::now() {
        return Err(AppError::Unauthorized);
    }

    sqlx::query("UPDATE user_sessions SET revoked_at = now() WHERE id = $1")
        .bind(session_id)
        .execute(&mut *transaction)
        .await?;

    transaction.commit().await?;

    let user = load_user(&state, user_id).await?;
    if !user.is_active {
        return Err(AppError::Forbidden(
            "This account has been suspended".to_string(),
        ));
    }

    let mut meta = SessionMeta::from_headers(&headers);
    meta.device_name = payload.device_name.or(meta.device_name);
    let (access_token, refresh_token, expires_in) =
        create_session(&state, &state.config, user_id, meta).await?;

    state.publish(EventEnvelope::new(
        "session.revoked",
        json!({ "user_id": user_id, "session_id": session_id }),
    ));

    Ok(Json(AuthResponse {
        user: MeUser::from(&user),
        access_token,
        refresh_token,
        expires_in,
        dev_verification_token: None,
    }))
}

pub async fn logout(
    State(state): State<AppState>,
    Json(payload): Json<LogoutRequest>,
) -> AppResult<Json<MessageResponse>> {
    if let Some(token) = payload.refresh_token {
        let token_hash = hash_token(&token);
        let revoked = sqlx::query_as::<_, (Uuid, Uuid)>(
            "UPDATE user_sessions SET revoked_at = now() WHERE refresh_token_hash = $1 AND revoked_at IS NULL RETURNING id, user_id",
        )
        .bind(token_hash)
        .fetch_optional(&state.db)
        .await?;

        if let Some((session_id, user_id)) = revoked {
            state.publish(EventEnvelope::new(
                "session.revoked",
                json!({ "user_id": user_id, "session_id": session_id }),
            ));
        }
    }
    Ok(Json(MessageResponse {
        message: "Signed out".to_string(),
    }))
}

pub async fn logout_all(
    State(state): State<AppState>,
    Extension(auth): Extension<AuthUser>,
) -> AppResult<Json<MessageResponse>> {
    sqlx::query(
        "UPDATE user_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL",
    )
    .bind(auth.id)
    .execute(&state.db)
    .await?;

    let notification_id = Uuid::now_v7();
    sqlx::query(
        r#"
        INSERT INTO notifications (id, user_id, type, payload)
        VALUES ($1, $2, 'security', $3)
        "#,
    )
    .bind(notification_id)
    .bind(auth.id)
    .bind(json!({
        "preview": "All other sessions were signed out",
        "event": "logout_all"
    }))
    .execute(&state.db)
    .await?;
    state.publish(notification_event(notification_id, auth.id, None));

    audit(
        &state,
        Some(auth.id),
        "auth.logout_all",
        "user",
        Some(auth.id),
        json!({}),
    )
    .await;

    state.publish(EventEnvelope::new(
        "session.revoked",
        json!({ "user_id": auth.id, "all": true }),
    ));

    Ok(Json(MessageResponse {
        message: "Signed out from all devices".to_string(),
    }))
}

pub async fn forgot_password(
    State(state): State<AppState>,
    Json(payload): Json<ForgotPasswordRequest>,
) -> AppResult<Json<DevTokenResponse>> {
    let email = normalize_email(&payload.email);
    let dev_token = if let Some(user) = sqlx::query_as::<_, UserRow>(
        "SELECT * FROM users WHERE lower(email) = $1 AND deleted_at IS NULL LIMIT 1",
    )
    .bind(&email)
    .fetch_optional(&state.db)
    .await?
    {
        let token = random_token(48);
        sqlx::query(
            "UPDATE users SET password_reset_token_hash = $1, password_reset_expires_at = now() + interval '30 minutes', updated_at = now() WHERE id = $2",
        )
        .bind(hash_token(&token))
        .bind(user.id)
        .execute(&state.db)
        .await?;

        let emailed = match state
            .mailer
            .send_password_reset(&user.email, &user.display_name, &token)
            .await
        {
            Ok(sent) => sent,
            Err(error) => {
                tracing::warn!(user_id = %user.id, error = %error, "could not send password reset email");
                false
            }
        };
        if state.config.expose_dev_tokens {
            tracing::info!(user_id = %user.id, token = %token, "development password reset token");
            Some(token)
        } else {
            if emailed {
                tracing::info!(user_id = %user.id, "password reset email sent");
            } else {
                tracing::warn!(user_id = %user.id, "password reset email not delivered, SMTP is unavailable");
            }
            None
        }
    } else {
        None
    };

    Ok(Json(DevTokenResponse {
        message: "If an account exists for that email, a reset link has been created".to_string(),
        dev_token,
    }))
}

pub async fn reset_password(
    State(state): State<AppState>,
    Json(payload): Json<ResetPasswordRequest>,
) -> AppResult<Json<MessageResponse>> {
    validate_password(&payload.new_password)?;
    let password_hash = hash_password(&payload.new_password)?;

    let result: Option<(Uuid,)> = sqlx::query_as(
        r#"
        UPDATE users
        SET password_hash = $1,
            password_reset_token_hash = NULL,
            password_reset_expires_at = NULL,
            updated_at = now()
        WHERE password_reset_token_hash = $2
          AND password_reset_expires_at > now()
          AND deleted_at IS NULL
        RETURNING id
        "#,
    )
    .bind(password_hash)
    .bind(hash_token(&payload.token))
    .fetch_optional(&state.db)
    .await?;

    let user_id = result.map(|(id,)| id).ok_or_else(|| {
        AppError::BadRequest("This reset link is invalid or has expired".to_string())
    })?;

    sqlx::query(
        "UPDATE user_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL",
    )
    .bind(user_id)
    .execute(&state.db)
    .await?;

    let notification_id = Uuid::now_v7();
    sqlx::query(
        r#"
        INSERT INTO notifications (id, user_id, type, payload)
        VALUES ($1, $2, 'security', $3)
        "#,
    )
    .bind(notification_id)
    .bind(user_id)
    .bind(json!({
        "preview": "Your password was changed and all sessions were signed out",
        "event": "password_reset"
    }))
    .execute(&state.db)
    .await?;
    state.publish(notification_event(notification_id, user_id, None));

    audit(
        &state,
        Some(user_id),
        "auth.password_reset",
        "user",
        Some(user_id),
        json!({}),
    )
    .await;

    state.publish(EventEnvelope::new(
        "session.revoked",
        json!({ "user_id": user_id, "all": true }),
    ));

    Ok(Json(MessageResponse {
        message: "Password updated. Sign in with your new password.".to_string(),
    }))
}

pub async fn verify_email(
    State(state): State<AppState>,
    Json(payload): Json<VerifyEmailRequest>,
) -> AppResult<Json<MessageResponse>> {
    let result = sqlx::query(
        "UPDATE users SET email_verified_at = now(), email_verification_token_hash = NULL, updated_at = now() WHERE email_verification_token_hash = $1 RETURNING id",
    )
    .bind(hash_token(&payload.token))
    .fetch_optional(&state.db)
    .await?;

    if result.is_none() {
        return Err(AppError::BadRequest(
            "This verification link is invalid or has already been used".to_string(),
        ));
    }

    Ok(Json(MessageResponse {
        message: "Email verified".to_string(),
    }))
}

pub async fn require_auth(
    State(state): State<AppState>,
    mut request: Request,
    next: Next,
) -> AppResult<Response> {
    let header = request
        .headers()
        .get(AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .ok_or(AppError::Unauthorized)?;

    let token = header
        .strip_prefix("Bearer ")
        .or_else(|| header.strip_prefix("bearer "))
        .ok_or(AppError::Unauthorized)?;

    let auth = decode_access_token(&state.config.jwt_secret, token)?;
    ensure_active_session(&state, &auth).await?;

    request.extensions_mut().insert(auth);
    Ok(next.run(request).await)
}

pub async fn ensure_active_session(state: &AppState, auth: &AuthUser) -> AppResult<()> {
    let session: Option<(bool, Option<chrono::DateTime<Utc>>, chrono::DateTime<Utc>)> =
        sqlx::query_as(
            r#"
            SELECT u.is_active, s.revoked_at, s.expires_at
            FROM user_sessions s
            JOIN users u ON u.id = s.user_id
            WHERE s.id = $1 AND s.user_id = $2 AND u.deleted_at IS NULL
            "#,
        )
        .bind(auth.session_id)
        .bind(auth.id)
        .fetch_optional(&state.db)
        .await?;

    let (is_active, revoked_at, expires_at) = session.ok_or(AppError::Unauthorized)?;
    if !is_active {
        return Err(AppError::Forbidden(
            "This account has been suspended".to_string(),
        ));
    }
    if revoked_at.is_some() || expires_at < Utc::now() {
        return Err(AppError::Unauthorized);
    }
    Ok(())
}

pub fn decode_access_token(secret: &str, token: &str) -> AppResult<AuthUser> {
    let data = decode::<Claims>(
        token,
        &DecodingKey::from_secret(secret.as_bytes()),
        &Validation::default(),
    )?;

    if data.claims.kind != "access" {
        return Err(AppError::Unauthorized);
    }

    let id = Uuid::parse_str(&data.claims.sub).map_err(|_| AppError::Unauthorized)?;
    let session_id = Uuid::parse_str(&data.claims.sid).map_err(|_| AppError::Unauthorized)?;
    Ok(AuthUser {
        id,
        role: data.claims.role,
        session_id,
    })
}

pub fn hash_password(password: &str) -> AppResult<String> {
    let salt = SaltString::generate(&mut OsRng);
    let hash = Argon2::default()
        .hash_password(password.as_bytes(), &salt)?
        .to_string();
    Ok(hash)
}

pub fn verify_password(password: &str, password_hash: &str) -> AppResult<bool> {
    let parsed = PasswordHash::new(password_hash)?;
    Ok(Argon2::default()
        .verify_password(password.as_bytes(), &parsed)
        .is_ok())
}

async fn load_user(state: &AppState, user_id: Uuid) -> AppResult<UserRow> {
    sqlx::query_as::<_, UserRow>("SELECT * FROM users WHERE id = $1 AND deleted_at IS NULL")
        .bind(user_id)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound("User not found".to_string()))
}

async fn create_session(
    state: &AppState,
    config: &Arc<Config>,
    user_id: Uuid,
    meta: SessionMeta,
) -> AppResult<(String, String, i64)> {
    let refresh_token = random_token(80);
    let refresh_hash = hash_token(&refresh_token);
    let expires_at = Utc::now() + Duration::days(config.refresh_token_ttl_days);
    let session_id = Uuid::now_v7();

    sqlx::query(
        r#"
        INSERT INTO user_sessions (id, user_id, refresh_token_hash, device_name, user_agent, ip_address, expires_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        "#,
    )
    .bind(session_id)
    .bind(user_id)
    .bind(refresh_hash)
    .bind(meta.device_name)
    .bind(meta.user_agent)
    .bind(meta.ip_address)
    .bind(expires_at)
    .execute(&state.db)
    .await?;

    let role: (String,) = sqlx::query_as("SELECT role FROM users WHERE id = $1")
        .bind(user_id)
        .fetch_one(&state.db)
        .await?;

    let now = Utc::now();
    let expires_in = config.access_token_ttl_minutes * 60;
    let claims = Claims {
        sub: user_id.to_string(),
        role: role.0,
        kind: "access".to_string(),
        sid: session_id.to_string(),
        iat: now.timestamp() as usize,
        exp: (now.timestamp() + expires_in) as usize,
    };

    let access_token = encode(
        &Header::default(),
        &claims,
        &EncodingKey::from_secret(config.jwt_secret.as_bytes()),
    )
    .map_err(|_| AppError::Internal("Could not create access token".to_string()))?;

    Ok((access_token, refresh_token, expires_in))
}

pub async fn audit(
    state: &AppState,
    actor_id: Option<Uuid>,
    action: &str,
    target_type: &str,
    target_id: Option<Uuid>,
    metadata: serde_json::Value,
) {
    let result = sqlx::query(
        "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, metadata) VALUES ($1, $2, $3, $4, $5, $6)",
    )
    .bind(Uuid::now_v7())
    .bind(actor_id)
    .bind(action)
    .bind(target_type)
    .bind(target_id.map(|id| id.to_string()))
    .bind(metadata)
    .execute(&state.db)
    .await;

    if let Err(error) = result {
        tracing::warn!(error = ?error, action, "failed to write audit log");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn password_roundtrip() {
        let hash = hash_password("correct horse battery").expect("hash");
        assert!(verify_password("correct horse battery", &hash).expect("verify"));
        assert!(!verify_password("wrong password", &hash).expect("verify"));
    }
}
