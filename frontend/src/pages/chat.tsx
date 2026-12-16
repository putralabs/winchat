import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams } from "react-router-dom";
import {
  AlertCircle,
  ArrowDown,
  MessageSquarePlus,
  MessagesSquare,
  Search,
  Users,
} from "lucide-react";
import type { Attachment, Message, TypingEntry } from "../types";
import { useConversation, useConversations, useDeleteMessage, useEditMessage, useMarkRead, useMessages, usePinMessage, useReactToMessage, useSendMessage } from "../hooks/data";
import { api } from "../lib/api";
import { conversationName } from "../lib/conversation";
import { realtime } from "../lib/ws";
import { useRealtimeStore } from "../stores/realtime";
import { useAuthStore } from "../stores/auth";
import { useUiStore } from "../stores/ui";
import { toast } from "../stores/toast";
import { useI18n } from "../lib/i18n";
import { cn } from "../lib/utils";
import { ChatHeader, ChatSkeleton, ThreadPanel } from "../components/chat";
import { Composer } from "../components/composer";
import { DaySeparator, MessageItem, TypingIndicator } from "../components/message";
import { ContextPanel } from "../components/context";
import { ImageLightbox } from "../components/media";
import { Avatar, Button, EmptyState, Modal, Spinner } from "../components/ui";

const EMPTY_TYPING: Record<string, TypingEntry> = {};

