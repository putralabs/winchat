use rand::{distributions::Alphanumeric, Rng};
use sha2::{Digest, Sha256};

use crate::error::{AppError, AppResult};

pub fn normalize_email(value: &str) -> String {
    value.trim().to_lowercase()
}

pub fn normalize_username(value: &str) -> String {
    value.trim().trim_start_matches('@').to_lowercase()
}

pub fn is_valid_email(value: &str) -> bool {
    let parts: Vec<&str> = value.split('@').collect();
    parts.len() == 2
        && !parts[0].is_empty()
        && parts[1].contains('.')
        && parts[1].len() >= 3
        && !value.contains(char::is_whitespace)
}

pub fn is_valid_username(value: &str) -> bool {
    let len = value.chars().count();
    (3..=24).contains(&len)
        && value.chars().all(|character| {
            character.is_ascii_lowercase() || character.is_ascii_digit() || character == '_'
        })
}

pub fn validate_password(password: &str) -> AppResult<()> {
    if password.len() < 8 {
        return Err(AppError::Validation(
            "Password must be at least 8 characters".to_string(),
        ));
    }
    if password.len() > 128 {
        return Err(AppError::Validation(
            "Password must be 128 characters or fewer".to_string(),
        ));
    }
    Ok(())
}

pub fn clean_text(value: &str, max_chars: usize) -> String {
    value.trim().chars().take(max_chars).collect()
}

pub fn like_pattern(query: &str) -> String {
    let escaped = query
        .trim()
        .replace('\\', "\\\\")
        .replace('%', "\\%")
        .replace('_', "\\_");
    format!("%{escaped}%")
}

pub fn random_token(length: usize) -> String {
    rand::thread_rng()
        .sample_iter(&Alphanumeric)
        .take(length)
        .map(char::from)
        .collect()
}

pub fn hash_token(token: &str) -> String {
    let digest = Sha256::digest(token.as_bytes());
    hex::encode(digest)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn username_rules() {
        assert!(is_valid_username("putra_01"));
        assert!(!is_valid_username("ab"));
        assert!(!is_valid_username("Putra"));
        assert!(!is_valid_username("putra-01"));
    }

    #[test]
    fn token_hashing_is_stable() {
        assert_eq!(hash_token("abc"), hash_token("abc"));
        assert_ne!(hash_token("abc"), hash_token("abd"));
    }

    #[test]
    fn email_rules() {
        assert!(is_valid_email("maya@example.com"));
        assert!(!is_valid_email("maya@example"));
        assert!(!is_valid_email("maya example@test.com"));
        assert!(!is_valid_email("maya@@example.com"));
    }

    #[test]
    fn password_length_rules() {
        assert!(validate_password("short").is_err());
        assert!(validate_password("long-enough").is_ok());
        assert!(validate_password(&"x".repeat(129)).is_err());
    }

    #[test]
    fn text_is_trimmed_and_truncated() {
        assert_eq!(clean_text("  hello  ", 10), "hello");
        assert_eq!(clean_text("abcdef", 3), "abc");
    }

    #[test]
    fn like_pattern_escapes_sql_wildcards() {
        assert_eq!(like_pattern("100%_done"), "%100\\%\\_done%");
    }
}
