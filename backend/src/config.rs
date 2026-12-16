use std::env;

#[derive(Clone, Debug)]
pub struct Config {
    pub database_url: String,
    pub jwt_secret: String,
    pub access_token_ttl_minutes: i64,
    pub refresh_token_ttl_days: i64,
    pub host: String,
    pub port: u16,
    pub cors_origin: String,
    pub public_base_url: String,
    pub upload_dir: String,
    pub max_upload_bytes: usize,
    pub expose_dev_tokens: bool,
    pub app_url: String,
    pub redis_url: Option<String>,
    pub redis_channel: String,
    pub s3_bucket: Option<String>,
    pub s3_region: String,
    pub s3_endpoint: Option<String>,
    pub s3_access_key_id: Option<String>,
    pub s3_secret_access_key: Option<String>,
    pub s3_prefix: String,
    pub s3_path_style: bool,
    pub smtp_url: Option<String>,
    pub mail_from: String,
}

impl Config {
    pub fn from_env() -> Self {
        let jwt_secret = env::var("JWT_SECRET").unwrap_or_else(|_| {
            tracing::warn!("JWT_SECRET is not set, using an insecure development secret");
            "winchat-development-secret-change-me".to_string()
        });

        Self {
            database_url: env::var("DATABASE_URL").unwrap_or_else(|_| {
                "postgres://winchat:winchat@localhost:5432/winchat".to_string()
            }),
            jwt_secret,
            access_token_ttl_minutes: env_int("ACCESS_TOKEN_TTL_MINUTES", 30),
            refresh_token_ttl_days: env_int("REFRESH_TOKEN_TTL_DAYS", 30),
            host: env::var("HOST").unwrap_or_else(|_| "0.0.0.0".to_string()),
            port: env_int("PORT", 8080) as u16,
            cors_origin: env::var("CORS_ORIGIN")
                .unwrap_or_else(|_| "http://localhost:5173".to_string()),
            public_base_url: env::var("PUBLIC_BASE_URL")
                .unwrap_or_else(|_| "http://localhost:8080".to_string()),
            upload_dir: env::var("UPLOAD_DIR").unwrap_or_else(|_| "./uploads".to_string()),
            max_upload_bytes: env_int("MAX_UPLOAD_BYTES", 26_214_400) as usize,
            expose_dev_tokens: env_bool("EXPOSE_DEV_TOKENS", true),
            app_url: env_opt("APP_URL").unwrap_or_else(|| "http://localhost:5173".to_string()),
            redis_url: env_opt("REDIS_URL"),
            redis_channel: env::var("REDIS_CHANNEL")
                .unwrap_or_else(|_| "winchat:events".to_string()),
            s3_bucket: env_opt("S3_BUCKET"),
            s3_region: env::var("S3_REGION").unwrap_or_else(|_| "us-east-1".to_string()),
            s3_endpoint: env_opt("S3_ENDPOINT"),
            s3_access_key_id: env_opt("S3_ACCESS_KEY_ID"),
            s3_secret_access_key: env_opt("S3_SECRET_ACCESS_KEY"),
            s3_prefix: env::var("S3_PREFIX").unwrap_or_else(|_| "attachments".to_string()),
            s3_path_style: env_bool("S3_PATH_STYLE", true),
            smtp_url: env_opt("SMTP_URL"),
            mail_from: env::var("MAIL_FROM")
                .unwrap_or_else(|_| "WinChat <no-reply@localhost>".to_string()),
        }
    }
}

fn env_int(key: &str, fallback: i64) -> i64 {
    env::var(key)
        .ok()
        .and_then(|value| value.parse::<i64>().ok())
        .unwrap_or(fallback)
}

fn env_opt(key: &str) -> Option<String> {
    env::var(key)
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
}

fn env_bool(key: &str, fallback: bool) -> bool {
    env::var(key)
        .ok()
        .map(|value| matches!(value.as_str(), "1" | "true" | "TRUE" | "yes"))
        .unwrap_or(fallback)
}
