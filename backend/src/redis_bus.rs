use std::time::Duration;

use futures_util::StreamExt;
use redis::{aio::ConnectionManager, AsyncCommands, Client};
use tokio::sync::{broadcast, mpsc};

use crate::{
    config::Config,
    error::{AppError, AppResult},
    state::EventEnvelope,
};

#[derive(Clone)]
pub struct RedisBus {
    manager: ConnectionManager,
    outgoing: mpsc::UnboundedSender<EventEnvelope>,
}

impl RedisBus {
    pub async fn connect(
        config: &Config,
        local_events: broadcast::Sender<EventEnvelope>,
    ) -> AppResult<Option<Self>> {
        let Some(url) = config.redis_url.as_deref() else {
            return Ok(None);
        };

        let client = Client::open(url).map_err(|error| {
            tracing::error!(error = %error, "invalid REDIS_URL");
            AppError::Internal("Redis is misconfigured".to_string())
        })?;
        let manager = client.get_connection_manager().await.map_err(|error| {
            tracing::error!(error = %error, "could not connect to Redis");
            AppError::Internal("Could not connect to Redis".to_string())
        })?;

        let channel = config.redis_channel.clone();
        let (outgoing, mut outgoing_rx) = mpsc::unbounded_channel::<EventEnvelope>();
        let mut publisher = manager.clone();
        let publish_channel = channel.clone();
        tokio::spawn(async move {
            while let Some(envelope) = outgoing_rx.recv().await {
                let payload = match serde_json::to_string(&envelope) {
                    Ok(payload) => payload,
                    Err(error) => {
                        tracing::warn!(error = %error, "could not serialize Redis event");
                        continue;
                    }
                };
                let result: redis::RedisResult<i64> = publisher
                    .publish(&publish_channel, payload)
                    .await;
                if let Err(error) = result {
                    tracing::warn!(error = %error, "could not publish Redis event");
                }
            }
        });

        let subscriber_client = client.clone();
        let subscriber_channel = channel.clone();
        let subscriber_events = local_events.clone();
        tokio::spawn(async move {
            loop {
                let mut pubsub = match subscriber_client.get_async_pubsub().await {
                    Ok(pubsub) => pubsub,
                    Err(error) => {
                        tracing::warn!(error = %error, "Redis subscriber unavailable, retrying");
                        tokio::time::sleep(Duration::from_secs(2)).await;
                        continue;
                    }
                };
                if let Err(error) = pubsub.subscribe(&subscriber_channel).await {
                    tracing::warn!(error = %error, "could not subscribe to Redis channel");
                    tokio::time::sleep(Duration::from_secs(2)).await;
                    continue;
                }

                let mut messages = pubsub.on_message();
                while let Some(message) = messages.next().await {
                    match message.get_payload::<String>() {
                        Ok(payload) => match serde_json::from_str::<EventEnvelope>(&payload) {
                            Ok(envelope) => {
                                let _ = subscriber_events.send(envelope);
                            }
                            Err(error) => {
                                tracing::warn!(error = %error, "ignored invalid Redis event");
                            }
                        },
                        Err(error) => {
                            tracing::warn!(error = %error, "could not read Redis event");
                        }
                    }
                }
                tracing::warn!("Redis subscriber disconnected, reconnecting");
                tokio::time::sleep(Duration::from_secs(2)).await;
            }
        });

        tracing::info!(channel = %channel, "Redis realtime bridge enabled");
        Ok(Some(Self { manager, outgoing }))
    }

    pub fn manager(&self) -> ConnectionManager {
        self.manager.clone()
    }

    pub fn publish(&self, envelope: EventEnvelope) {
        if self.outgoing.send(envelope).is_err() {
            tracing::warn!("Redis publish queue is closed");
        }
    }
}
