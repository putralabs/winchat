use std::{
    collections::HashMap,
    net::IpAddr,
    sync::Arc,
    time::{Duration, Instant},
};

use axum::{
    extract::{ConnectInfo, Request, State},
    middleware::Next,
    response::Response,
};
use redis::{aio::ConnectionManager, AsyncCommands};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::PgPool;
use tokio::sync::{broadcast, Mutex};
use uuid::Uuid;

use crate::{
    config::Config,
    error::{AppError, AppResult},
    mailer::Mailer,
    redis_bus::RedisBus,
    storage::Storage,
};

#[derive(Clone)]
pub struct AppState {
    pub db: PgPool,
    pub config: Arc<Config>,
    pub events: broadcast::Sender<EventEnvelope>,
    pub presence: Arc<Presence>,
    pub limiter: Arc<RateLimiter>,
    pub storage: Arc<Storage>,
    pub mailer: Mailer,
    pub redis: Option<RedisBus>,
    pub started_at: Instant,
}

impl AppState {
    pub async fn connect(db: PgPool, config: Config) -> AppResult<Self> {
        let (events, _) = broadcast::channel(2048);
        let storage = Storage::from_config(&config).await?;
        let mailer = Mailer::from_config(&config)?;
        let redis = RedisBus::connect(&config, events.clone()).await?;
        let presence = Presence::new(redis.as_ref().map(RedisBus::manager));

        Ok(Self {
            db,
            config: Arc::new(config),
            events,
            presence: Arc::new(presence),
            limiter: Arc::new(RateLimiter::new(30, Duration::from_secs(60))),
            storage: Arc::new(storage),
            mailer,
            redis,
            started_at: Instant::now(),
        })
    }

