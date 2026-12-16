import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import {
  Bell,
  Check,
  Laptop,
  Lock,
  LogOut,
  Monitor,
  Moon,
  Palette,
  Shield,
  Smartphone,
  Sun,
  User,
} from "lucide-react";
import { api } from "../lib/api";
import { cn } from "../lib/utils";
import { useUpdateProfile } from "../hooks/data";
import { useAuthStore } from "../stores/auth";
import { useUiStore } from "../stores/ui";
import { realtime } from "../lib/ws";
import { toast } from "../stores/toast";
import type { Theme, UserSettings } from "../types";
import { useI18n } from "../lib/i18n";
import {
  Avatar,
  Badge,
  Button,
  Modal,
  SectionHeading,
  Switch,
} from "../components/ui";

const DEFAULT_NOTIFICATIONS = {
  sound: true,
  desktop: true,
  preview: true,
  groups: true,
  mentions: true,
};

const DEFAULT_PRIVACY = {
  online_visibility: true,
  last_seen_visibility: true,
  read_receipts: true,
  profile_visibility: "everyone" as "everyone" | "contacts",
  message_permission: "everyone" as "everyone" | "contacts",
};

type PrivacySwitchKey = "online_visibility" | "last_seen_visibility" | "read_receipts";
type PrivacyChoiceKey = "profile_visibility" | "message_permission";

