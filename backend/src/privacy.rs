use chrono::{DateTime, Timelike, Utc};
use serde_json::Value;

fn privacy_object<'a>(settings: &'a Value, privacy: &'a Value) -> &'a Value {
    settings
        .get("privacy")
        .filter(|value| value.is_object())
        .unwrap_or(privacy)
}

pub fn flag(settings: &Value, privacy: &Value, key: &str) -> bool {
    privacy_object(settings, privacy)
        .get(key)
        .and_then(Value::as_bool)
        .unwrap_or(true)
}

pub fn online_visible(settings: &Value, privacy: &Value) -> bool {
    flag(settings, privacy, "online_visibility")
}

pub fn last_seen_visible(settings: &Value, privacy: &Value) -> bool {
    flag(settings, privacy, "last_seen_visibility")
}

pub fn read_receipts_enabled(settings: &Value, privacy: &Value) -> bool {
    flag(settings, privacy, "read_receipts")
}

pub fn profile_visibility<'a>(settings: &'a Value, privacy: &'a Value) -> &'a str {
    privacy_object(settings, privacy)
        .get("profile_visibility")
        .and_then(Value::as_str)
        .unwrap_or("everyone")
}

pub fn message_permission<'a>(settings: &'a Value, privacy: &'a Value) -> &'a str {
    privacy_object(settings, privacy)
        .get("message_permission")
        .and_then(Value::as_str)
        .unwrap_or("everyone")
}

pub fn notifications_enabled(settings: &Value, is_mention: bool, group: bool) -> bool {
    let notifications = settings.get("notifications").and_then(Value::as_object);
    let enabled = |key: &str| {
        notifications
            .and_then(|value| value.get(key))
            .and_then(Value::as_bool)
            .unwrap_or(true)
    };
    if is_mention {
        return enabled("mentions");
    }
    if group {
        return enabled("groups");
    }
    true
}

fn parse_clock(value: &str) -> Option<u32> {
    let mut parts = value.split(':');
    let hour: u32 = parts.next()?.parse().ok()?;
    let minute: u32 = parts.next()?.parse().ok()?;
    if hour > 23 || minute > 59 {
        return None;
    }
    Some(hour * 60 + minute)
}

pub fn in_dnd_schedule(settings: &Value, now: DateTime<Utc>) -> bool {
    let Some(notifications) = settings.get("notifications") else {
        return false;
    };
    let start = notifications
        .get("dnd_start")
        .and_then(Value::as_str)
        .and_then(parse_clock);
    let end = notifications
        .get("dnd_end")
        .and_then(Value::as_str)
        .and_then(parse_clock);
    let (Some(start), Some(end)) = (start, end) else {
        return false;
    };
    if start == end {
        return false;
    }

    let offset = notifications
        .get("dnd_offset_minutes")
        .and_then(Value::as_i64)
        .unwrap_or(0)
        .clamp(-840, 840) as i64;
    let utc_minutes = (now.hour() * 60 + now.minute()) as i64;
    let local = (utc_minutes - offset).rem_euclid(1440) as u32;

    if start < end {
        local >= start && local < end
    } else {
        local >= start || local < end
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn dnd_window_handles_overnight() {
        let settings = json!({
            "notifications": {
                "dnd_start": "22:00",
                "dnd_end": "07:00",
                "dnd_offset_minutes": 0
            }
        });
        let late = DateTime::parse_from_rfc3339("2026-01-01T23:30:00Z")
            .unwrap()
            .with_timezone(&Utc);
        let noon = DateTime::parse_from_rfc3339("2026-01-01T12:00:00Z")
            .unwrap()
            .with_timezone(&Utc);
        assert!(in_dnd_schedule(&settings, late));
        assert!(!in_dnd_schedule(&settings, noon));
    }

    #[test]
    fn notification_preferences_default_to_enabled() {
        let settings = json!({});
        assert!(notifications_enabled(&settings, false, true));
        let disabled = json!({ "notifications": { "groups": false } });
        assert!(!notifications_enabled(&disabled, false, true));
    }
}
