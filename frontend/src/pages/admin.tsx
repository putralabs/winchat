import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Clock3,
  Database,
  FileClock,
  Flag,
  MessageSquare,
  Server,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Users,
  UserCheck,
  UserX,
  Wifi,
  XCircle,
} from "lucide-react";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { cn } from "../lib/utils";
import { useDebouncedValue } from "../hooks/data";
import { useAuthStore } from "../stores/auth";
import { toast } from "../stores/toast";
import type { AbuseReport, AdminUser } from "../types";
import {
  Avatar,
  Badge,
  Button,
  EmptyState,
  IconButton,
  Input,
  Modal,
  SectionHeading,
  Spinner,
  Textarea,
} from "../components/ui";

const PAGE_SIZE = 20;

function formatUptime(seconds: number) {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

export function AdminPage() {
  const { t, formatDate, formatRelative } = useI18n();
  const currentUser = useAuthStore((state) => state.user);
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<"users" | "reports" | "settings" | "audit">("users");
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [target, setTarget] = useState<AdminUser | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [reportStatus, setReportStatus] = useState<AbuseReport["status"]>("open");
  const [reportTarget, setReportTarget] = useState<AbuseReport | null>(null);
  const [reportNextStatus, setReportNextStatus] = useState<"reviewing" | "resolved" | "dismissed">("resolved");
  const [resolutionNote, setResolutionNote] = useState("");
  const [registrationEnabled, setRegistrationEnabled] = useState(true);
  const [supportEmail, setSupportEmail] = useState("");
  const debounced = useDebouncedValue(query.trim());

  const isAdmin = currentUser?.role === "admin";

  const stats = useQuery({
    queryKey: ["admin", "stats"],
    queryFn: api.admin.stats,
    enabled: isAdmin,
  });

  const users = useQuery({
    queryKey: ["admin", "users", debounced, offset],
    queryFn: () => api.admin.users(debounced, PAGE_SIZE, offset),
    enabled: isAdmin,
  });

  const logs = useQuery({
    queryKey: ["admin", "audit"],
    queryFn: () => api.admin.auditLogs(60),
    enabled: isAdmin && tab === "audit",
  });

  const reports = useQuery({
    queryKey: ["admin", "reports", reportStatus],
    queryFn: () => api.admin.reports(reportStatus),
    enabled: isAdmin && tab === "reports",
  });

  const settings = useQuery({
    queryKey: ["admin", "settings"],
    queryFn: api.admin.settings,
    enabled: isAdmin && tab === "settings",
  });

  const settingsInitialized = useRef(false);
  useEffect(() => {
    if (!settings.data || settingsInitialized.current) return;
    settingsInitialized.current = true;
    setRegistrationEnabled(settings.data.registration_enabled);
    setSupportEmail(settings.data.support_email);
  }, [settings.data]);

  const setActive = useMutation({
    mutationFn: ({ userId, active }: { userId: string; active: boolean }) =>
      api.admin.setActive(userId, active),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ["admin"] });
      toast(variables.active ? t("Account activated") : t("Account suspended"), { tone: "success" });
      setTarget(null);
    },
    onError: (error) =>
      toast(t("Could not update account"), {
        description: error instanceof Error ? error.message : undefined,
        tone: "danger",
      }),
  });

  const updateReport = useMutation({
    mutationFn: ({
      reportId,
      status,
      note,
    }: {
      reportId: string;
      status: string;
      note: string;
    }) => api.admin.updateReport(reportId, status, note),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "reports"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "audit"] });
      setReportTarget(null);
      setResolutionNote("");
      toast(t("Report updated"), { tone: "success" });
    },
    onError: (error) =>
      toast(t("Could not update report"), {
        description: error instanceof Error ? error.message : undefined,
        tone: "danger",
      }),
  });

  const saveSettings = useMutation({
    mutationFn: () =>
      api.admin.updateSettings({
        registration_enabled: registrationEnabled,
        support_email: supportEmail.trim(),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "settings"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "audit"] });
      toast(t("Platform settings saved"), { tone: "success" });
    },
    onError: (error) =>
      toast(t("Could not save settings"), {
        description: error instanceof Error ? error.message : undefined,
        tone: "danger",
      }),
  });

  const sendAnnouncement = useMutation({
    mutationFn: () => api.admin.announce(announcement.trim()),
    onSuccess: (result) => {
      setAnnouncement("");
      toast(t("Announcement sent to {count} people", { count: result.sent }), { tone: "success" });
    },
    onError: (error) =>
      toast(t("Could not send announcement"), {
        description: error instanceof Error ? error.message : undefined,
        tone: "danger",
      }),
  });

  const cards = useMemo(
    () => [
      { label: t("Total users"), value: stats.data?.users ?? 0, icon: Users, tone: "text-brand" },
      { label: t("Active users"), value: stats.data?.active_users ?? 0, icon: UserCheck, tone: "text-success" },
      { label: t("Online now"), value: stats.data?.online_now ?? 0, icon: Wifi, tone: "text-success" },
      { label: t("Conversations"), value: stats.data?.conversations ?? 0, icon: MessageSquare, tone: "text-brand-2" },
      { label: t("Messages"), value: stats.data?.messages ?? 0, icon: Activity, tone: "text-warning" },
      { label: t("Messages today"), value: stats.data?.messages_today ?? 0, icon: FileClock, tone: "text-warning" },
    ],
    [stats.data, t],
  );

  if (!isAdmin) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <EmptyState
          icon={<Shield className="h-6 w-6" />}
          title={t("Admin access required")}
          description={t("This area is only available to workspace administrators.")}
        />
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-canvas">
      <header className="flex h-[68px] shrink-0 items-center justify-between gap-3 border-b border-line bg-canvas px-4 md:px-6">
        <h1 className="flex items-center gap-2 font-display text-2xl leading-none tracking-[-0.03em] text-ink">
          <ShieldCheck className="h-4 w-4 text-brand" /> {t("Admin")}
        </h1>
        <div className="flex items-center gap-5">
          <button
            type="button"
            onClick={() => setTab("users")}
            className={cn(
              "-mb-px border-b-2 py-2 text-[11.5px] font-medium transition-colors",
              tab === "users" ? "border-brand text-ink" : "border-transparent text-muted hover:text-ink",
            )}
          >
            {t("Users")}
          </button>
          <button
            type="button"
            onClick={() => setTab("reports")}
            className={cn(
              "-mb-px border-b-2 py-2 text-[11.5px] font-medium transition-colors",
              tab === "reports" ? "border-brand text-ink" : "border-transparent text-muted hover:text-ink",
            )}
          >
            {t("Reports")}
          </button>
          <button
            type="button"
            onClick={() => setTab("settings")}
            className={cn(
              "-mb-px border-b-2 py-2 text-[11.5px] font-medium transition-colors",
              tab === "settings" ? "border-brand text-ink" : "border-transparent text-muted hover:text-ink",
            )}
          >
            {t("Settings")}
          </button>
          <button
            type="button"
            onClick={() => setTab("audit")}
            className={cn(
              "-mb-px border-b-2 py-2 text-[11.5px] font-medium transition-colors",
              tab === "audit" ? "border-brand text-ink" : "border-transparent text-muted hover:text-ink",
            )}
          >
            {t("Audit log")}
          </button>
        </div>
      </header>

      <div className="mx-auto w-full max-w-5xl px-4 py-5 md:px-6">
        {tab === "users" ? (
          <>
            <div className="grid grid-cols-2 border-l border-t border-line bg-surface sm:grid-cols-3 lg:grid-cols-6">
              {cards.map((card) => (
                <div
                  key={card.label}
                  className="border-b border-r border-line p-4"
                >
                  <span className={cn("flex h-7 w-7 items-center justify-center", card.tone)}>
                    <card.icon className="h-4 w-4" />
                  </span>
                  <p className="mt-3 font-display text-3xl leading-none tracking-[-0.03em] text-ink">
                    {stats.isLoading ? (
                      <span className="inline-block h-6 w-10 animate-shimmer rounded-[2px] bg-surface-2" />
                    ) : (
                      card.value
                    )}
                  </p>
                  <p className="mt-1.5 text-[11px] text-muted">
                    {card.label}
                  </p>
                </div>
              ))}
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 border border-line bg-surface px-4 py-3 text-[11px] text-muted">
              <span className="flex items-center gap-1.5">
                <Database className="h-3.5 w-3.5" />
                {t("Database")}:{" "}
                <strong className={stats.data?.server.database_up ? "text-success" : "text-danger"}>
                  {stats.data?.server.database_up ? t("Connected") : t("Unavailable")}
                </strong>
              </span>
              <span className="flex items-center gap-1.5">
                <Server className="h-3.5 w-3.5" />
                {t("Redis")}:{" "}
                <strong className={stats.data?.server.redis_connected ? "text-success" : "text-muted"}>
                  {stats.data?.server.redis_connected ? t("Connected") : t("Not configured")}
                </strong>
              </span>
              <span className="flex items-center gap-1.5">
                <Clock3 className="h-3.5 w-3.5" />
                {t("Uptime")}:{" "}
                <strong className="text-ink">
                  {formatUptime(stats.data?.server.uptime_seconds ?? 0)}
                </strong>
              </span>
              <span className="ml-auto text-faint">v{stats.data?.server.version ?? "0.1.0"}</span>
            </div>

            <div className="mt-6 border border-line bg-surface p-4">
              <SectionHeading
                title={t("Announcement")}
                description={t("Send a notification to every active account.")}
              />
              <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-end">
                <Textarea
                  value={announcement}
                  onChange={(event) => setAnnouncement(event.target.value)}
                  rows={2}
                  maxLength={500}
                  placeholder={t("Write a short message for everyone")}
                  className="min-h-[64px]"
                />
                <Button
                  loading={sendAnnouncement.isPending}
                  disabled={!announcement.trim()}
                  onClick={() => sendAnnouncement.mutate()}
                >
                  {t("Send")}
                </Button>
              </div>
            </div>

            <div className="mt-6">
              <SectionHeading
                title={t("Users")}
                description={t("Search, review, and manage account access.")}
                action={
                  <div className="w-full sm:w-64">
                    <Input
                      value={query}
                      onChange={(event) => {
                        setQuery(event.target.value);
                        setOffset(0);
                      }}
                      placeholder={t("Search name, username, email")}
                      className="h-9 text-xs"
                    />
                  </div>
                }
              />

              <div className="mt-3 overflow-hidden border border-line bg-surface">
                {users.isLoading ? (
                  <div className="flex justify-center py-14">
                    <Spinner />
                  </div>
                ) : (users.data ?? []).length === 0 ? (
                  <EmptyState icon={<Users className="h-6 w-6" />} title={t("No users found")} description={t("Try a different search.")} />
                ) : (
                  <div className="divide-y divide-line">
                    {(users.data ?? []).map((user) => (
                      <div key={user.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                        <Avatar name={user.display_name} src={user.avatar_url} size={36} />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="truncate text-[13px] font-medium text-ink">{user.display_name}</p>
                            {user.role === "admin" ? <Badge tone="brand">{t("Admin")}</Badge> : null}
                            {!user.is_active ? <Badge tone="danger">{t("Suspended")}</Badge> : null}
                          </div>
                          <p className="truncate text-[11px] text-muted">
                            @{user.username} · {user.email}
                          </p>
                        </div>
                        <div className="hidden text-right text-[10.5px] text-faint sm:block">
                          <p>{t("Joined {date}", { date: formatDate(user.created_at) })}</p>
                          <p>{t("Seen {time}", { time: formatRelative(user.last_seen_at) })}</p>
                        </div>
                        <Button
                          variant={user.is_active ? "ghost" : "secondary"}
                          size="sm"
                          className={user.is_active ? "text-danger hover:bg-danger/10" : undefined}
                          icon={user.is_active ? <UserX className="h-3.5 w-3.5" /> : <UserCheck className="h-3.5 w-3.5" />}
                          onClick={() => setTarget(user)}
                          disabled={user.id === currentUser?.id}
                        >
                          {user.is_active ? t("Suspend") : t("Activate")}
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="mt-3 flex items-center justify-between">
                <p className="text-[11px] text-muted">
                  {t("Showing {from} to {to}", { from: offset + 1, to: offset + (users.data?.length ?? 0) })}
                </p>
                <div className="flex gap-1">
                  <IconButton
                    label={t("Previous page")}
                    size="sm"
                    variant="secondary"
                    disabled={offset === 0}
                    onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </IconButton>
                  <IconButton
                    label={t("Next page")}
                    size="sm"
                    variant="secondary"
                    disabled={(users.data?.length ?? 0) < PAGE_SIZE}
                    onClick={() => setOffset(offset + PAGE_SIZE)}
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </IconButton>
                </div>
              </div>
            </div>
          </>
        ) : tab === "reports" ? (
          <div>
            <SectionHeading
              title={t("Abuse reports")}
              description={t("Review reports filed by people in your workspace.")}
              action={
                <div className="flex flex-wrap gap-1">
                  {(["open", "reviewing", "resolved", "dismissed"] as const).map((status) => (
                    <Button
                      key={status}
                      size="sm"
                      variant={reportStatus === status ? "secondary" : "ghost"}
                      onClick={() => setReportStatus(status)}
                    >
                      {t(status.charAt(0).toUpperCase() + status.slice(1))}
                    </Button>
                  ))}
                </div>
              }
            />
            <div className="mt-3 border border-line bg-surface">
              {reports.isLoading ? (
                <div className="flex justify-center py-14">
                  <Spinner />
                </div>
              ) : (reports.data ?? []).length === 0 ? (
                <EmptyState
                  icon={<Flag className="h-6 w-6" />}
                  title={t("No reports in this queue")}
                  description={t("Reports from your workspace will appear here.")}
                />
              ) : (
                <div className="divide-y divide-line">
                  {(reports.data ?? []).map((report) => (
                    <div key={report.id} className="px-4 py-4">
                      <div className="flex flex-wrap items-start gap-3">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center border border-line bg-surface-2 text-danger">
                          <Flag className="h-3.5 w-3.5" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-[13px] font-medium text-ink">{report.reason}</p>
                            <Badge tone={report.status === "open" ? "danger" : report.status === "reviewing" ? "warning" : "neutral"}>
                              {t(report.status.charAt(0).toUpperCase() + report.status.slice(1))}
                            </Badge>
                          </div>
                          <p className="mt-1 text-[11px] text-muted">
                            {t("Reported by {reporter}", { reporter: report.reporter_name })}
                            {report.target_name ? ` · ${t("against {target}", { target: report.target_name })}` : ""}
                            {` · ${formatRelative(report.created_at)}`}
                          </p>
                          {report.message_content ? (
                            <p className="mt-2 border-l-2 border-line pl-3 text-[12px] italic text-muted">
                              {report.message_content}
                            </p>
                          ) : null}
                          {report.details ? (
                            <p className="mt-2 text-[12px] leading-relaxed text-ink">{report.details}</p>
                          ) : null}
                          {report.resolution_note ? (
                            <p className="mt-2 text-[11px] text-faint">
                              {t("Resolution")}: {report.resolution_note}
                            </p>
                          ) : null}
                        </div>
                        <div className="flex shrink-0 flex-wrap gap-1">
                          {report.status === "open" ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() =>
                                updateReport.mutate({ reportId: report.id, status: "reviewing", note: "" })
                              }
                            >
                              {t("Start review")}
                            </Button>
                          ) : null}
                          {report.status !== "resolved" && report.status !== "dismissed" ? (
                            <>
                              <Button
                                size="sm"
                                variant="secondary"
                                icon={<CircleCheck className="h-3.5 w-3.5" />}
                                onClick={() => {
                                  setReportTarget(report);
                                  setReportNextStatus("resolved");
                                  setResolutionNote("");
                                }}
                              >
                                {t("Resolve")}
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                icon={<XCircle className="h-3.5 w-3.5" />}
                                onClick={() => {
                                  setReportTarget(report);
                                  setReportNextStatus("dismissed");
                                  setResolutionNote("");
                                }}
                              >
                                {t("Dismiss")}
                              </Button>
                            </>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : tab === "settings" ? (
          <div>
            <SectionHeading
              title={t("Platform settings")}
              description={t("Control workspace access and the support contact shown to members.")}
            />
            <div className="mt-3 border border-line bg-surface p-4">
              {settings.isLoading ? (
                <div className="flex justify-center py-10">
                  <Spinner />
                </div>
              ) : (
                <div className="space-y-5">
                  <label className="flex items-start gap-3">
                    <input
                      type="checkbox"
                      checked={registrationEnabled}
                      onChange={(event) => setRegistrationEnabled(event.target.checked)}
                      className="mt-0.5 h-4 w-4 accent-[var(--brand)]"
                    />
                    <span>
                      <span className="block text-[13px] font-medium text-ink">{t("Allow new registrations")}</span>
                      <span className="mt-0.5 block text-[11.5px] text-muted">
                        {t("When disabled, only existing accounts can sign in.")}
                      </span>
                    </span>
                  </label>
                  <div>
                    <label className="mb-1.5 block text-[11.5px] font-medium text-ink" htmlFor="support-email">
                      {t("Support email")}
                    </label>
                    <Input
                      id="support-email"
                      type="email"
                      value={supportEmail}
                      onChange={(event) => setSupportEmail(event.target.value)}
                      placeholder="support@example.com"
                    />
                    <p className="mt-1.5 text-[11px] text-muted">
                      {t("Shown to members who need help with their account.")}
                    </p>
                  </div>
                  <div className="flex justify-end">
                    <Button loading={saveSettings.isPending} onClick={() => saveSettings.mutate()}>
                      {t("Save settings")}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div>
            <SectionHeading title={t("Audit log")} description={t("Recent administrative and security events.")} />
            <div className="mt-3 overflow-hidden border border-line bg-surface">
              {logs.isLoading ? (
                <div className="flex justify-center py-14">
                  <Spinner />
                </div>
              ) : (logs.data ?? []).length === 0 ? (
                <EmptyState icon={<FileClock className="h-6 w-6" />} title={t("No audit events yet")} />
              ) : (
                <div className="divide-y divide-line">
                  {(logs.data ?? []).map((log) => (
                    <div key={log.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                      <span className="flex h-8 w-8 items-center justify-center border border-line bg-surface-2 text-brand">
                        <FileClock className="h-3.5 w-3.5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[12.5px] font-medium text-ink">
                          {log.action.replace(/[._]/g, " ")}
                        </p>
                        <p className="truncate text-[10.5px] text-muted">
                          {log.target_type}
                          {log.target_id ? ` · ${log.target_id.slice(0, 8)}` : ""}
                          {log.actor_id ? ` · ${t("actor")} ${log.actor_id.slice(0, 8)}` : ""}
                        </p>
                      </div>
                      <span className="text-[10px] text-faint">{formatRelative(log.created_at)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      <Modal
        open={Boolean(target)}
        onClose={() => setTarget(null)}
        title={target?.is_active ? t("Suspend account") : t("Activate account")}
        description={
          target
            ? t("{action} @{username}?", { action: target.is_active ? t("Suspend") : t("Activate"), username: target.username })
            : undefined
        }
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setTarget(null)}>
              {t("Cancel")}
            </Button>
            <Button
              variant={target?.is_active ? "danger" : "primary"}
              loading={setActive.isPending}
              onClick={() =>
                target &&
                setActive.mutate({ userId: target.id, active: !target.is_active })
              }
            >
              {target?.is_active ? t("Suspend user") : t("Activate user")}
            </Button>
          </>
        }
      >
        <p className="text-sm leading-relaxed text-muted">
          {target?.is_active
            ? t("Suspending signs the account out and blocks future requests until reactivated.")
            : t("Activating restores the account and lets the user sign in again.")}
        </p>
      </Modal>

      <Modal
        open={Boolean(reportTarget)}
        onClose={() => setReportTarget(null)}
        title={reportNextStatus === "resolved" ? t("Resolve report") : t("Dismiss report")}
        description={reportTarget ? reportTarget.reason : undefined}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setReportTarget(null)}>
              {t("Cancel")}
            </Button>
            <Button
              variant={reportNextStatus === "resolved" ? "primary" : "danger"}
              loading={updateReport.isPending}
              disabled={!reportTarget}
              onClick={() =>
                reportTarget &&
                updateReport.mutate({
                  reportId: reportTarget.id,
                  status: reportNextStatus,
                  note: resolutionNote.trim(),
                })
              }
            >
              {reportNextStatus === "resolved" ? t("Resolve") : t("Dismiss")}
            </Button>
          </>
        }
      >
        <label className="mb-1.5 block text-[11.5px] font-medium text-ink" htmlFor="resolution-note">
          {t("Resolution note")}
        </label>
        <Textarea
          id="resolution-note"
          value={resolutionNote}
          onChange={(event) => setResolutionNote(event.target.value)}
          rows={3}
          maxLength={2000}
          placeholder={t("Optional context for the audit log")}
        />
      </Modal>
    </div>
  );
}
