use std::{net::SocketAddr, time::Duration};

use axum::{
    extract::{DefaultBodyLimit, State},
    http::{header, HeaderName, HeaderValue, Method},
    middleware,
    response::IntoResponse,
    routing::{delete, get, patch, post},
    Json, Router,
};
use serde_json::json;
use sqlx::postgres::PgPoolOptions;
use tower_http::{cors::CorsLayer, set_header::SetResponseHeaderLayer, trace::TraceLayer};
use tracing_subscriber::{layer::SubscriberExt, util::SubscriberInitExt, EnvFilter};

use winchat::{
    admin, attachments, auth, conversations, invites, messages, notifications, platform, reports, search, users, websocket,
    config::Config,
    state::{auth_rate_limit, AppState},
};

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    dotenvy::dotenv().ok();

    tracing_subscriber::registry()
        .with(
            EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "winchat=info,tower_http=info,axum=info".into()),
        )
        .with(tracing_subscriber::fmt::layer())
        .init();

    let config = Config::from_env();

    let pool = PgPoolOptions::new()
        .max_connections(20)
        .acquire_timeout(Duration::from_secs(10))
        .connect(&config.database_url)
        .await?;

    sqlx::migrate!("./migrations").run(&pool).await?;

    let state = AppState::connect(pool, config.clone()).await?;
    let app = build_router(state);

    let address: SocketAddr = format!("{}:{}", config.host, config.port).parse()?;
    let listener = tokio::net::TcpListener::bind(address).await?;
    tracing::info!(%address, "WinChat server listening");

    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .await?;

    Ok(())
}

fn build_router(state: AppState) -> Router {
    let cors = if state.config.cors_origin == "*" {
        CorsLayer::new()
            .allow_origin(tower_http::cors::Any)
            .allow_methods([
                Method::GET,
                Method::POST,
                Method::PATCH,
                Method::DELETE,
                Method::OPTIONS,
            ])
            .allow_headers(tower_http::cors::Any)
    } else {
        let origin = HeaderValue::from_str(&state.config.cors_origin)
            .unwrap_or_else(|_| HeaderValue::from_static("http://localhost:5173"));
        CorsLayer::new()
            .allow_origin(origin)
            .allow_methods([
                Method::GET,
                Method::POST,
                Method::PATCH,
                Method::DELETE,
                Method::OPTIONS,
            ])
            .allow_headers(tower_http::cors::Any)
    };

    let auth_routes = Router::new()
        .route("/auth/register", post(auth::register))
        .route("/auth/login", post(auth::login))
        .route("/auth/refresh", post(auth::refresh))
        .route("/auth/logout", post(auth::logout))
        .route("/auth/forgot-password", post(auth::forgot_password))
        .route("/auth/reset-password", post(auth::reset_password))
        .route("/auth/verify-email", post(auth::verify_email))
        .route_layer(middleware::from_fn_with_state(
            state.clone(),
            auth_rate_limit,
        ));

    let protected = Router::new()
        .route("/auth/logout-all", post(auth::logout_all))
        .route("/users/me", get(users::me).patch(users::update_me))
        .route("/users/me/blocks", get(users::list_blocks))
        .route("/users/me/sessions", get(users::list_sessions))
        .route(
            "/users/me/sessions/{session_id}",
            delete(users::revoke_session),
        )
        .route("/users/search", get(users::search_users))
        .route("/users/{user_id}", get(users::get_user))
        .route(
            "/users/{user_id}/block",
            post(users::block_user).delete(users::unblock_user),
        )
        .route(
            "/conversations",
            get(conversations::list_conversations).post(conversations::create_conversation),
        )
        .route(
            "/conversations/{conversation_id}",
            get(conversations::get_conversation)
                .patch(conversations::update_conversation)
                .delete(conversations::delete_conversation),
        )
        .route(
            "/conversations/{conversation_id}/members",
            get(conversations::list_members).post(conversations::add_members),
        )
        .route(
            "/conversations/{conversation_id}/members/{user_id}",
            delete(conversations::remove_member).patch(conversations::update_member_role),
        )
        .route(
            "/conversations/{conversation_id}/invites",
            get(invites::list_invites).post(invites::create_invite),
        )
        .route(
            "/conversations/{conversation_id}/invites/{invite_id}",
            delete(invites::revoke_invite),
        )
        .route("/invites/{code}", post(invites::join_invite))
        .route(
            "/conversations/{conversation_id}/preferences",
            patch(conversations::update_preferences),
        )
        .route(
            "/conversations/{conversation_id}/messages",
            get(messages::list_messages).post(messages::send_message),
        )
        .route(
            "/conversations/{conversation_id}/read",
            post(messages::mark_read),
        )
        .route(
            "/conversations/{conversation_id}/pinned",
            get(messages::pinned_messages),
        )
        .route(
            "/conversations/{conversation_id}/media",
            get(messages::conversation_media),
        )
        .route(
            "/messages/{message_id}",
            get(messages::get_message)
                .patch(messages::edit_message)
                .delete(messages::delete_message),
        )
        .route(
            "/messages/{message_id}/reactions",
            post(messages::toggle_reaction).delete(messages::remove_reaction),
        )
        .route(
            "/messages/{message_id}/thread",
            get(messages::thread_messages),
        )
        .route("/messages/{message_id}/pin", post(messages::pin_message))
        .route(
            "/messages/{message_id}/forward",
            post(messages::forward_message),
        )
        .route("/attachments/upload", post(attachments::upload_attachment))
        .route(
            "/attachments/{attachment_id}",
            get(attachments::download_attachment).delete(attachments::delete_attachment),
        )
        .route("/notifications", get(notifications::list_notifications))
        .route(
            "/notifications/unread-count",
            get(notifications::unread_count),
        )
        .route(
            "/notifications/{notification_id}/read",
            post(notifications::mark_read),
        )
        .route(
            "/notifications/read-all",
            post(notifications::mark_all_read),
        )
        .route("/search/messages", get(search::search_messages))
        .route("/search/users", get(search::search_users))
        .route("/reports", post(reports::create_report))
        .route("/admin/stats", get(admin::stats))
        .route("/admin/announcements", post(admin::announce))
        .route("/admin/users", get(admin::list_users))
        .route(
            "/admin/users/{user_id}/active",
            patch(admin::set_user_active),
        )
        .route("/admin/audit-logs", get(admin::audit_logs))
        .route(
            "/admin/reports",
            get(reports::list_reports),
        )
        .route(
            "/admin/reports/{report_id}",
            patch(reports::update_report),
        )
        .route(
            "/admin/settings",
            get(platform::get_settings).patch(platform::update_settings),
        )
        .route_layer(middleware::from_fn_with_state(
            state.clone(),
            auth::require_auth,
        ));

    let api = Router::new()
        .route("/health", get(health))
        .route("/config", get(platform::public_settings))
        .route("/ws", get(websocket::ws_handler))
        .merge(auth_routes)
        .merge(protected);

    Router::new()
        .route("/metrics", get(metrics))
        .nest("/api/v1", api)
        .layer(DefaultBodyLimit::max(
            state.config.max_upload_bytes + 1_048_576,
        ))
        .layer(cors)
        .layer(TraceLayer::new_for_http())
        .layer(SetResponseHeaderLayer::overriding(
            HeaderName::from_static("x-content-type-options"),
            HeaderValue::from_static("nosniff"),
        ))
        .layer(SetResponseHeaderLayer::overriding(
            HeaderName::from_static("x-frame-options"),
            HeaderValue::from_static("DENY"),
        ))
        .layer(SetResponseHeaderLayer::overriding(
            header::REFERRER_POLICY,
            HeaderValue::from_static("no-referrer"),
        ))
        .layer(SetResponseHeaderLayer::overriding(
            HeaderName::from_static("permissions-policy"),
            HeaderValue::from_static("camera=(), microphone=(), geolocation=()"),
        ))
        .with_state(state)
}

