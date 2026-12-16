import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, CalendarDays, Clock, Flag, MessageSquare, ShieldOff, UserX } from "lucide-react";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useCreateConversation } from "../hooks/data";
import { useAuthStore } from "../stores/auth";
import { useRealtimeStore } from "../stores/realtime";
import { useUiStore } from "../stores/ui";
import { toast } from "../stores/toast";
import {
  Avatar,
  Badge,
  Button,
  EmptyState,
  Modal,
  Spinner,
} from "../components/ui";

export function UserProfilePage() {
  const { t, formatDate, formatLastSeen } = useI18n();
  const { userId = "" } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const currentUser = useAuthStore((state) => state.user);
  const online = useRealtimeStore((state) => state.online[userId]);
  const presence = useRealtimeStore((state) => state.presence[userId]);
  const setActiveConversationId = useUiStore((state) => state.setActiveConversationId);
  const setMobilePane = useUiStore((state) => state.setMobilePane);
  const createConversation = useCreateConversation();
  const [confirmBlock, setConfirmBlock] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState("Spam");
  const [reportDetails, setReportDetails] = useState("");
  const [reporting, setReporting] = useState(false);

  const userQuery = useQuery({
    queryKey: ["user", userId],
    queryFn: () => api.users.get(userId),
    enabled: Boolean(userId),
  });

  const blocks = useQuery({
    queryKey: ["blocks"],
    queryFn: api.users.blocks,
  });

  const blockMutation = useMutation({
    mutationFn: (block: boolean) =>
      block ? api.users.block(userId) : api.users.unblock(userId),
    onSuccess: (_data, block) => {
      queryClient.invalidateQueries({ queryKey: ["blocks"] });
      toast(block ? t("User blocked") : t("User unblocked"), { tone: "success" });
      setConfirmBlock(false);
    },
    onError: (error) =>
      toast(t("Could not update block"), {
        description: error instanceof Error ? error.message : undefined,
        tone: "danger",
      }),
  });

  async function submitReport() {
    setReporting(true);
    try {
      await api.admin.createReport({
        target_user_id: userId,
        reason: reportReason,
        details: reportDetails.trim() || undefined,
      });
      setReportOpen(false);
      setReportDetails("");
      toast(t("Report submitted"), { tone: "success" });
    } catch (error) {
      toast(t("Could not submit report"), {
        description: error instanceof Error ? error.message : undefined,
        tone: "danger",
      });
    } finally {
      setReporting(false);
    }
  }

  async function startChat() {
    if (!userQuery.data) return;
    try {
      const detail = await createConversation.mutateAsync({
        type: "direct",
        member_ids: [userQuery.data.id],
      });
      setActiveConversationId(detail.id);
      setMobilePane("chat");
      navigate(`/app/c/${detail.id}`);
    } catch (error) {
      toast(t("Could not start conversation"), {
        description: error instanceof Error ? error.message : undefined,
        tone: "danger",
      });
    }
  }

  const user = userQuery.data;
  const isSelf = user?.id === currentUser?.id;
  const blocked = (blocks.data ?? []).some((item) => item.blocked_user_id === userId);

  if (userQuery.isLoading) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Spinner />
      </div>
    );
  }

  if (userQuery.isError || !user) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <EmptyState
          icon={<UserX className="h-6 w-6" />}
          title={t("Profile not found")}
          description={t("This account may no longer exist.")}
          action={
            <Button variant="secondary" onClick={() => navigate("/app")}>
              {t("Back to messages")}
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-canvas">
      <header className="flex h-[68px] shrink-0 items-center justify-between gap-3 border-b border-line bg-canvas px-4 md:px-6">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="sm" icon={<ArrowLeft className="h-4 w-4" />} onClick={() => navigate(-1)}>
            {t("Back")}
          </Button>
          <span className="h-4 w-px bg-line" />
          <h1 className="font-display text-2xl leading-none tracking-[-0.03em] text-ink">
            {t("Profile")}
          </h1>
        </div>
      </header>

      <div className="mx-auto w-full max-w-3xl px-4 py-8 md:px-6">
        <div className="paper-panel overflow-hidden">
          <div className="flex items-center justify-between border-b border-line px-5 py-3">
            <span className="text-[11.5px] font-medium text-muted">{t("Account")}</span>
            <span className={online ? "text-[11px] text-success" : "text-[11px] text-faint"}>
              {online
                ? presence === "away"
                  ? t("Away")
                  : presence === "dnd"
                    ? t("Do not disturb")
                    : t("Online now")
                : formatLastSeen(user.last_seen_at)}
            </span>
          </div>
          <div className="flex flex-col items-center gap-6 px-5 py-7 sm:flex-row sm:items-start sm:px-6">
            <Avatar user={user} size={96} online={online} />
            <div className="min-w-0 flex-1 text-center sm:text-left">
              <div className="flex flex-wrap items-center justify-center gap-2 sm:justify-start">
                <h2 className="font-display text-4xl leading-none tracking-[-0.04em] text-ink">
                  {user.display_name}
                </h2>
                {user.custom_status ? <Badge tone="brand">{user.custom_status}</Badge> : null}
              </div>
              <p className="mt-2 text-[11.5px] text-muted">
                @{user.username}
              </p>
              <p className="mt-4 max-w-md text-[13px] leading-relaxed text-muted">
                {user.bio || t("This person has not added a bio yet.")}
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-2 sm:justify-start">
                {isSelf ? (
                  <Button onClick={() => navigate("/app/profile")}>{t("Edit profile")}</Button>
                ) : (
                  <Button
                    icon={<MessageSquare className="h-4 w-4" />}
                    onClick={() => void startChat()}
                    loading={createConversation.isPending}
                    disabled={blocked}
                  >
                    {t("Send a message")}
                  </Button>
                )}
                {!isSelf ? (
                  <>
                    <Button
                      variant="secondary"
                      icon={<ShieldOff className="h-4 w-4" />}
                      onClick={() => (blocked ? blockMutation.mutate(false) : setConfirmBlock(true))}
                      loading={blockMutation.isPending}
                    >
                      {blocked ? t("Unblock") : t("Block")}
                    </Button>
                    <Button
                      variant="ghost"
                      icon={<Flag className="h-4 w-4" />}
                      onClick={() => setReportOpen(true)}
                      className="text-danger hover:bg-danger/10"
                    >
                      {t("Report")}
                    </Button>
                  </>
                ) : null}
              </div>
            </div>
          </div>
        </div>

        <div className="mt-4 grid border-l border-t border-line bg-surface sm:grid-cols-2">
          <div className="flex items-center gap-3 border-b border-r border-line p-4">
            <span className="flex h-8 w-8 items-center justify-center text-brand">
              <CalendarDays className="h-4 w-4" />
            </span>
            <div>
              <p className="text-[11px] text-muted">{t("Joined WinChat")}</p>
              <p className="mt-1 text-[13px] font-medium text-ink">{formatDate(user.created_at)}</p>
            </div>
          </div>
          <div className="flex items-center gap-3 border-b border-r border-line p-4">
            <span className="flex h-8 w-8 items-center justify-center text-brand">
              <Clock className="h-4 w-4" />
            </span>
            <div>
              <p className="text-[11px] text-muted">{t("Last seen")}</p>
              <p className="mt-1 text-[13px] font-medium text-ink">{formatLastSeen(user.last_seen_at)}</p>
            </div>
          </div>
        </div>

        {blocked ? (
          <p className="mt-4 border border-warning/30 border-l-2 border-l-warning bg-warning/5 px-4 py-3 text-[12px] leading-relaxed text-muted">
            {t("You have blocked this person. Direct messages are unavailable until you unblock them.")}
          </p>
        ) : null}
      </div>

      <Modal
        open={confirmBlock}
        onClose={() => setConfirmBlock(false)}
        title={t("Block @{username}", { username: user.username })}
        description={t("They will no longer be able to message you directly.")}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmBlock(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={blockMutation.isPending}
              onClick={() => blockMutation.mutate(true)}
            >
              {t("Block user")}
            </Button>
          </>
        }
      >
        <p className="text-sm leading-relaxed text-muted">
          {t("Existing conversation history stays in your list. You can unblock this person at any time from their profile.")}
        </p>
      </Modal>

      <Modal
        open={reportOpen}
        onClose={() => setReportOpen(false)}
        title={t("Report account")}
        description={t("Send this account to workspace administrators for review.")}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setReportOpen(false)}>
              {t("Cancel")}
            </Button>
            <Button variant="danger" loading={reporting} onClick={() => void submitReport()}>
              {t("Submit report")}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div>
            <label className="mb-1.5 block text-[11.5px] font-medium text-ink" htmlFor="account-report-reason">
              {t("Reason")}
            </label>
            <select
              id="account-report-reason"
              value={reportReason}
              onChange={(event) => setReportReason(event.target.value)}
              className="h-10 w-full rounded-[2px] border border-line-strong bg-surface px-3 text-sm text-ink outline-none focus:border-brand"
            >
              <option value="Spam">{t("Spam")}</option>
              <option value="Harassment">{t("Harassment")}</option>
              <option value="Inappropriate content">{t("Inappropriate content")}</option>
              <option value="Other">{t("Other")}</option>
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-[11.5px] font-medium text-ink" htmlFor="account-report-details">
              {t("Details")}
            </label>
            <textarea
              id="account-report-details"
              value={reportDetails}
              onChange={(event) => setReportDetails(event.target.value)}
              rows={3}
              maxLength={2000}
              placeholder={t("Optional context for the administrators")}
              className="w-full resize-none rounded-[2px] border border-line-strong bg-surface px-3 py-2 text-sm text-ink outline-none placeholder:text-faint focus:border-brand"
            />
          </div>
        </div>
      </Modal>
    </div>
  );
}
