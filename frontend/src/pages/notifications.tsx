import { useMemo } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import {
  AtSign,
  Bell,
  BellRing,
  CheckCheck,
  MessageSquare,
  Megaphone,
  ShieldAlert,
  Smile,
  UserPlus,
} from "lucide-react";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { cn } from "../lib/utils";
import { useNotifications, useUnreadNotifications } from "../hooks/data";
import { useUiStore } from "../stores/ui";
import { toast } from "../stores/toast";
import type { NotificationItem } from "../types";
import { Avatar, Button, EmptyState, Spinner } from "../components/ui";

function notificationText(item: NotificationItem, t: (text: string, params?: Record<string, string>) => string) {
  const preview =
    typeof item.payload?.preview === "string" ? item.payload.preview : "";
  switch (item.type) {
    case "mention":
      return preview ? t("mentioned you: {preview}", { preview }) : t("mentioned you in a conversation");
    case "message":
      return preview ? t("sent a message: {preview}", { preview }) : t("sent you a message");
    case "reaction":
      return preview ? t("reacted {preview}", { preview }) : t("reacted to your message");
    case "group_invite":
      return t("added you to a group");
    case "new_member":
      return t("joined the group");
    case "admin_announcement":
      return preview || t("posted an announcement");
    case "security":
      return preview || t("sent a security notice");
    default:
      return preview || t("sent you a notification");
  }
}

function notificationIcon(item: NotificationItem) {
  switch (item.type) {
    case "mention":
      return <AtSign className="h-3.5 w-3.5" />;
    case "message":
      return <MessageSquare className="h-3.5 w-3.5" />;
    case "reaction":
      return <Smile className="h-3.5 w-3.5" />;
    case "group_invite":
    case "new_member":
      return <UserPlus className="h-3.5 w-3.5" />;
    case "admin_announcement":
      return <Megaphone className="h-3.5 w-3.5" />;
    case "security":
      return <ShieldAlert className="h-3.5 w-3.5" />;
    default:
      return <Bell className="h-3.5 w-3.5" />;
  }
}

export function NotificationsPage() {
  const { t, formatDayLabel, formatRelative } = useI18n();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const notifications = useNotifications(true);
  const unread = useUnreadNotifications(true);
  const setActiveConversationId = useUiStore((state) => state.setActiveConversationId);
  const setMobilePane = useUiStore((state) => state.setMobilePane);

  const markRead = useMutation({
    mutationFn: (id: string) => api.notifications.read(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
    },
  });

  const markAll = useMutation({
    mutationFn: api.notifications.readAll,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
      toast(t("All notifications marked as read"), { tone: "success" });
    },
  });

  const groups = useMemo(() => {
    const items = notifications.data?.items ?? [];
    const map = new Map<string, NotificationItem[]>();
    for (const item of items) {
      const label = formatDayLabel(item.created_at);
      const bucket = map.get(label) ?? [];
      bucket.push(item);
      map.set(label, bucket);
    }
    return Array.from(map.entries());
  }, [notifications.data?.items, formatDayLabel]);

  function openNotification(item: NotificationItem) {
    if (!item.read_at) markRead.mutate(item.id);
    if (item.conversation_id) {
      setActiveConversationId(item.conversation_id);
      setMobilePane("chat");
      navigate(`/app/c/${item.conversation_id}`);
    }
  }

  const unreadCount = unread.data?.unread_count ?? 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-canvas">
      <header className="flex h-[68px] shrink-0 items-center justify-between gap-3 border-b border-line bg-canvas px-4 md:px-6">
        <div>
          <h1 className="flex items-center gap-2 font-display text-2xl leading-none tracking-[-0.03em] text-ink">
            {t("Notifications")}
            {unreadCount > 0 ? (
              <span className="bg-brand px-1.5 py-0.5 font-mono text-[9px] font-semibold text-white">
                {unreadCount > 99 ? "99+" : unreadCount}
              </span>
            ) : null}
          </h1>
        </div>
        <Button
          variant="secondary"
          size="sm"
          icon={<CheckCheck className="h-3.5 w-3.5" />}
          onClick={() => markAll.mutate()}
          disabled={unreadCount === 0 || markAll.isPending}
        >
          {t("Mark all read")}
        </Button>
      </header>

      <div className="mx-auto w-full max-w-3xl px-4 py-5 md:px-6">
        {notifications.isLoading ? (
          <div className="flex justify-center py-16">
            <Spinner />
          </div>
        ) : (notifications.data?.items ?? []).length === 0 ? (
          <EmptyState
            icon={<BellRing className="h-6 w-6" />}
            title={t("You are all caught up")}
            description={t("Mentions, replies, and group invitations will land here.")}
          />
        ) : (
          <div className="space-y-6">
            {groups.map(([label, items]) => (
              <section key={label}>
                <h2 className="mb-2 text-[11px] font-semibold text-muted">
                  {label}
                </h2>
                <div className="overflow-hidden border border-line bg-surface">
                  {items.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => openNotification(item)}
                      className={cn(
                        "flex w-full items-start gap-3 border-b border-line px-4 py-3 text-left transition-colors last:border-b-0 hover:bg-surface-2/60",
                        !item.read_at && "bg-brand-soft/30",
                      )}
                    >
                      <span className="relative mt-0.5">
                        <Avatar user={item.actor} size={38} />
                        <span className="absolute -bottom-1 -right-1 flex h-5 w-5 items-center justify-center border border-surface bg-surface-2 text-muted">
                          {notificationIcon(item)}
                        </span>
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline justify-between gap-2">
                          <span className="truncate text-[13px] font-medium text-ink">
                            {item.actor?.display_name ?? "WinChat"}
                          </span>
                          <span className="shrink-0 text-[10px] text-faint">
                            {formatRelative(item.created_at)}
                          </span>
                        </span>
                        <span className="mt-0.5 block line-clamp-2 text-xs leading-relaxed text-muted">
                          {notificationText(item, t)}
                        </span>
                        <span className="mt-1 inline-flex items-center gap-1 text-[10.5px] font-medium capitalize text-brand">
                          {t(item.type.replace("_", " "))}
                        </span>
                      </span>
                      {!item.read_at ? (
                        <span className="mt-2 h-2 w-2 shrink-0 bg-brand" />
                      ) : null}
                    </button>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