export function SettingsPage() {
  const user = useAuthStore((state) => state.user);
  const updateProfile = useUpdateProfile();
  const theme = useUiStore((state) => state.theme);
  const setTheme = useUiStore((state) => state.setTheme);
  const { language, setLanguage, t, formatDate, formatRelative } = useI18n();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [settings, setSettings] = useState<UserSettings>(user?.settings ?? {});
  const [savedSnapshot, setSavedSnapshot] = useState(JSON.stringify(user?.settings ?? {}));
  const [confirmLogoutAll, setConfirmLogoutAll] = useState(false);

  const sessions = useQuery({
    queryKey: ["sessions"],
    queryFn: api.users.sessions,
  });

  const publicConfig = useQuery({
    queryKey: ["config", "public"],
    queryFn: api.config.public,
    staleTime: 60_000,
  });

  useEffect(() => {
    setSettings(user?.settings ?? {});
    setSavedSnapshot(JSON.stringify(user?.settings ?? {}));
  }, [user?.id]);

  useEffect(() => {
    const size = settings.font_size ?? "md";
    document.documentElement.dataset.fontSize = size;
  }, [settings.font_size]);

  useEffect(() => {
    const layout = settings.chat_layout ?? "comfortable";
    document.documentElement.dataset.chatLayout = layout;
  }, [settings.chat_layout]);

  const notifications = { ...DEFAULT_NOTIFICATIONS, ...(settings.notifications ?? {}) };
  const privacy = { ...DEFAULT_PRIVACY, ...(settings.privacy ?? {}) };
  const dirty = useMemo(() => JSON.stringify(settings) !== savedSnapshot, [savedSnapshot, settings]);

  const revokeSession = useMutation({
    mutationFn: (sessionId: string) => api.users.revokeSession(sessionId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sessions"] });
      toast("Session signed out", { tone: "success" });
    },
    onError: (error) =>
      toast("Could not revoke session", {
        description: error instanceof Error ? error.message : undefined,
        tone: "danger",
      }),
  });

  function save() {
    updateProfile.mutate(
      { settings },
      {
        onSuccess: () => {
          setSavedSnapshot(JSON.stringify(settings));
        },
      },
    );
  }

  function setNotification(key: keyof typeof DEFAULT_NOTIFICATIONS, value: boolean) {
    if (key === "desktop" && value && "Notification" in window) {
      void Notification.requestPermission();
    }
    setSettings((current) => ({
      ...current,
      notifications: { ...DEFAULT_NOTIFICATIONS, ...(current.notifications ?? {}), [key]: value },
    }));
  }

  function setPrivacy(key: PrivacySwitchKey, value: boolean) {
    setSettings((current) => ({
      ...current,
      privacy: { ...DEFAULT_PRIVACY, ...(current.privacy ?? {}), [key]: value },
    }));
  }

  function setPrivacyChoice(key: PrivacyChoiceKey, value: "everyone" | "contacts") {
    setSettings((current) => ({
      ...current,
      privacy: { ...DEFAULT_PRIVACY, ...(current.privacy ?? {}), [key]: value },
    }));
  }

  function setDnd(key: "dnd_start" | "dnd_end", value: string) {
    setSettings((current) => ({
      ...current,
      notifications: {
        ...DEFAULT_NOTIFICATIONS,
        ...(current.notifications ?? {}),
        [key]: value || undefined,
        dnd_offset_minutes: new Date().getTimezoneOffset(),
      },
    }));
  }

  async function logoutAll() {
    try {
      await api.auth.logoutAll();
    } catch {
      // The local session is cleared even if the server call fails.
    }
    realtime.disconnect();
    useAuthStore.getState().clear();
    queryClient.clear();
    navigate("/login");
  }

  const themeOptions: { id: Theme; label: string; icon: typeof Sun }[] = [
    { id: "light", label: t("Light"), icon: Sun },
    { id: "dark", label: t("Dark"), icon: Moon },
    { id: "system", label: t("System"), icon: Monitor },
  ];

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-canvas">
      <header className="flex h-[68px] shrink-0 items-center justify-between gap-3 border-b border-line bg-canvas px-4 md:px-6">
        <h1 className="font-display text-2xl leading-none tracking-[-0.03em] text-ink">
          {t("Settings")}
        </h1>
        <Button size="sm" onClick={save} loading={updateProfile.isPending} disabled={!dirty}>
          {dirty ? t("Save changes") : t("Saved")}
        </Button>
      </header>

      <div className="mx-auto w-full max-w-4xl px-4 py-7 md:px-6">
        <section className="mb-6 border border-line bg-surface p-4">
          <div className="flex items-center gap-3">
            <Avatar user={user} size={52} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="truncate text-base font-semibold text-ink">{user?.display_name}</p>
                {user?.role === "admin" ? <Badge tone="brand">{t("Admin")}</Badge> : null}
                {user?.email_verified ? (
                  <Badge tone="success">{t("Verified")}</Badge>
                ) : (
                  <Badge tone="warning">{t("Unverified")}</Badge>
                )}
              </div>
              <p className="truncate text-xs text-muted">
                @{user?.username} · {user?.email}
              </p>
            </div>
            <Link
              to="/app/profile"
              className="rounded-xl border border-line bg-surface-2 px-3 py-2 text-xs font-medium text-ink transition-colors hover:border-brand/40"
            >
              {t("Edit profile")}
            </Link>
          </div>
        </section>

        <section className="mb-6 border border-line bg-surface p-4 md:p-5">
          <SectionHeading
            title={t("Appearance")}
            description={t("Make WinChat comfortable for the way you work.")}
          />

          <div className="mt-4">
            <p className="mb-2 text-xs font-medium text-muted">{t("Theme")}</p>
            <div className="grid grid-cols-3 gap-2">
              {themeOptions.map((option) => {
                const active = theme === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => {
                      setTheme(option.id);
                      setSettings((current) => ({ ...current, theme: option.id }));
                    }}
                    className={cn(
                      "group relative overflow-hidden rounded-[2px] border p-3 text-left transition-colors",
                      active ? "border-brand/60 bg-brand-soft" : "border-line hover:border-line-strong",
                    )}
                  >
                    <div
                      className={cn(
                        "mb-2 h-12 rounded-[1px] border border-line/60",
                        option.id === "light"
                          ? "bg-[#f2eee5]"
                          : option.id === "dark"
                            ? "bg-[#15130f]"
                            : "bg-[linear-gradient(110deg,#f2eee5_50%,#15130f_50%)]",
                      )}
                    >
                      <div className="space-y-1 p-2">
                        <div className={cn("h-1.5 w-8 rounded-full", option.id === "dark" ? "bg-white/25" : "bg-black/20")} />
                        <div className={cn("h-1.5 w-12 rounded-full", option.id === "dark" ? "bg-white/15" : "bg-black/10")} />
                      </div>
                    </div>
                    <span className="flex items-center gap-1.5 text-xs font-medium text-ink">
                      <option.icon className="h-3.5 w-3.5" /> {option.label}
                    </span>
                    {active ? (
                      <span className="absolute right-2 top-2 flex h-4 w-4 items-center justify-center rounded-[2px] bg-brand text-white">
                        <Check className="h-2.5 w-2.5" />
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-5">
            <p className="mb-2 text-xs font-medium text-muted">{t("Language")}</p>
            <div className="grid grid-cols-2 gap-2">
              {([
                { id: "en" as const, label: "English" },
                { id: "id" as const, label: "Bahasa Indonesia" },
              ]).map((option) => {
                const active = language === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => {
                      setLanguage(option.id);
                      setSettings((current) => ({ ...current, language: option.id }));
                    }}
                    className={cn(
                      "rounded-[2px] border px-3 py-2 text-left text-xs font-medium transition-colors",
                      active
                        ? "border-brand/50 bg-brand-soft text-ink"
                        : "border-line text-muted hover:border-line-strong hover:text-ink",
                    )}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
            <p className="mt-1.5 text-[11px] text-muted">{t("Choose the language for the interface.")}</p>
          </div>

          <div className="mt-5 grid gap-5 sm:grid-cols-2">
            <div>
              <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-muted">
                <Palette className="h-3.5 w-3.5" /> {t("Message text size")}
              </p>
              <div className="flex gap-1 rounded-[2px] border border-line bg-surface-2 p-1">
                {(["sm", "md", "lg"] as const).map((size) => (
                  <button
                    key={size}
                    type="button"
                    onClick={() => setSettings((current) => ({ ...current, font_size: size }))}
                    className={cn(
                      "flex-1 rounded-[1px] py-1.5 text-xs font-medium transition-colors",
                      (settings.font_size ?? "md") === size
                        ? "bg-ink text-canvas"
                        : "text-muted hover:text-ink",
                    )}
                  >
                    {size === "sm" ? t("Small") : size === "md" ? t("Medium") : t("Large")}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <p className="mb-2 text-xs font-medium text-muted">{t("Time format")}</p>
              <div className="flex gap-1 rounded-[2px] border border-line bg-surface-2 p-1">
                {(["12h", "24h"] as const).map((format) => (
                  <button
                    key={format}
                    type="button"
                    onClick={() => setSettings((current) => ({ ...current, time_format: format }))}
                    className={cn(
                      "flex-1 rounded-[1px] py-1.5 text-xs font-medium transition-colors",
                      (settings.time_format ?? "24h") === format
                        ? "bg-ink text-canvas"
                        : "text-muted hover:text-ink",
                    )}
                  >
                    {format === "12h" ? t("12 hour") : t("24 hour")}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="mt-5">
            <p className="mb-2 text-xs font-medium text-muted">{t("Chat layout")}</p>
            <div className="grid grid-cols-2 gap-2">
              {(["comfortable", "compact"] as const).map((layout) => (
                <button
                  key={layout}
                  type="button"
                  onClick={() => setSettings((current) => ({ ...current, chat_layout: layout }))}
                  className={cn(
                    "rounded-[2px] border px-3 py-2 text-left text-xs font-medium transition-colors",
                    (settings.chat_layout ?? "comfortable") === layout
                      ? "border-brand/50 bg-brand-soft text-ink"
                      : "border-line text-muted hover:border-line-strong hover:text-ink",
                  )}
                >
                  {layout === "comfortable" ? t("Comfortable") : t("Compact")}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-3 divide-y divide-line">
            <Switch
              checked={settings.enter_to_send ?? true}
              onChange={(value) => setSettings((current) => ({ ...current, enter_to_send: value }))}
              label={t("Enter sends the message")}
              description={t("Turn this off to use Ctrl+Enter instead.")}
            />
          </div>
        </section>

        <section className="mb-6 border border-line bg-surface p-4 md:p-5">
          <SectionHeading
            title={t("Notifications")}
            description={t("Choose what should get your attention.")}
          />
          <div className="mt-2 divide-y divide-line">
            <Switch
              checked={notifications.sound}
              onChange={(value) => setNotification("sound", value)}
              label={t("Notification sound")}
              description={t("Play a soft sound for new messages.")}
            />
            <Switch
              checked={notifications.desktop}
              onChange={(value) => setNotification("desktop", value)}
              label={t("Desktop notifications")}
              description={t("Show a system notification when WinChat is in the background.")}
            />
            <Switch
              checked={notifications.preview}
              onChange={(value) => setNotification("preview", value)}
              label={t("Message previews")}
              description={t("Include a short preview in notifications.")}
            />
            <Switch
              checked={notifications.groups}
              onChange={(value) => setNotification("groups", value)}
              label={t("Group messages")}
              description={t("Get notified about activity in your groups.")}
            />
            <Switch
              checked={notifications.mentions}
              onChange={(value) => setNotification("mentions", value)}
              label={t("Mentions")}
              description={t("Always highlight messages that mention you.")}
            />
            <div className="py-3">
              <p className="text-[13px] font-medium text-ink">{t("Do Not Disturb schedule")}</p>
              <p className="mt-0.5 text-[11.5px] leading-relaxed text-muted">
                {t("Pause notifications during a daily quiet window. Leave both times empty to turn it off.")}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-2 text-[11px] text-muted">
                  {t("From")}
                  <input
                    type="time"
                    value={notifications.dnd_start ?? ""}
                    onChange={(event) => setDnd("dnd_start", event.target.value)}
                    className="h-9 border border-line-strong bg-surface px-2 text-xs text-ink outline-none focus:border-brand"
                  />
                </label>
                <label className="flex items-center gap-2 text-[11px] text-muted">
                  {t("To")}
                  <input
                    type="time"
                    value={notifications.dnd_end ?? ""}
                    onChange={(event) => setDnd("dnd_end", event.target.value)}
                    className="h-9 border border-line-strong bg-surface px-2 text-xs text-ink outline-none focus:border-brand"
                  />
                </label>
              </div>
            </div>
          </div>
        </section>

        <section className="mb-6 border border-line bg-surface p-4 md:p-5">
          <SectionHeading title={t("Privacy")} description={t("Control what other people can see.")} />
          <div className="mt-2 divide-y divide-line">
            <Switch
              checked={privacy.online_visibility}
              onChange={(value) => setPrivacy("online_visibility", value)}
              label={t("Show online status")}
              description={t("Let others see when you are active.")}
            />
            <Switch
              checked={privacy.last_seen_visibility}
              onChange={(value) => setPrivacy("last_seen_visibility", value)}
              label={t("Show last seen")}
              description={t("Share the last time you were online.")}
            />
            <Switch
              checked={privacy.read_receipts}
              onChange={(value) => setPrivacy("read_receipts", value)}
              label={t("Send read receipts")}
              description={t("Let people know when you have read their messages.")}
            />
            <div className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div>
                <p className="text-[13px] font-medium text-ink">{t("Profile visibility")}</p>
                <p className="mt-0.5 text-[11.5px] leading-relaxed text-muted">
                  {t("Choose who can open your full profile.")}
                </p>
              </div>
              <select
                value={privacy.profile_visibility}
                onChange={(event) =>
                  setPrivacyChoice("profile_visibility", event.target.value as "everyone" | "contacts")
                }
                className="h-9 border border-line-strong bg-surface px-2 text-xs text-ink outline-none focus:border-brand"
              >
                <option value="everyone">{t("Everyone")}</option>
                <option value="contacts">{t("Contacts only")}</option>
              </select>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div>
                <p className="text-[13px] font-medium text-ink">{t("Who can message you")}</p>
                <p className="mt-0.5 text-[11.5px] leading-relaxed text-muted">
                  {t("Contacts share a conversation with you.")}
                </p>
              </div>
              <select
                value={privacy.message_permission}
                onChange={(event) =>
                  setPrivacyChoice("message_permission", event.target.value as "everyone" | "contacts")
                }
                className="h-9 border border-line-strong bg-surface px-2 text-xs text-ink outline-none focus:border-brand"
              >
                <option value="everyone">{t("Everyone")}</option>
                <option value="contacts">{t("Contacts only")}</option>
              </select>
            </div>
          </div>
        </section>

        <section className="mb-6 border border-line bg-surface p-4 md:p-5">
          <SectionHeading
            title={t("Active sessions")}
            description={t("Devices currently signed in to your account.")}
            action={
              <Button
                variant="ghost"
                size="sm"
                className="text-danger hover:bg-danger/10"
                onClick={() => setConfirmLogoutAll(true)}
                icon={<LogOut className="h-3.5 w-3.5" />}
              >
                {t("Sign out all")}
              </Button>
            }
          />
          <div className="mt-3 space-y-2">
            {sessions.isLoading ? (
              <p className="py-6 text-center text-xs text-muted">{t("Loading sessions...")}</p>
            ) : (sessions.data ?? []).length === 0 ? (
              <p className="py-6 text-center text-xs text-muted">{t("No active sessions.")}</p>
            ) : (
              (sessions.data ?? []).map((session) => (
                <div
                  key={session.id}
                  className="flex items-center gap-3 border-b border-line bg-surface-2/30 px-3 py-2.5 last:border-b-0"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center border border-line bg-surface text-muted">
                    {/mobile|android|iphone/i.test(session.device_name ?? session.user_agent ?? "") ? (
                      <Smartphone className="h-4 w-4" />
                    ) : (
                      <Laptop className="h-4 w-4" />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium text-ink">
                      {session.device_name || session.user_agent || t("Unknown device")}
                    </p>
                    <p className="truncate text-[10.5px] text-muted">
                      {session.ip_address || t("Unknown IP")} · {t("active")} {formatRelative(session.last_used_at)}
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => revokeSession.mutate(session.id)}
                    disabled={revokeSession.isPending}
                  >
                    {t("Revoke")}
                  </Button>
                </div>
              ))
            )}
          </div>
        </section>

        <section className="mb-8 border border-danger/30 border-l-2 border-l-danger bg-danger/5 p-4 md:p-5">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-ink">
            <Shield className="h-4 w-4 text-danger" /> {t("Account security")}
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            {t("Signed in since {date}. If something looks wrong, sign out of every device and change your password.", { date: formatDate(user?.created_at ?? new Date()) })}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" icon={<Lock className="h-3.5 w-3.5" />} onClick={() => navigate("/forgot-password")}>
              {t("Change password")}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              icon={<User className="h-3.5 w-3.5" />}
              onClick={() => navigate("/app/profile")}
            >
              {t("Profile settings")}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              icon={<Bell className="h-3.5 w-3.5" />}
              onClick={() => navigate("/app/notifications")}
            >
              {t("Notification history")}
            </Button>
          </div>
        </section>

        {publicConfig.data?.support_email ? (
          <section className="mb-6 border border-line bg-surface p-4 md:p-5">
            <SectionHeading
              title={t("Need help?")}
              description={t("Contact the workspace administrators for account or moderation help.")}
            />
            <a
              href={`mailto:${publicConfig.data.support_email}`}
              className="mt-3 inline-flex items-center gap-2 text-sm font-medium text-brand hover:underline"
            >
              {publicConfig.data.support_email}
            </a>
          </section>
        ) : null}
      </div>

      <Modal
        open={confirmLogoutAll}
        onClose={() => setConfirmLogoutAll(false)}
        title={t("Sign out of all devices")}
        description={t("This ends every active session, including this one.")}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmLogoutAll(false)}>
              {t("Cancel")}
            </Button>
            <Button variant="danger" onClick={() => void logoutAll()}>
              {t("Sign out all")}
            </Button>
          </>
        }
      >
        <p className="text-sm leading-relaxed text-muted">
          {t("You will need your password to sign back in. Any unsent drafts in this browser will stay in local storage but will no longer sync.")}
        </p>
      </Modal>
    </div>
  );
}