    pub fn publish(&self, envelope: EventEnvelope) {
        let _ = self.events.send(envelope.clone());
        if let Some(redis) = self.redis.as_ref() {
            redis.publish(envelope);
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EventEnvelope {
    pub event: String,
    pub version: u8,
    pub data: Value,
}

impl EventEnvelope {
    pub fn new(event: impl Into<String>, data: Value) -> Self {
        Self {
            event: event.into(),
            version: 1,
            data,
        }
    }
}

const PRESENCE_TTL_SECONDS: i64 = 90;
const PRESENCE_ONLINE_KEY: &str = "winchat:presence:online";

pub struct Presence {
    connections: Mutex<HashMap<Uuid, usize>>,
    redis: Option<ConnectionManager>,
}

impl Presence {
    pub fn new(redis: Option<ConnectionManager>) -> Self {
        Self {
            connections: Mutex::new(HashMap::new()),
            redis,
        }
    }

    pub async fn connect(&self, user_id: Uuid) -> bool {
        let local_first = {
            let mut connections = self.connections.lock().await;
            let count = connections.entry(user_id).or_insert(0);
            *count += 1;
            *count == 1
        };

        let Some(mut redis) = self.redis.clone() else {
            return local_first;
        };
        match self.connect_redis(&mut redis, user_id).await {
            Ok(first) => first,
            Err(error) => {
                tracing::warn!(error = %error, "Redis presence connect failed");
                local_first
            }
        }
    }

    pub async fn disconnect(&self, user_id: Uuid) -> bool {
        let local_last = {
            let mut connections = self.connections.lock().await;
            if let Some(count) = connections.get_mut(&user_id) {
                if *count > 1 {
                    *count -= 1;
                    false
                } else {
                    connections.remove(&user_id);
                    true
                }
            } else {
                true
            }
        };

        let Some(mut redis) = self.redis.clone() else {
            return local_last;
        };
        match self.disconnect_redis(&mut redis, user_id).await {
            Ok(last) => last,
            Err(error) => {
                tracing::warn!(error = %error, "Redis presence disconnect failed");
                local_last
            }
        }
    }

    pub async fn refresh(&self, user_id: Uuid) {
        let Some(mut redis) = self.redis.clone() else {
            return;
        };
        if let Err(error) = self.refresh_redis(&mut redis, user_id).await {
            tracing::warn!(error = %error, "Redis presence refresh failed");
        }
    }

    pub async fn online_users(&self) -> Vec<Uuid> {
        if let Some(mut redis) = self.redis.clone() {
            match self.online_redis(&mut redis).await {
                Ok(users) => return users,
                Err(error) => {
                    tracing::warn!(error = %error, "Redis presence list failed");
                }
            }
        }
        self.connections.lock().await.keys().copied().collect()
    }

    pub async fn is_online(&self, user_id: Uuid) -> bool {
        if let Some(mut redis) = self.redis.clone() {
            match self.is_online_redis(&mut redis, user_id).await {
                Ok(online) => return online,
                Err(error) => {
                    tracing::warn!(error = %error, "Redis presence lookup failed");
                }
            }
        }
        self.connections.lock().await.contains_key(&user_id)
    }

    async fn connect_redis(
        &self,
        redis: &mut ConnectionManager,
        user_id: Uuid,
    ) -> redis::RedisResult<bool> {
        let key = presence_key(user_id);
        let count: i64 = redis.incr(&key, 1).await?;
        let _: bool = redis.expire(&key, PRESENCE_TTL_SECONDS).await?;
        let _: i64 = redis
            .zadd(
                PRESENCE_ONLINE_KEY,
                user_id.to_string(),
                presence_score(),
            )
            .await?;
        Ok(count == 1)
    }

    async fn disconnect_redis(
        &self,
        redis: &mut ConnectionManager,
        user_id: Uuid,
    ) -> redis::RedisResult<bool> {
        let key = presence_key(user_id);
        let count: i64 = redis.decr(&key, 1).await?;
        if count <= 0 {
            let _: i64 = redis.del(&key).await?;
            let _: i64 = redis.zrem(PRESENCE_ONLINE_KEY, user_id.to_string()).await?;
            return Ok(true);
        }
        let _: bool = redis.expire(&key, PRESENCE_TTL_SECONDS).await?;
        Ok(false)
    }

    async fn refresh_redis(
        &self,
        redis: &mut ConnectionManager,
        user_id: Uuid,
    ) -> redis::RedisResult<()> {
        let key = presence_key(user_id);
        let _: bool = redis.expire(&key, PRESENCE_TTL_SECONDS).await?;
        let _: i64 = redis
            .zadd(
                PRESENCE_ONLINE_KEY,
                user_id.to_string(),
                presence_score(),
            )
            .await?;
        Ok(())
    }

    async fn online_redis(&self, redis: &mut ConnectionManager) -> redis::RedisResult<Vec<Uuid>> {
        let now = unix_seconds();
        let _: i64 = redis::cmd("ZREMRANGEBYSCORE")
            .arg(PRESENCE_ONLINE_KEY)
            .arg("-inf")
            .arg(now)
            .query_async(redis)
            .await?;
        let members: Vec<String> = redis::cmd("ZRANGEBYSCORE")
            .arg(PRESENCE_ONLINE_KEY)
            .arg(now)
            .arg("+inf")
            .query_async(redis)
            .await?;
        Ok(members
            .into_iter()
            .filter_map(|value| Uuid::parse_str(&value).ok())
            .collect())
    }

    async fn is_online_redis(
        &self,
        redis: &mut ConnectionManager,
        user_id: Uuid,
    ) -> redis::RedisResult<bool> {
        let score: Option<f64> = redis::cmd("ZSCORE")
            .arg(PRESENCE_ONLINE_KEY)
            .arg(user_id.to_string())
            .query_async(redis)
            .await?;
        Ok(score
            .map(|value| value > unix_seconds() as f64)
            .unwrap_or(false))
    }
}

fn presence_key(user_id: Uuid) -> String {
    format!("winchat:presence:{user_id}")
}

fn unix_seconds() -> i64 {
    chrono::Utc::now().timestamp()
}

fn presence_score() -> i64 {
    unix_seconds() + PRESENCE_TTL_SECONDS
}

#[derive(Debug)]
pub struct RateLimiter {
    entries: Mutex<HashMap<IpAddr, (Instant, u32)>>,
    limit: u32,
    window: Duration,
}

impl RateLimiter {
    pub fn new(limit: u32, window: Duration) -> Self {
        Self {
            entries: Mutex::new(HashMap::new()),
            limit,
            window,
        }
    }

    pub async fn allow(&self, ip: IpAddr) -> bool {
        let mut entries = self.entries.lock().await;
        let now = Instant::now();
        let entry = entries.entry(ip).or_insert((now, 0));
        if now.duration_since(entry.0) > self.window {
            *entry = (now, 1);
            return true;
        }
        if entry.1 >= self.limit {
            return false;
        }
        entry.1 += 1;
        true
    }
}

pub async fn auth_rate_limit(
    State(state): State<AppState>,
    ConnectInfo(address): ConnectInfo<std::net::SocketAddr>,
    request: Request,
    next: Next,
) -> AppResult<Response> {
    if !state.limiter.allow(address.ip()).await {
        return Err(AppError::TooManyRequests(
            "Too many attempts. Wait a moment and try again.".to_string(),
        ));
    }
    Ok(next.run(request).await)
}
