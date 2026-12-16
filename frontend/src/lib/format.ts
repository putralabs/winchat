type Translate = (text: string, params?: Record<string, string | number>) => string;

export function formatTime(value: string | Date, timeFormat: "12h" | "24h" = "24h", locale?: string) {
  const date = typeof value === "string" ? new Date(value) : value;
  return new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: timeFormat === "12h",
  }).format(date);
}

export function formatDate(value: string | Date, locale?: string) {
  const date = typeof value === "string" ? new Date(value) : value;
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(date);
}

export function formatDayLabel(
  value: string | Date,
  locale?: string,
  t: Translate = (text) => text,
) {
  const date = typeof value === "string" ? new Date(value) : value;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const target = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const diff = Math.round((today.getTime() - target.getTime()) / 86_400_000);

  if (diff === 0) return t("Today");
  if (diff === 1) return t("Yesterday");
  if (diff < 7) {
    return new Intl.DateTimeFormat(locale, { weekday: "long" }).format(date);
  }
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    year: date.getFullYear() === now.getFullYear() ? undefined : "numeric",
  }).format(date);
}

export function isSameDay(first: string | Date, second: string | Date) {
  const a = typeof first === "string" ? new Date(first) : first;
  const b = typeof second === "string" ? new Date(second) : second;
  return a.toDateString() === b.toDateString();
}

export function formatRelative(value: string | null, t: Translate = (text) => text) {
  if (!value) return t("Offline");
  const date = new Date(value);
  const diff = Date.now() - date.getTime();
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return t("Just now");
  if (minutes < 60) return t("{count}m ago", { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t("{count}h ago", { count: hours });
  const days = Math.floor(hours / 24);
  if (days < 7) return t("{count}d ago", { count: days });
  return formatDate(date);
}

export function formatLastSeen(
  value: string | null,
  locale?: string,
  t: Translate = (text) => text,
) {
  if (!value) return t("Offline");
  const diff = Date.now() - new Date(value).getTime();
  if (diff < 60_000) return t("Last seen just now");
  if (diff < 3_600_000) return t("Last seen {count}m ago", { count: Math.floor(diff / 60_000) });
  if (diff < 86_400_000) return t("Last seen {count}h ago", { count: Math.floor(diff / 3_600_000) });
  return t("Last seen {date}", { date: formatDate(value, locale) });
}

export function formatListTime(
  value: string | null,
  timeFormat: "12h" | "24h" = "24h",
  locale?: string,
  t: Translate = (text) => text,
) {
  if (!value) return "";
  const date = new Date(value);
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return formatTime(date, timeFormat, locale);
  const diff = Math.round(
    (new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() -
      new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()) /
      86_400_000,
  );
  if (diff === 1) return t("Yesterday");
  if (diff < 7) return new Intl.DateTimeFormat(locale, { weekday: "short" }).format(date);
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }).format(date);
}

export function formatBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** index;
  return `${value >= 10 || index === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`;
}

export function formatDuration(seconds: number) {
  const safe = Math.max(0, Math.round(seconds));
  const minutes = Math.floor(safe / 60);
  const remainder = safe % 60;
  return `${minutes}:${remainder.toString().padStart(2, "0")}`;
}