export function ChatPage() {
  const { t, formatDayLabel } = useI18n();
  const { conversationId = "" } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const currentUser = useAuthStore((state) => state.user);
  const timeFormat = currentUser?.settings?.time_format ?? "24h";
  const conversationQuery = useConversation(conversationId || null);
  const conversationsQuery = useConversations();
  const messagesQuery = useMessages(conversationId || null);
  const sendMessage = useSendMessage(conversationId);
  const editMessage = useEditMessage();
  const deleteMessage = useDeleteMessage(conversationId);
  const reactToMessage = useReactToMessage(conversationId);
  const pinMessage = usePinMessage(conversationId);
  const markRead = useMarkRead(conversationId);
  const typingEntry = useRealtimeStore((state) => state.typing[conversationId]);
  const typing = typingEntry ?? EMPTY_TYPING;
  const contextOpen = useUiStore((state) => state.contextOpen);
  const contextTab = useUiStore((state) => state.contextTab);
  const setContextTab = useUiStore((state) => state.setContextTab);
  const toggleContext = useUiStore((state) => state.toggleContext);
  const threadId = useUiStore((state) => state.threadId);
  const setThreadId = useUiStore((state) => state.setThreadId);
  const setMobilePane = useUiStore((state) => state.setMobilePane);

  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [editing, setEditing] = useState<Message | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Message | null>(null);
  const [reportTarget, setReportTarget] = useState<Message | null>(null);
  const [reportReason, setReportReason] = useState("Spam");
  const [reportDetails, setReportDetails] = useState("");
  const [reporting, setReporting] = useState(false);
  const [forwardTarget, setForwardTarget] = useState<Message | null>(null);
  const [forwardTo, setForwardTo] = useState<string>("");
  const [forwarding, setForwarding] = useState(false);
  const [lightbox, setLightbox] = useState<Attachment | null>(null);
  const [nearBottom, setNearBottom] = useState(true);
  const [openMenu, setOpenMenu] = useState<{ id: string; space: number } | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const lastMessageId = useRef<string | null>(null);
  const lastReadSequence = useRef(0);
  const nearBottomRef = useRef(true);

  const conversation = conversationQuery.data;
  const messages = useMemo(() => {
    if (!messagesQuery.data) return [] as Message[];
    return [...messagesQuery.data.pages].reverse().flat();
  }, [messagesQuery.data]);

  useEffect(() => {
    setMobilePane("chat");
    setThreadId(null);
    setReplyTo(null);
    setEditing(null);
    setLightbox(null);
    setOpenMenu(null);
    lastMessageId.current = null;
    lastReadSequence.current = 0;
    nearBottomRef.current = true;
    setNearBottom(true);
    if (typeof window !== "undefined" && window.innerWidth < 1280) {
      toggleContext(false);
    }
  }, [conversationId, setMobilePane, setThreadId, toggleContext]);

  useEffect(() => {
    const last = messages[messages.length - 1];
    if (!last) return;
    const element = scrollRef.current;
    const previousId = lastMessageId.current;
    lastMessageId.current = last.id;
    if (!element) return;

    if (!previousId) {
      element.scrollTop = element.scrollHeight;
      return;
    }
    if (previousId === last.id) return;
    if (nearBottomRef.current || last.sender_id === currentUser?.id) {
      window.requestAnimationFrame(() => {
        element.scrollTop = element.scrollHeight;
      });
    }
  }, [currentUser?.id, messages]);

  useEffect(() => {
    const last = messages[messages.length - 1];
    if (!last || !conversationId) return;
    if (last.sequence_number > lastReadSequence.current) {
      lastReadSequence.current = last.sequence_number;
      markRead.mutate(last.sequence_number);
    }
  }, [conversationId, markRead, messages]);

  useEffect(() => {
    if (conversationId) {
      realtime.send("conversation.join", { conversation_id: conversationId });
    }
  }, [conversationId]);

  useEffect(() => {
    setMobilePane("chat");
  }, [setMobilePane]);

  const handleMenuOpenChange = useCallback((messageId: string, open: boolean) => {
    setOpenMenu((current) => {
      if (open) return { id: messageId, space: 0 };
      return current?.id === messageId ? null : current;
    });
  }, []);

  useLayoutEffect(() => {
    if (!openMenu) return;
    const element = scrollRef.current;
    if (!element) return;
    const menu = element.querySelector<HTMLElement>("[data-message-menu]");
    if (!menu) return;
    const menuRect = menu.getBoundingClientRect();
    const elementRect = element.getBoundingClientRect();
    const overflow = menuRect.bottom + 12 - elementRect.bottom;
    if (overflow <= 0) return;
    const wrapper = element.firstElementChild as HTMLElement | null;
    if (!wrapper) return;
    const menuBottom = menuRect.bottom - elementRect.top + element.scrollTop;
    const extra = Math.max(0, Math.ceil(menuBottom + 12 - wrapper.offsetHeight));
    if (extra > openMenu.space) {
      setOpenMenu((current) =>
        current?.id === openMenu.id ? { ...current, space: extra } : current,
      );
      return;
    }
    element.scrollTop += overflow;
  }, [openMenu]);

  function handleScroll() {
    const element = scrollRef.current;
    if (!element) return;
    const distance = element.scrollHeight - element.scrollTop - element.clientHeight;
    const atBottom = distance < 120;
    nearBottomRef.current = atBottom;
    setNearBottom(atBottom);
  }

  async function loadEarlier() {
    const element = scrollRef.current;
    if (!element || !messagesQuery.hasNextPage) return;
    const previousHeight = element.scrollHeight;
    await messagesQuery.fetchNextPage();
    window.requestAnimationFrame(() => {
      element.scrollTop += element.scrollHeight - previousHeight;
    });
  }

  function scrollToBottom() {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }

  function openContext(tab: typeof contextTab) {
    setContextTab(tab);
  }

  async function handleSend(payload: Parameters<typeof sendMessage.mutateAsync>[0]) {
    if (editing) {
      await editMessage.mutateAsync({
        messageId: editing.id,
        content: payload.content ?? "",
      });
      return;
    }
    await sendMessage.mutateAsync(payload);
    setNearBottom(true);
    nearBottomRef.current = true;
  }

  function handleDelete(message: Message) {
    setDeleteTarget(message);
  }

  async function confirmForward() {
    if (!forwardTarget || !forwardTo) return;
    setForwarding(true);
    try {
      await api.messages.forward(forwardTarget.id, [forwardTo]);
      toast(t("Message forwarded"), { tone: "success" });
      setForwardTarget(null);
      setForwardTo("");
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
    } catch (error) {
      toast(t("Could not forward message"), {
        description: error instanceof Error ? error.message : undefined,
        tone: "danger",
      });
    } finally {
      setForwarding(false);
    }
  }

  async function confirmReport() {
    if (!reportTarget) return;
    setReporting(true);
    try {
      await api.admin.createReport({
        message_id: reportTarget.id,
        reason: reportReason,
        details: reportDetails.trim() || undefined,
      });
      setReportTarget(null);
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

  function confirmDelete() {
    if (!deleteTarget) return;
    deleteMessage.mutate(deleteTarget.id, {
      onSuccess: () => {
        toast(t("Message deleted"), { tone: "success" });
        setDeleteTarget(null);
      },
    });
  }

  function handleReact(message: Message, emoji: string) {
    reactToMessage.mutate({ messageId: message.id, emoji });
  }

  function handlePin(message: Message) {
    pinMessage.mutate(
      { messageId: message.id, pinned: !message.pinned_at },
      {
        onSuccess: () =>
          toast(message.pinned_at ? t("Message unpinned") : t("Message pinned"), { tone: "success" }),
      },
    );
  }

  const typingNames = Object.values(typing)
    .filter(
      (entry) =>
        entry.typing &&
        entry.expires_at > Date.now() &&
        entry.user_id !== currentUser?.id,
    )
    .map((entry) => entry.display_name);

  if (!conversationId) {
    return (
      <EmptyState
        icon={<MessagesSquare className="h-6 w-6" />}
        title={t("Choose a conversation")}
        description={t("Select a chat from the list to start messaging.")}
      />
    );
  }

  if (conversationQuery.isLoading || !conversation) {
    if (conversationQuery.isError) {
      return (
        <div className="flex flex-1 items-center justify-center">
          <EmptyState
            icon={<AlertCircle className="h-6 w-6" />}
            title={t("Conversation unavailable")}
            description={t("It may have been deleted, or you may no longer be a member.")}
            action={
              <Button variant="secondary" onClick={() => navigate("/app")}>
                {t("Back to messages")}
              </Button>
            }
          />
        </div>
      );
    }
    return <ChatSkeleton />;
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-canvas">
      <ChatHeader
        conversation={conversation}
        onBack={() => {
          setMobilePane("list");
          navigate("/app");
        }}
        onOpenContext={openContext}
      />

      <div className="flex min-h-0 flex-1">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div
            ref={scrollRef}
            onScroll={handleScroll}
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
          >
            <div
              className="mx-auto flex w-full max-w-4xl flex-col pb-2 pt-3"
              style={
                openMenu?.space
                  ? { paddingBottom: `calc(0.5rem + ${openMenu.space}px)` }
                  : undefined
              }
            >
              {messagesQuery.hasNextPage ? (
                <div className="flex justify-center py-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={messagesQuery.isFetchingNextPage}
                    onClick={() => void loadEarlier()}
                  >
                    {t("Load earlier messages")}
                  </Button>
                </div>
              ) : null}

              {messagesQuery.isLoading ? (
                <div className="flex justify-center py-10">
                  <Spinner />
                </div>
              ) : messages.length === 0 ? (
                <div className="px-4 py-10">
                  <EmptyState
                    icon={<MessageSquarePlus className="h-6 w-6" />}
                    title={t("No messages yet")}
                    description={t("Send the first message and start the conversation.")}
                  />
                </div>
              ) : (
                messages.map((message, index) => {
                  const previous = index > 0 ? messages[index - 1] : undefined;
                  const showDay =
                    !previous ||
                    new Date(previous.created_at).toDateString() !==
                      new Date(message.created_at).toDateString();
                  return (
                    <div key={message.id}>
                      {showDay ? <DaySeparator date={formatDayLabel(message.created_at)} /> : null}
                      <MessageItem
                        message={message}
                        conversation={conversation}
                        currentUserId={currentUser?.id ?? ""}
                        previous={showDay ? undefined : previous}
                        timeFormat={timeFormat}
                        canModerate={conversation.capabilities.delete_messages}
                        canPin={conversation.capabilities.pin_messages}
                        onReply={(target) => {
                          setEditing(null);
                          setReplyTo(target);
                        }}
                        onForward={(target) => {
                          setForwardTo("");
                          setForwardTarget(target);
                        }}
                        onEdit={(target) => {
                          setReplyTo(null);
                          setEditing(target);
                        }}
                        onDelete={handleDelete}
                        onReport={setReportTarget}
                        onPin={handlePin}
                        onReact={handleReact}
                        onOpenThread={(target) => setThreadId(target.id)}
                        onOpenImage={(attachment) => setLightbox(attachment)}
                        onMenuOpenChange={handleMenuOpenChange}
                        actionsLocked={Boolean(openMenu)}
                        onRetry={(target) => {
                          void sendMessage
                            .mutateAsync({
                              content: target.content,
                              message_type: target.message_type,
                              client_id: target.client_id ?? crypto.randomUUID(),
                            })
                            .catch(() => undefined);
                        }}
                      />
                    </div>
                  );
                })
              )}
              <div ref={bottomRef} className="h-2" />
            </div>
          </div>

          {!nearBottom ? (
            <div className="pointer-events-none relative">
              <button
                type="button"
                onClick={scrollToBottom}
                className="press pointer-events-auto absolute -top-12 right-5 flex h-9 w-9 items-center justify-center rounded-[2px] border border-line-strong bg-surface text-muted shadow-lg transition-colors hover:border-ink hover:text-ink"
                aria-label={t("Scroll to latest messages")}
              >
                <ArrowDown className="h-4 w-4" />
              </button>
            </div>
          ) : null}

          <TypingIndicator names={typingNames} />

          {conversation.capabilities.send_messages ? (
            <Composer
              conversation={conversation}
              replyingTo={replyTo}
              editing={editing}
              onSend={handleSend}
              onCancelReply={() => setReplyTo(null)}
              onCancelEdit={() => setEditing(null)}
            />
          ) : (
            <div className="border-t border-line bg-surface px-5 py-4 text-center text-xs text-muted">
              {t("Only group admins can send messages right now.")}
            </div>
          )}
        </div>

        <ContextPanel
          conversation={conversation}
          open={contextOpen}
          onClose={() => toggleContext(false)}
          onOpenImage={(attachment) => setLightbox(attachment)}
        />
      </div>

      {threadId ? (
        <ThreadPanel
          rootId={threadId}
          conversation={conversation}
          onClose={() => setThreadId(null)}
          onOpenImage={(attachment) => setLightbox(attachment)}
        />
      ) : null}

      <ImageLightbox attachment={lightbox} onClose={() => setLightbox(null)} />

      <Modal
        open={Boolean(forwardTarget)}
        onClose={() => setForwardTarget(null)}
        title={t("Forward message")}
        description={t("Send a copy of this message to another conversation.")}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setForwardTarget(null)}>
              {t("Cancel")}
            </Button>
            <Button
              loading={forwarding}
              disabled={!forwardTo}
              onClick={() => void confirmForward()}
            >
              {t("Forward")}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="border border-line bg-surface-2/50 p-3">
            <p className="line-clamp-3 text-xs leading-relaxed text-muted">
              {forwardTarget?.content || t("Attachment")}
            </p>
          </div>
          <div className="max-h-64 space-y-1 overflow-y-auto">
            {(conversationsQuery.data ?? []).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setForwardTo(item.id)}
                className={cn(
                  "flex w-full items-center gap-2 border px-3 py-2 text-left text-sm transition-colors",
                  forwardTo === item.id
                    ? "border-brand bg-brand-soft text-ink"
                    : "border-line text-muted hover:bg-surface-2",
                )}
              >
                <Avatar
                  user={item.type === "direct" ? item.other_user : undefined}
                  name={conversationName(item)}
                  src={item.type === "group" ? item.avatar_url : undefined}
                  size={28}
                />
                <span className="truncate">{conversationName(item)}</span>
              </button>
            ))}
          </div>
        </div>
      </Modal>

      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title={t("Delete message")}
        description={t("This removes the message for everyone in the conversation.")}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleteTarget(null)}>
              {t("Cancel")}
            </Button>
            <Button variant="danger" loading={deleteMessage.isPending} onClick={confirmDelete}>
              {t("Delete")}
            </Button>
          </>
        }
      >
        <div className="flex items-start gap-3 border border-line bg-surface-2/50 p-3">
          <Avatar user={deleteTarget?.sender} size={30} />
          <p className="line-clamp-3 text-xs leading-relaxed text-muted">
            {deleteTarget?.content || t("Attachment")}
          </p>
        </div>
      </Modal>

      <Modal
        open={Boolean(reportTarget)}
        onClose={() => setReportTarget(null)}
        title={t("Report message")}
        description={t("Send this message to workspace administrators for review.")}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setReportTarget(null)}>
              {t("Cancel")}
            </Button>
            <Button variant="danger" loading={reporting} onClick={() => void confirmReport()}>
              {t("Submit report")}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="border border-line bg-surface-2/50 p-3">
            <p className="line-clamp-3 text-xs leading-relaxed text-muted">
              {reportTarget?.content || t("Attachment")}
            </p>
          </div>
          <div>
            <label className="mb-1.5 block text-[11.5px] font-medium text-ink" htmlFor="report-reason">
              {t("Reason")}
            </label>
            <select
              id="report-reason"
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
            <label className="mb-1.5 block text-[11.5px] font-medium text-ink" htmlFor="report-details">
              {t("Details")}
            </label>
            <textarea
              id="report-details"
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
