use std::{
    collections::{HashMap, HashSet},
    sync::Arc,
};
use std::time::{Duration, Instant};

use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        Query, State,
    },
    response::Response,
};
use chrono::Utc;
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::{json, Value};
use tokio::sync::{broadcast, mpsc, RwLock};
use uuid::Uuid;

use crate::{
    auth::{decode_access_token, ensure_active_session, AuthUser},
    error::{AppError, AppResult},
    messages::{
        build_messages, delete_message_internal, edit_message_internal, send_message_internal,
        toggle_reaction_internal, SendMessageRequest,
    },
    models::{MessageRow, UserRow},
    permissions::require_member,
    privacy,
    state::{AppState, EventEnvelope},
    users::load_current_user,
};

#[derive(Debug, Deserialize)]
pub struct WsQuery {
    pub token: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ClientEvent {
    event: String,
    #[serde(default)]
    version: Option<u8>,
    #[serde(default)]
    data: Value,
}

pub async fn ws_handler(
    State(state): State<AppState>,
    Query(query): Query<WsQuery>,
    websocket: WebSocketUpgrade,
) -> AppResult<Response> {
    let token = query.token.ok_or(AppError::Unauthorized)?;
    let auth = decode_access_token(&state.config.jwt_secret, &token)?;
    ensure_active_session(&state, &auth).await?;
    let user = load_current_user(&state, auth.id).await?;
    if !user.is_active {
        return Err(AppError::Forbidden(
            "This account has been suspended".to_string(),
        ));
    }

    Ok(websocket.on_upgrade(move |socket| handle_socket(socket, state, auth, user)))
}

async fn handle_socket(socket: WebSocket, state: AppState, auth: AuthUser, user: UserRow) {
    let conversation_ids: Vec<(Uuid,)> =
        sqlx::query_as("SELECT conversation_id FROM conversation_members WHERE user_id = $1")
            .bind(auth.id)
            .fetch_all(&state.db)
            .await
            .unwrap_or_default();

    let memberships = Arc::new(RwLock::new(
        conversation_ids
            .into_iter()
            .map(|(id,)| id)
            .collect::<HashSet<Uuid>>(),
    ));
    let known_online_ids = state.presence.online_users().await;
    let display_name = user.display_name.clone();
    let presence_rows = if known_online_ids.is_empty() {
        Vec::new()
    } else {
        sqlx::query_as::<_, (Uuid, String, Value, Value)>(
            "SELECT id, presence_state, settings, privacy FROM users WHERE id = ANY($1)",
        )
        .bind(&known_online_ids)
        .fetch_all(&state.db)
        .await
        .unwrap_or_default()
    };
    let presence_rows: Vec<(Uuid, String)> = presence_rows
        .into_iter()
        .filter(|(_, _, settings, privacy)| privacy::online_visible(settings, privacy))
        .map(|(id, presence, _, _)| (id, presence))
        .collect();
    let online_ids: Vec<Uuid> = presence_rows.iter().map(|(id, _)| *id).collect();
    let became_online = state.presence.connect(auth.id).await;

    let delivered_rows = sqlx::query_as::<_, (Uuid, Uuid, chrono::DateTime<Utc>)>(
        r#"
        WITH inserted AS (
            INSERT INTO message_deliveries (message_id, user_id)
            SELECT m.id, $1
            FROM messages m
            JOIN conversation_members cm
              ON cm.conversation_id = m.conversation_id AND cm.user_id = $1
            WHERE m.sender_id <> $1
              AND m.message_type <> 'system'
            ON CONFLICT (message_id, user_id) DO NOTHING
            RETURNING message_id, delivered_at
        )
        SELECT i.message_id, m.conversation_id, i.delivered_at
        FROM inserted i
        JOIN messages m ON m.id = i.message_id
        "#,
    )
    .bind(auth.id)
    .fetch_all(&state.db)
    .await
    .unwrap_or_default();

    for (message_id, conversation_id, delivered_at) in delivered_rows {
        state.publish(EventEnvelope::new(
            "message.delivered",
            json!({
                "message_id": message_id,
                "conversation_id": conversation_id,
                "delivered_at": delivered_at,
            }),
        ));
    }

    let (direct_tx, mut direct_rx) = mpsc::channel::<Message>(256);
    let (close_tx, mut close_rx) = mpsc::channel::<()>(1);
    let mut broadcast_rx = state.events.subscribe();
    let (mut sink, mut stream) = socket.split();
    let writer_memberships = memberships.clone();
    let writer_user_id = auth.id;
    let writer_session_id = auth.session_id;

    let ready = json!({
        "event": "ready",
        "version": 1,
        "data": {
            "user_id": auth.id,
            "online_user_ids": online_ids,
            "presence_states": presence_rows
                .into_iter()
                .map(|(user_id, presence)| json!({ "user_id": user_id, "presence": presence }))
                .collect::<Vec<_>>(),
            "server_time": Utc::now(),
        }
    });
    let _ = direct_tx.try_send(Message::Text(ready.to_string().into()));

    if became_online && privacy::online_visible(&user.settings, &user.privacy) {
        let mut payload = json!({
            "user_id": auth.id,
            "presence": user.presence_state,
            "custom_status": user.custom_status,
        });
        if privacy::last_seen_visible(&user.settings, &user.privacy) {
            payload["last_seen_at"] = json!(Utc::now());
        }
        state.publish(EventEnvelope::new("presence.updated", payload));
    }

    let writer = tokio::spawn(async move {
        loop {
            tokio::select! {
                direct = direct_rx.recv() => {
                    match direct {
                        Some(message) => {
                            if sink.send(message).await.is_err() {
                                break;
                            }
                        }
                        None => break,
                    }
                }
                event = broadcast_rx.recv() => {
                    match event {
                        Ok(envelope) => {
                            if envelope.event == "session.revoked"
                                || envelope.event == "account.suspended"
                            {
                                let target_user = envelope
                                    .data
                                    .get("user_id")
                                    .and_then(Value::as_str)
                                    .and_then(|value| Uuid::parse_str(value).ok());
                                if target_user == Some(writer_user_id) {
                                    let all = envelope
                                        .data
                                        .get("all")
                                        .and_then(Value::as_bool)
                                        .unwrap_or(false);
                                    let target_session = envelope
                                        .data
                                        .get("session_id")
                                        .and_then(Value::as_str)
                                        .and_then(|value| Uuid::parse_str(value).ok());
                                    if all
                                        || envelope.event == "account.suspended"
                                        || target_session == Some(writer_session_id)
                                    {
                                        let _ = close_tx.send(()).await;
                                        break;
                                    }
                                }
                                continue;
                            }

                            if envelope.event == "membership.revoked" {
                                let target_user = envelope
                                    .data
                                    .get("user_id")
                                    .and_then(Value::as_str)
                                    .and_then(|value| Uuid::parse_str(value).ok());
                                if target_user == Some(writer_user_id) {
                                    if let Some(conversation_id) = envelope
                                        .data
                                        .get("conversation_id")
                                        .and_then(Value::as_str)
                                        .and_then(|value| Uuid::parse_str(value).ok())
                                    {
                                        writer_memberships.write().await.remove(&conversation_id);
                                    }
                                }
                                continue;
                            }

                            if envelope.event == "membership.granted" {
                                let granted = envelope
                                    .data
                                    .get("user_ids")
                                    .and_then(Value::as_array)
                                    .map(|ids| {
                                        ids.iter().any(|value| {
                                            value
                                                .as_str()
                                                .and_then(|raw| Uuid::parse_str(raw).ok())
                                                == Some(writer_user_id)
                                        })
                                    })
                                    .unwrap_or(false);
                                if granted {
                                    if let Some(conversation_id) = envelope
                                        .data
                                        .get("conversation_id")
                                        .and_then(Value::as_str)
                                        .and_then(|value| Uuid::parse_str(value).ok())
                                    {
                                        writer_memberships.write().await.insert(conversation_id);
                                    }
                                }
                                continue;
                            }

                            if envelope.event == "notification.new" {
                                let target_user = envelope
                                    .data
                                    .get("user_id")
                                    .and_then(Value::as_str)
                                    .and_then(|value| Uuid::parse_str(value).ok());
                                if target_user != Some(writer_user_id) {
                                    continue;
                                }
                            }

                            let allowed = if envelope.event == "notification.new" {
                                true
                            } else {
                                let memberships = writer_memberships.read().await;
                                should_deliver(&envelope, &memberships)
                            };
                            if !allowed {
                                continue;
                            }
                            let Ok(text) = serde_json::to_string(&envelope) else {
                                continue;
                            };
                            if sink.send(Message::Text(text.into())).await.is_err() {
                                break;
                            }
                        }
                        Err(broadcast::error::RecvError::Lagged(_)) => continue,
                        Err(broadcast::error::RecvError::Closed) => break,
                    }
                }
            }
        }
    });

    let mut last_typing: HashMap<Uuid, Instant> = HashMap::new();
    let mut heartbeat = tokio::time::interval(Duration::from_secs(25));
    let mut last_activity = Instant::now();

    loop {
        let message = tokio::select! {
            _ = close_rx.recv() => break,
            _ = heartbeat.tick() => {
                if last_activity.elapsed() > Duration::from_secs(75) {
                    break;
                }
                state.presence.refresh(auth.id).await;
                if direct_tx.send(Message::Ping(Vec::new().into())).await.is_err() {
                    break;
                }
                continue;
            }
            next = stream.next() => {
                let Some(Ok(message)) = next else { break; };
                last_activity = Instant::now();
                message
            }
        };

        match message {
            Message::Text(text) => {
                let parsed = serde_json::from_str::<ClientEvent>(text.as_str());
                let Ok(event) = parsed else {
                    let _ = direct_tx
                        .send(error_message(
                            "invalid_event",
                            "Event payload is not valid JSON",
                        ))
                        .await;
                    continue;
                };

                if event.version != Some(1) {
                    let _ = direct_tx
                        .send(error_message(
                            "unsupported_version",
                            "Client events must use protocol version 1",
                        ))
                        .await;
                    continue;
                }

                match event.event.as_str() {
                    "ping" => {
                        let _ = direct_tx
                            .send(Message::Text(
                                json!({ "event": "pong", "version": 1, "data": { "time": Utc::now() } })
                                    .to_string()
                                    .into(),
                            ))
                            .await;
                    }
                    "sync" => {
                        const SYNC_PER_CONVERSATION: usize = 100;
                        const SYNC_MAX_CONVERSATIONS: usize = 50;
                        let mut specs: Vec<(Uuid, i64)> = Vec::new();
                        let mut seen = HashSet::new();
                        if let Some(cursors) = event.data.get("cursors").and_then(Value::as_array) {
                            for item in cursors.iter().take(SYNC_MAX_CONVERSATIONS) {
                                let Some(conversation_id) = item
                                    .get("conversation_id")
                                    .and_then(Value::as_str)
                                    .and_then(|value| Uuid::parse_str(value).ok())
                                else {
                                    continue;
                                };
                                if !seen.insert(conversation_id) {
                                    continue;
                                }
                                let last_sequence = item
                                    .get("last_sequence")
                                    .and_then(Value::as_i64)
                                    .unwrap_or(0)
                                    .max(0);
                                if require_member(&state.db, conversation_id, auth.id)
                                    .await
                                    .is_ok()
                                {
                                    specs.push((conversation_id, last_sequence));
                                }
                            }
                        }

                        let mut all_rows: Vec<MessageRow> = Vec::new();
                        let mut meta: Vec<(Uuid, i64, bool)> = Vec::new();
                        for (conversation_id, last_sequence) in &specs {
                            let latest: Option<i64> = sqlx::query_scalar(
                                "SELECT MAX(sequence_number) FROM messages WHERE conversation_id = $1",
                            )
                            .bind(conversation_id)
                            .fetch_one(&state.db)
                            .await
                            .unwrap_or(None);
                            let mut rows = sqlx::query_as::<_, MessageRow>(
                                r#"
                                SELECT * FROM messages
                                WHERE conversation_id = $1 AND sequence_number > $2
                                ORDER BY sequence_number ASC
                                LIMIT $3
                                "#,
                            )
                            .bind(conversation_id)
                            .bind(last_sequence)
                            .bind((SYNC_PER_CONVERSATION + 1) as i64)
                            .fetch_all(&state.db)
                            .await
                            .unwrap_or_default();
                            let truncated = rows.len() > SYNC_PER_CONVERSATION;
                            if truncated {
                                rows.truncate(SYNC_PER_CONVERSATION);
                            }
                            all_rows.extend(rows);
                            meta.push((
                                *conversation_id,
                                latest.unwrap_or(*last_sequence),
                                truncated,
                            ));
                        }

                        let messages = match build_messages(&state, auth.id, all_rows).await {
                            Ok(messages) => messages,
                            Err(error) => {
                                let _ = direct_tx
                                    .send(error_message("sync_failed", &error.to_string()))
                                    .await;
                                continue;
                            }
                        };
                        let mut grouped: HashMap<Uuid, Vec<Value>> = HashMap::new();
                        for message in messages {
                            grouped
                                .entry(message.conversation_id)
                                .or_default()
                                .push(json!(message));
                        }
                        let conversations = meta
                            .into_iter()
                            .map(|(conversation_id, latest_sequence, truncated)| {
                                json!({
                                    "conversation_id": conversation_id,
                                    "messages": grouped.remove(&conversation_id).unwrap_or_default(),
                                    "latest_sequence": latest_sequence,
                                    "truncated": truncated,
                                })
                            })
                            .collect::<Vec<_>>();
                        let _ = direct_tx
                            .send(Message::Text(
                                json!({
                                    "event": "sync.result",
                                    "version": 1,
                                    "data": {
                                        "available": true,
                                        "conversations": conversations,
                                        "server_time": Utc::now(),
                                    }
                                })
                                .to_string()
                                .into(),
                            ))
                            .await;
                    }
                    "message.send" => {
                        let conversation_id = event
                            .data
                            .get("conversation_id")
                            .and_then(Value::as_str)
                            .and_then(|value| Uuid::parse_str(value).ok());
                        let Some(conversation_id) = conversation_id else {
                            let _ = direct_tx
                                .send(error_message(
                                    "invalid_message",
                                    "conversation_id is required for message.send",
                                ))
                                .await;
                            continue;
                        };

                        match serde_json::from_value::<SendMessageRequest>(event.data) {
                            Ok(payload) => {
                                let client_id = payload.client_id.clone();
                                match send_message_internal(
                                    &state,
                                    auth.id,
                                    conversation_id,
                                    payload,
                                )
                                .await
                                {
                                    Ok(message) => {
                                        let ack = json!({
                                            "event": "message.ack",
                                            "version": 1,
                                            "data": {
                                                "client_id": client_id,
                                                "message": message,
                                            }
                                        });
                                        let _ = direct_tx
                                            .send(Message::Text(ack.to_string().into()))
                                            .await;
                                    }
                                    Err(error) => {
                                        let _ = direct_tx
                                            .send(error_message(
                                                "message_rejected",
                                                &error.to_string(),
                                            ))
                                            .await;
                                    }
                                }
                            }
                            Err(_) => {
                                let _ = direct_tx
                                    .send(error_message(
                                        "invalid_message",
                                        "Message payload is invalid",
                                    ))
                                    .await;
                            }
                        }
                    }
                    "typing.start" | "typing.stop" => {
                        let conversation_id = event
                            .data
                            .get("conversation_id")
                            .and_then(Value::as_str)
                            .and_then(|value| Uuid::parse_str(value).ok());
                        let Some(conversation_id) = conversation_id else {
                            continue;
                        };
                        if require_member(&state.db, conversation_id, auth.id)
                            .await
                            .is_err()
                        {
                            continue;
                        }

                        let typing = event.event == "typing.start";
                        if typing {
                            let now = Instant::now();
                            if last_typing
                                .get(&conversation_id)
                                .map(|last| now.duration_since(*last) < Duration::from_secs(2))
                                .unwrap_or(false)
                            {
                                continue;
                            }
                            last_typing.insert(conversation_id, now);
                        } else {
                            last_typing.remove(&conversation_id);
                        }

                        state.publish(EventEnvelope::new(
                            "typing.updated",
                            json!({
                                "conversation_id": conversation_id,
                                "user_id": auth.id,
                                "display_name": display_name,
                                "typing": typing,
                            }),
                        ));
                    }
                    "message.read" => {
                        let conversation_id = event
                            .data
                            .get("conversation_id")
                            .and_then(Value::as_str)
                            .and_then(|value| Uuid::parse_str(value).ok());
                        let sequence = event
                            .data
                            .get("sequence")
                            .and_then(Value::as_i64)
                            .unwrap_or(0);
                        let Some(conversation_id) = conversation_id else {
                            continue;
                        };
                        if require_member(&state.db, conversation_id, auth.id)
                            .await
                            .is_err()
                        {
                            continue;
                        }

                        let _ = sqlx::query(
                            "UPDATE conversation_members SET last_read_sequence = GREATEST(last_read_sequence, $1) WHERE conversation_id = $2 AND user_id = $3",
                        )
                        .bind(sequence)
                        .bind(conversation_id)
                        .bind(auth.id)
                        .execute(&state.db)
                        .await;

                        if sequence > 0 {
                            let _ = sqlx::query(
                                r#"
                                INSERT INTO message_deliveries (message_id, user_id)
                                SELECT id, $1 FROM messages
                                WHERE conversation_id = $2
                                  AND sequence_number <= $3
                                  AND sender_id <> $1
                                  AND message_type <> 'system'
                                ON CONFLICT DO NOTHING
                                "#,
                            )
                            .bind(auth.id)
                            .bind(conversation_id)
                            .bind(sequence)
                            .execute(&state.db)
                            .await;
                        }

                        let receipts: Option<(Value, Value)> =
                            sqlx::query_as("SELECT settings, privacy FROM users WHERE id = $1")
                                .bind(auth.id)
                                .fetch_optional(&state.db)
                                .await
                                .unwrap_or_default();
                        if sequence > 0
                            && receipts
                                .map(|(settings, privacy)| {
                                    privacy::read_receipts_enabled(&settings, &privacy)
                                })
                                .unwrap_or(false)
                        {
                            let _ = sqlx::query(
                                r#"
                                INSERT INTO message_reads (id, message_id, user_id)
                                SELECT gen_random_uuid(), id, $1 FROM messages
                                WHERE conversation_id = $2 AND sequence_number = $3
                                ON CONFLICT DO NOTHING
                                "#,
                            )
                            .bind(auth.id)
                            .bind(conversation_id)
                            .bind(sequence)
                            .execute(&state.db)
                            .await;

                            state.publish(EventEnvelope::new(
                                "message.read",
                                json!({
                                    "conversation_id": conversation_id,
                                    "user_id": auth.id,
                                    "sequence": sequence,
                                }),
                            ));
                        }
                    }
                    "message.edit" => {
                        let message_id = event
                            .data
                            .get("message_id")
                            .and_then(Value::as_str)
                            .and_then(|value| Uuid::parse_str(value).ok());
                        let content = event
                            .data
                            .get("content")
                            .and_then(Value::as_str)
                            .unwrap_or_default()
                            .to_string();
                        let Some(message_id) = message_id else {
                            let _ = direct_tx
                                .send(error_message(
                                    "invalid_message",
                                    "message_id is required for message.edit",
                                ))
                                .await;
                            continue;
                        };
                        if let Err(error) =
                            edit_message_internal(&state, auth.id, message_id, content).await
                        {
                            let _ = direct_tx
                                .send(error_message("message_rejected", &error.to_string()))
                                .await;
                        }
                    }
                    "message.delete" => {
                        let message_id = event
                            .data
                            .get("message_id")
                            .and_then(Value::as_str)
                            .and_then(|value| Uuid::parse_str(value).ok());
                        let Some(message_id) = message_id else {
                            let _ = direct_tx
                                .send(error_message(
                                    "invalid_message",
                                    "message_id is required for message.delete",
                                ))
                                .await;
                            continue;
                        };
                        if let Err(error) =
                            delete_message_internal(&state, auth.id, message_id).await
                        {
                            let _ = direct_tx
                                .send(error_message("message_rejected", &error.to_string()))
                                .await;
                        }
                    }
                    "message.react" => {
                        let message_id = event
                            .data
                            .get("message_id")
                            .and_then(Value::as_str)
                            .and_then(|value| Uuid::parse_str(value).ok());
                        let emoji = event
                            .data
                            .get("emoji")
                            .and_then(Value::as_str)
                            .unwrap_or_default()
                            .to_string();
                        let Some(message_id) = message_id else {
                            let _ = direct_tx
                                .send(error_message(
                                    "invalid_message",
                                    "message_id is required for message.react",
                                ))
                                .await;
                            continue;
                        };
                        if let Err(error) =
                            toggle_reaction_internal(&state, auth.id, message_id, emoji).await
                        {
                            let _ = direct_tx
                                .send(error_message("message_rejected", &error.to_string()))
                                .await;
                        }
                    }
                    "conversation.join" | "conversation.leave" => {
                        let conversation_id = event
                            .data
                            .get("conversation_id")
                            .and_then(Value::as_str)
                            .and_then(|value| Uuid::parse_str(value).ok());
                        let Some(conversation_id) = conversation_id else {
                            let _ = direct_tx
                                .send(error_message(
                                    "invalid_message",
                                    "conversation_id is required for conversation events",
                                ))
                                .await;
                            continue;
                        };
                        if event.event == "conversation.join" {
                            if require_member(&state.db, conversation_id, auth.id)
                                .await
                                .is_ok()
                            {
                                memberships.write().await.insert(conversation_id);
                            } else {
                                let _ = direct_tx
                                    .send(error_message(
                                        "forbidden",
                                        "You are not a member of this conversation",
                                    ))
                                    .await;
                            }
                        } else {
                            memberships.write().await.remove(&conversation_id);
                        }
                    }
                    "presence.update" => {
                        let custom_status = event
                            .data
                            .get("custom_status")
                            .and_then(Value::as_str)
                            .map(|value| value.chars().take(80).collect::<String>());
                        let presence = event
                            .data
                            .get("presence")
                            .and_then(Value::as_str)
                            .map(|value| value.trim().to_lowercase())
                            .filter(|value| matches!(value.as_str(), "online" | "away" | "dnd"))
                            .unwrap_or_else(|| "online".to_string());

                        let updated = sqlx::query_as::<_, (String, String, Value, Value)>(
                            "UPDATE users SET custom_status = COALESCE($1, custom_status), presence_state = $2, last_seen_at = now(), updated_at = now() WHERE id = $3 RETURNING custom_status, presence_state, settings, privacy",
                        )
                        .bind(custom_status)
                        .bind(&presence)
                        .bind(auth.id)
                        .fetch_optional(&state.db)
                        .await;

                        if let Ok(Some((custom_status, presence, settings, privacy_value))) = updated {
                            if privacy::online_visible(&settings, &privacy_value) {
                                let mut payload = json!({
                                    "user_id": auth.id,
                                    "presence": presence,
                                    "custom_status": custom_status,
                                });
                                if privacy::last_seen_visible(&settings, &privacy_value) {
                                    payload["last_seen_at"] = json!(Utc::now());
                                }
                                state.publish(EventEnvelope::new("presence.updated", payload));
                            }
                        }
                    }
                    other => {
                        let _ = direct_tx
                            .send(error_message(
                                "unsupported_event",
                                &format!("Event {other} is not supported on this socket"),
                            ))
                            .await;
                    }
                }
            }
            Message::Ping(payload) => {
                let _ = direct_tx.send(Message::Pong(payload)).await;
            }
            Message::Close(_) => break,
            _ => {}
        }
    }

    drop(direct_tx);
    let _ = writer.await;

    let now_offline = state.presence.disconnect(auth.id).await;
    let last_seen = Utc::now();
    let _ = sqlx::query("UPDATE users SET last_seen_at = $1 WHERE id = $2")
        .bind(last_seen)
        .bind(auth.id)
        .execute(&state.db)
        .await;

    if now_offline {
        let privacy_row: Option<(Value, Value)> =
            sqlx::query_as("SELECT settings, privacy FROM users WHERE id = $1")
                .bind(auth.id)
                .fetch_optional(&state.db)
                .await
                .unwrap_or_default();
        if let Some((settings, privacy_value)) = privacy_row {
            if privacy::online_visible(&settings, &privacy_value) {
                let mut payload = json!({
                    "user_id": auth.id,
                    "presence": "offline",
                });
                if privacy::last_seen_visible(&settings, &privacy_value) {
                    payload["last_seen_at"] = json!(last_seen);
                }
                state.publish(EventEnvelope::new("presence.updated", payload));
            }
        }
    }
}

fn should_deliver(envelope: &EventEnvelope, memberships: &HashSet<Uuid>) -> bool {
    let conversation_id = envelope
        .data
        .get("conversation_id")
        .and_then(Value::as_str)
        .and_then(|value| Uuid::parse_str(value).ok());

    match conversation_id {
        Some(id) => memberships.contains(&id),
        None => true,
    }
}

fn error_message(code: &str, message: &str) -> Message {
    Message::Text(
        json!({
            "event": "error",
            "version": 1,
            "data": { "code": code, "message": message }
        })
        .to_string()
        .into(),
    )
}
