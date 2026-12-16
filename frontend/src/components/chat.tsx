import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  BellOff,
  Info,
  MessagesSquare,
  Pin,
  Search,
  X,
} from "lucide-react";
import { api, type SendMessagePayload } from "../lib/api";
import { appendMessageToCache } from "../lib/cache";
import { conversationName, conversationOnline, isMuted } from "../lib/conversation";
import { useI18n } from "../lib/i18n";
import { cn } from "../lib/utils";
import { useThread } from "../hooks/data";
import { useAuthStore } from "../stores/auth";
import { useRealtimeStore } from "../stores/realtime";
import { useUiStore, type ContextTab } from "../stores/ui";
import { toast } from "../stores/toast";
import type { Attachment, ConversationDetail } from "../types";
import { Composer } from "./composer";
import { ThreadRow } from "./message";
import { Avatar, EmptyState, IconButton, Skeleton, Spinner, Tooltip } from "./ui";

export function ChatHeader({
  conversation,
  onBack,
  onOpenContext,
}: {
  conversation: ConversationDetail;
  onBack: () => void;
  onOpenContext: (tab: ContextTab) => void;
}) {
  const { t, formatLastSeen, tp } = useI18n();
  const online = useRealtimeStore((state) => state.online);
  const presence = useRealtimeStore((state) => state.presence);
  const setSearchOpen = useUiStore((state) => state.setSearchOpen);
  const toggleContext = useUiStore((state) => state.toggleContext);
  const contextOpen = useUiStore((state) => state.contextOpen);
  const contextTab = useUiStore((state) => state.contextTab);
  const name = conversationName(conversation);
  const onlineNow = conversationOnline(conversation, online);
  const muted = isMuted(conversation);
  const presenceState = conversation.other_user
    ? presence[conversation.other_user.id]
    : undefined;

  const status =
    conversation.type === "direct"
      ? onlineNow
        ? presenceState === "away"
          ? t("Away")
          : presenceState === "dnd"
            ? t("Do not disturb")
            : t("Online")
        : formatLastSeen(conversation.other_user?.last_seen_at ?? null)
      : `${conversation.member_count} ${tp("member", "members", conversation.member_count)}`;

  return (
    <header className="flex h-[68px] shrink-0 items-center gap-2 border-b border-line bg-canvas px-3 md:px-5">
      <IconButton label={t("Back to conversations")} className="md:hidden" onClick={onBack}>
        <ArrowLeft className="h-4 w-4" />
      </IconButton>

      <button
        type="button"
        onClick={() => onOpenContext("info")}
        className="flex min-w-0 flex-1 items-center gap-3 px-1 py-1 text-left transition-colors hover:bg-surface/60"
      >
        <Avatar
          user={conversation.type === "direct" ? conversation.other_user : undefined}
          name={name}
          src={conversation.type === "group" ? conversation.avatar_url : undefined}
          size={36}
          online={onlineNow}
        />
        <span className="min-w-0">
          <span className="flex items-center gap-1.5">
            <span className="truncate font-display text-[20px] leading-tight tracking-[-0.02em] text-ink">
              {name}
            </span>
            {muted ? <BellOff className="h-3 w-3 shrink-0 text-faint" /> : null}
          </span>
          <span
            className={cn(
              "block truncate text-[11px]",
              onlineNow ? "text-success" : "text-muted",
            )}
          >
            {status}
          </span>
        </span>
      </button>

      <div className="flex items-center gap-0.5">
        <Tooltip label={t("Search messages")}>
          <IconButton label={t("Search messages")} onClick={() => setSearchOpen(true)}>
            <Search className="h-4 w-4" />
          </IconButton>
        </Tooltip>
        <Tooltip label={t("Pinned messages")}>
          <IconButton label={t("Pinned messages")} onClick={() => onOpenContext("pinned")}>
            <Pin className="h-4 w-4" />
          </IconButton>
        </Tooltip>
        <Tooltip label={t("Conversation details")}>
          <IconButton
            label={t("Conversation details")}
            active={contextOpen}
            onClick={() => {
              if (contextOpen && contextTab === "info") toggleContext(false);
              else onOpenContext("info");
            }}
          >
            <Info className="h-4 w-4" />
          </IconButton>
        </Tooltip>
      </div>
    </header>
  );
}

