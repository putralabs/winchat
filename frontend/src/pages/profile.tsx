import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, Camera, Check, Loader2, Mail, Shield, Upload } from "lucide-react";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useUpdateProfile } from "../hooks/data";
import { useAuthStore } from "../stores/auth";
import { toast } from "../stores/toast";
import type { PresenceState, UserSettings } from "../types";
import {
  Avatar,
  Badge,
  Button,
  Field,
  Input,
  SectionHeading,
  Textarea,
} from "../components/ui";

export function ProfilePage() {
  const { t, formatDate } = useI18n();
  const user = useAuthStore((state) => state.user);
  const updateProfile = useUpdateProfile();
  const navigate = useNavigate();
  const fileRef = useRef<HTMLInputElement>(null);
  const [displayName, setDisplayName] = useState(user?.display_name ?? "");
  const [username, setUsername] = useState(user?.username ?? "");
  const [customStatus, setCustomStatus] = useState(user?.custom_status ?? "");
  const [presenceState, setPresenceState] = useState<PresenceState>(user?.presence_state ?? "online");
  const [bio, setBio] = useState(user?.bio ?? "");
  const [avatarUrl, setAvatarUrl] = useState(user?.avatar_url ?? null);
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    setDisplayName(user?.display_name ?? "");
    setUsername(user?.username ?? "");
    setCustomStatus(user?.custom_status ?? "");
    setPresenceState(user?.presence_state ?? "online");
    setBio(user?.bio ?? "");
    setAvatarUrl(user?.avatar_url ?? null);
  }, [user?.id]);

  async function handleAvatar(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast(t("Choose an image file"), { tone: "danger" });
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast(t("Image is too large"), { description: t("Use an image under 5 MB."), tone: "danger" });
      return;
    }
    setUploading(true);
    try {
      const result = await api.attachments.upload(file);
      setAvatarUrl(result.url);
      updateProfile.mutate({ avatar_url: result.url });
    } catch (error) {
      toast(t("Could not upload photo"), {
        description: error instanceof Error ? error.message : undefined,
        tone: "danger",
      });
    } finally {
      setUploading(false);
    }
  }

  function save() {
    const payload: {
      display_name?: string;
      username?: string;
      bio?: string;
      custom_status?: string;
      avatar_url?: string | null;
      settings?: UserSettings;
    } = {
      display_name: displayName.trim(),
      username: username.trim().toLowerCase(),
      bio: bio.trim(),
      custom_status: customStatus.trim(),
      avatar_url: avatarUrl,
    };
    updateProfile.mutate(payload);
  }

  const dirty =
    displayName !== (user?.display_name ?? "") ||
    username !== (user?.username ?? "") ||
    bio !== (user?.bio ?? "") ||
    customStatus !== (user?.custom_status ?? "") ||
    presenceState !== (user?.presence_state ?? "online") ||
    avatarUrl !== (user?.avatar_url ?? null);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-canvas">
      <header className="flex h-[68px] shrink-0 items-center justify-between gap-3 border-b border-line bg-canvas px-4 md:px-6">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="sm" icon={<ArrowLeft className="h-4 w-4" />} onClick={() => navigate("/app")}>
            {t("Back")}
          </Button>
          <span className="h-4 w-px bg-line" />
          <h1 className="font-display text-2xl leading-none tracking-[-0.03em] text-ink">
            {t("Your profile")}
          </h1>
        </div>
        <Button size="sm" onClick={save} loading={updateProfile.isPending} disabled={!dirty}>
          {dirty ? t("Save changes") : t("Saved")}
        </Button>
      </header>

      <div className="mx-auto w-full max-w-3xl px-4 py-7 md:px-6">
        <section className="border border-line bg-surface p-5">
          <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
            <div className="relative">
              <Avatar user={user ? { ...user, avatar_url: avatarUrl } : null} size={88} />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                disabled={uploading}
                className="absolute -bottom-1.5 -right-1.5 flex h-8 w-8 items-center justify-center border border-surface bg-brand text-white transition-colors hover:bg-brand-2 disabled:opacity-60"
                aria-label={t("Upload profile photo")}
              >
                {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Camera className="h-3.5 w-3.5" />}
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={handleAvatar}
              />
            </div>

            <div className="flex-1 text-center sm:text-left">
              <div className="flex flex-wrap items-center justify-center gap-2 sm:justify-start">
                <h2 className="font-display text-3xl leading-none tracking-[-0.035em] text-ink">
                  {displayName || t("Your name")}
                </h2>
                {user?.role === "admin" ? <Badge tone="brand">{t("Admin")}</Badge> : null}
                {user?.email_verified ? (
                  <Badge tone="success">
                    <Check className="h-3 w-3" /> {t("Verified")}
                  </Badge>
                ) : (
                  <Badge tone="warning">{t("Unverified email")}</Badge>
                )}
              </div>
              <p className="mt-1.5 text-[11.5px] text-muted">
                @{username || t("username")}
              </p>
              {customStatus ? (
                <p className="mt-1.5 text-[11.5px] font-medium text-brand">
                  {customStatus}
                </p>
              ) : null}
              <p className="mt-2 text-[11px] text-faint">
                {user ? t("Joined {date}", { date: formatDate(user.created_at) }) : t("Joined recently")}
              </p>
            </div>
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-2 border border-line bg-surface-2/40 px-3 py-2.5 text-xs text-muted">
            <Mail className="h-3.5 w-3.5 text-faint" />
            <span className="truncate">{user?.email}</span>
            <Button
              variant="ghost"
              size="sm"
              className="ml-auto"
              icon={<Upload className="h-3.5 w-3.5" />}
              onClick={() => fileRef.current?.click()}
            >
              {t("Change photo")}
            </Button>
          </div>
        </section>

        <section className="mt-5 border border-line bg-surface p-5">
          <SectionHeading title={t("Public details")} description={t("Visible to people you talk to.")} />
          <div className="mt-4 space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t("Display name")} hint={t("Up to 60 characters")}>
                <Input value={displayName} onChange={(event) => setDisplayName(event.target.value)} maxLength={60} />
              </Field>
              <Field label={t("Username")} hint={t("Lowercase letters, numbers, underscore")}>
                <Input
                  value={username}
                  onChange={(event) => setUsername(event.target.value.replace(/[^a-zA-Z0-9_]/g, "").toLowerCase())}
                  maxLength={24}
                />
              </Field>
            </div>
            <Field label={t("Custom status")} hint={t("A short line shown next to your name")}>
              <Input
                value={customStatus}
                onChange={(event) => setCustomStatus(event.target.value)}
                placeholder={t("Heads down, back soon")}
                maxLength={80}
              />
            </Field>
            <div>
              <p className="mb-2 text-xs font-medium text-muted">{t("Availability")}</p>
              <div className="grid grid-cols-3 gap-2">
                {([
                  { id: "online", label: t("Online") },
                  { id: "away", label: t("Away") },
                  { id: "dnd", label: t("Do not disturb") },
                ] as const).map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => {
                      setPresenceState(option.id);
                      updateProfile.mutate({ presence_state: option.id });
                    }}
                    className={
                      presenceState === option.id
                        ? "border border-brand bg-brand-soft px-3 py-2 text-xs font-medium text-ink"
                        : "border border-line bg-surface-2/40 px-3 py-2 text-xs font-medium text-muted transition-colors hover:border-line-strong hover:text-ink"
                    }
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
            <Field label={t("Bio")} hint={`${bio.length}/280`}>
              <Textarea
                value={bio}
                onChange={(event) => setBio(event.target.value)}
                rows={4}
                maxLength={280}
                placeholder={t("Tell people a little about yourself.")}
              />
            </Field>
          </div>
        </section>

        <section className="mt-5 border border-line bg-surface p-5">
          <SectionHeading title={t("Account")} description={t("Private information and security.")} />
          <div className="mt-4 space-y-2 text-sm">
            <div className="flex items-center justify-between border border-line bg-surface-2/30 px-3 py-2.5">
              <span className="text-muted">{t("Email")}</span>
              <span className="truncate text-ink">{user?.email}</span>
            </div>
            <div className="flex items-center justify-between border border-line bg-surface-2/30 px-3 py-2.5">
              <span className="text-muted">{t("Role")}</span>
              <span className="capitalize text-ink">{user?.role}</span>
            </div>
            <div className="flex items-center justify-between border border-line bg-surface-2/30 px-3 py-2.5">
              <span className="text-muted">{t("Account status")}</span>
              <span className="capitalize text-ink">{user?.is_active ? t("Active") : t("Suspended")}</span>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button
              variant="secondary"
              size="sm"
              icon={<Shield className="h-3.5 w-3.5" />}
              onClick={() => navigate("/app/settings")}
            >
              {t("Privacy and sessions")}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => navigate("/forgot-password")}>
              {t("Change password")}
            </Button>
          </div>
        </section>
      </div>
    </div>
  );
}