async fn health() -> Json<serde_json::Value> {
    Json(json!({
        "status": "ok",
        "service": "winchat",
        "version": env!("CARGO_PKG_VERSION"),
    }))
}

async fn metrics(State(state): State<AppState>) -> impl IntoResponse {
    let online_users = state.presence.online_users().await.len();
    let db_up = sqlx::query_scalar::<_, i32>("SELECT 1")
        .fetch_one(&state.db)
        .await
        .is_ok();
    let (users, conversations, messages) = if db_up {
        sqlx::query_as::<_, (i64, i64, i64)>(
            r#"
            SELECT
                (SELECT count(*) FROM users WHERE deleted_at IS NULL),
                (SELECT count(*) FROM conversations),
                (SELECT count(*) FROM messages)
            "#,
        )
        .fetch_one(&state.db)
        .await
        .unwrap_or((0, 0, 0))
    } else {
        (0, 0, 0)
    };

    let body = format!(
        r#"# HELP winchat_up Whether the WinChat API process is running.
# TYPE winchat_up gauge
winchat_up 1
# HELP winchat_db_up Whether PostgreSQL answered a health query.
# TYPE winchat_db_up gauge
winchat_db_up {}
# HELP winchat_online_users Users with at least one active WebSocket connection.
# TYPE winchat_online_users gauge
winchat_online_users {}
# HELP winchat_users_total Active, non-deleted user accounts.
# TYPE winchat_users_total gauge
winchat_users_total {}
# HELP winchat_conversations_total Stored conversations.
# TYPE winchat_conversations_total gauge
winchat_conversations_total {}
# HELP winchat_messages_total Stored messages.
# TYPE winchat_messages_total gauge
winchat_messages_total {}
# HELP winchat_build_info Build metadata.
# TYPE winchat_build_info gauge
winchat_build_info{{version="{}"}} 1
"#,
        if db_up { 1 } else { 0 },
        online_users,
        users,
        conversations,
        messages,
        env!("CARGO_PKG_VERSION"),
    );

    (
        [(
            header::CONTENT_TYPE,
            "text/plain; version=0.0.4; charset=utf-8",
        )],
        body,
    )
}