export function ThreadPanel({
  rootId,
  conversation,
  onClose,
  onOpenImage,
}: {
  rootId: string;
  conversation: ConversationDetail;
  onClose: () => void;
  onOpenImage: (attachment: Attachment) => void;
}) {
  const { t, tp } = useI18n();
  const queryClient = useQueryClient();
  const currentUser = useAuthStore((state) => state.user);
  const timeFormat = currentUser?.settings?.time_format ?? "24h";
  const thread = useThread(rootId);
  const root = thread.data?.find((message) => message.id === rootId) ?? thread.data?.[0];
  const replies = thread.data?.filter((message) => message.id !== rootId) ?? [];

  const send = useMutation({
    mutationFn: (payload: SendMessagePayload) => api.messages.send(conversation.id, payload),
    onSuccess: (message) => {
      queryClient.invalidateQueries({ queryKey: ["thread", rootId] });
      appendMessageToCache(queryClient, message, currentUser?.id);
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
    },
    onError: (error) =>
      toast("Could not send reply", {
        description: error instanceof Error ? error.message : undefined,
        tone: "danger",
      }),
  });

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <button
        type="button"
        aria-label={t("Close thread")}
        onClick={onClose}
        className="absolute inset-0 bg-black/45 animate-fade-in"
      />
      <aside className="relative z-10 flex h-full w-full max-w-lg animate-slide-in flex-col border-l border-line bg-canvas shadow-[-30px_0_80px_-40px_rgba(0,0,0,0.8)]">
        <header className="flex h-[68px] shrink-0 items-center justify-between border-b border-line px-4">
          <div>
            <h2 className="font-display text-2xl leading-none tracking-[-0.03em] text-ink">{t("Thread")}</h2>
            <p className="mt-1 text-[11px] text-muted">{conversationName(conversation)}</p>
          </div>
          <IconButton label={t("Close thread")} onClick={onClose}>
            <X className="h-4 w-4" />
          </IconButton>
        </header>

        <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
          {thread.isLoading ? (
            <div className="flex justify-center py-10">
              <Spinner />
            </div>
          ) : !root ? (
            <EmptyState
              icon={<MessagesSquare className="h-6 w-6" />}
              title={t("Thread not found")}
              description={t("This message may have been deleted.")}
            />
          ) : (
            <>
              <ThreadRow
                message={root}
                currentUserId={currentUser?.id ?? ""}
                timeFormat={timeFormat}
                onOpenImage={onOpenImage}
              />
              <div className="flex items-center gap-3">
                <span className="h-px flex-1 bg-line" />
                <span className="text-[11px] text-muted">
                  {replies.length} {tp("reply", "replies", replies.length)}
                </span>
                <span className="h-px flex-1 bg-line" />
              </div>
              {replies.length === 0 ? (
                <p className="py-6 text-center text-xs text-muted">
                  {t("No replies yet. Start the conversation.")}
                </p>
              ) : (
                <div className="space-y-3">
                  {replies.map((message) => (
                    <ThreadRow
                      key={message.id}
                      message={message}
                      currentUserId={currentUser?.id ?? ""}
                      timeFormat={timeFormat}
                      onOpenImage={onOpenImage}
                    />
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        <div className="shrink-0 border-t border-line bg-canvas">
          <Composer
            conversation={conversation}
            threadRootId={rootId}
            onSend={async (payload) => {
              await send.mutateAsync(payload);
            }}
            onCancelReply={() => undefined}
            onCancelEdit={() => undefined}
            compact
          />
        </div>
      </aside>
    </div>
  );
}

export function ChatSkeleton() {
  return (
    <div className="flex h-full flex-1 flex-col">
      <div className="flex h-[68px] items-center gap-3 border-b border-line px-4">
        <Skeleton className="h-9 w-9 rounded-[3px]" />
        <div className="space-y-1.5">
          <Skeleton className="h-3 w-32" />
          <Skeleton className="h-2.5 w-20" />
        </div>
      </div>
      <div className="flex-1 space-y-4 p-5">
        {Array.from({ length: 7 }).map((_, index) => (
          <div key={index} className={cn("flex gap-2.5", index % 3 === 0 && "flex-row-reverse")}>
            <Skeleton className="h-8 w-8 shrink-0 rounded-[3px]" />
            <Skeleton
              className={cn("h-14 rounded-[3px]", index % 2 === 0 ? "w-64" : "w-48")}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
