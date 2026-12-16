use std::path::PathBuf;

use s3::{creds::Credentials, Bucket, Region};

use crate::{
    config::Config,
    error::{AppError, AppResult},
};

#[derive(Debug)]
pub enum Storage {
    Local {
        upload_dir: PathBuf,
    },
    S3 {
        bucket: Box<Bucket>,
        prefix: String,
    },
}

impl Storage {
    pub async fn from_config(config: &Config) -> AppResult<Self> {
        let Some(bucket_name) = config.s3_bucket.as_deref() else {
            let upload_dir = PathBuf::from(&config.upload_dir);
            tokio::fs::create_dir_all(&upload_dir).await?;
            return Ok(Self::Local { upload_dir });
        };

        let region = if let Some(endpoint) = config.s3_endpoint.as_deref() {
            Region::Custom {
                region: config.s3_region.clone(),
                endpoint: endpoint.to_string(),
            }
        } else {
            config.s3_region.parse().map_err(|error| {
                tracing::error!(error = %error, "invalid S3 region");
                AppError::Internal("Object storage is misconfigured".to_string())
            })?
        };

        let credentials = Credentials::new(
            config.s3_access_key_id.as_deref(),
            config.s3_secret_access_key.as_deref(),
            None,
            None,
            None,
        )
        .map_err(|error| {
            tracing::error!(error = %error, "could not load S3 credentials");
            AppError::Internal("Object storage is misconfigured".to_string())
        })?;

        let mut bucket = Bucket::new(bucket_name, region, credentials).map_err(|error| {
            tracing::error!(error = %error, "could not create S3 bucket client");
            AppError::Internal("Object storage is misconfigured".to_string())
        })?;
        if config.s3_path_style {
            bucket = bucket.with_path_style();
        }

        tracing::info!(bucket = %bucket_name, "using S3 attachment storage");
        Ok(Self::S3 {
            bucket,
            prefix: config.s3_prefix.trim_matches('/').to_string(),
        })
    }

    pub async fn put(&self, key: &str, bytes: &[u8], content_type: &str) -> AppResult<()> {
        match self {
            Self::Local { upload_dir } => {
                tokio::fs::write(upload_dir.join(key), bytes).await?;
                Ok(())
            }
            Self::S3 { bucket, prefix } => {
                let response = bucket
                    .put_object_with_content_type(self.full_key(prefix, key), bytes, content_type)
                    .await
                    .map_err(storage_error)?;
                ensure_success(response.status_code())
            }
        }
    }

    pub async fn get(&self, key: &str) -> AppResult<Vec<u8>> {
        match self {
            Self::Local { upload_dir } => {
                let path = upload_dir.join(key);
                let bytes = tokio::fs::read(path).await.map_err(|error| {
                    if error.kind() == std::io::ErrorKind::NotFound {
                        AppError::NotFound("File is no longer available".to_string())
                    } else {
                        AppError::from(error)
                    }
                })?;
                Ok(bytes)
            }
            Self::S3 { bucket, prefix } => {
                let response = bucket
                    .get_object(self.full_key(prefix, key))
                    .await
                    .map_err(storage_error)?;
                ensure_success(response.status_code())?;
                Ok(response.to_vec())
            }
        }
    }

    pub async fn copy(&self, source_key: &str, target_key: &str, content_type: &str) -> AppResult<()> {
        let bytes = self.get(source_key).await.map_err(|error| match error {
            AppError::NotFound(_) => {
                AppError::NotFound("A forwarded file is no longer available".to_string())
            }
            other => other,
        })?;
        self.put(target_key, &bytes, content_type).await
    }

    pub async fn delete(&self, key: &str) -> AppResult<()> {
        match self {
            Self::Local { upload_dir } => {
                match tokio::fs::remove_file(upload_dir.join(key)).await {
                    Ok(()) => Ok(()),
                    Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
                    Err(error) => Err(AppError::from(error)),
                }
            }
            Self::S3 { bucket, prefix } => {
                let response = bucket
                    .delete_object(self.full_key(prefix, key))
                    .await
                    .map_err(storage_error)?;
                if response.status_code() == 404 {
                    return Ok(());
                }
                ensure_success(response.status_code())
            }
        }
    }

    fn full_key(&self, prefix: &str, key: &str) -> String {
        if prefix.is_empty() {
            key.to_string()
        } else {
            format!("{prefix}/{}", key.trim_start_matches('/'))
        }
    }
}

fn ensure_success(status: u16) -> AppResult<()> {
    if (200..300).contains(&status) {
        Ok(())
    } else {
        tracing::error!(status, "object storage request failed");
        Err(AppError::Internal(
            "Object storage request failed".to_string(),
        ))
    }
}

fn storage_error(error: s3::error::S3Error) -> AppError {
    if let s3::error::S3Error::HttpFailWithBody(status, _) = &error {
        if *status == 404 {
            return AppError::NotFound("File is no longer available".to_string());
        }
    }
    tracing::error!(error = %error, "object storage request failed");
    AppError::Internal("Object storage request failed".to_string())
}
