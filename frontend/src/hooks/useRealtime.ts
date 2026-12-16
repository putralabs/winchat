import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { playNotificationSound, showDesktopNotification } from "../lib/notifications";
import {
  appendMessageToCache,
  collectConversationCursors,
  markMessageDeleted,
  mergeMessagesIntoCache,
  patchDeliveredInCache,
  patchMessageInCache,
  patchReactionsInCache,
} from "../lib/cache";
import { realtime } from "../lib/ws";
import { useAuthStore } from "../stores/auth";
import { useRealtimeStore } from "../stores/realtime";
import { useUiStore } from "../stores/ui";
import { toast } from "../stores/toast";
import type { ConversationDetail, Message, PresenceState, SocketEnvelope } from "../types";

function isCurrentConversation(conversationId: string) {
  return useUiStore.getState().activeConversationId === conversationId;
}

export function useRealtime() {
  const { t } = useI18n();
  const accessToken = useAuthStore((state) => state.accessToken);
  const queryClient = useQueryClient();
  const setPresence = useRealtimeStore((state) => state.setPresence);
  const setOnlineBatch = useRealtimeStore((state) => state.setOnlineBatch);
  const setPresenceBatch = useRealtimeStore((state) => state.setPresenceBatch);
  const setTyping = useRealtimeStore((state) => state.setTyping);
  const clearTyping = useRealtimeStore((state) => state.clearTyping);
  const setConnected = useRealtimeStore((state) => state.setConnected);

  useEffect(() => {
    if (!accessToken) {
      realtime.disconnect();
      return;
    }

    realtime.connect(accessToken);

    const unsubscribe = realtime.subscribe((envelope: SocketEnvelope) => {
      const currentUser = useAuthStore.getState().user;

      switch (envelope.event) {
        case "socket.status": {
          setConnected(Boolean((envelope.data as { connected?: boolean }).connected));
          break;
        }
        case "ready": {
          const data = envelope.data as {
            online_user_ids?: string[];
            presence_states?: { user_id: string; presence: PresenceState }[];
          };
          setOnlineBatch(data.online_user_ids ?? []);
          if (data.presence_states) setPresenceBatch(data.presence_states);
          const cursors = collectConversationCursors(queryClient);
          if (cursors.length > 0) {
            realtime.send("sync", { cursors });
          }
          queryClient.invalidateQueries({ queryKey: ["conversations"] });
          queryClient.invalidateQueries({ queryKey: ["notifications"] });
          break;
        }
        case "sync.result": {
          const data = envelope.data as {
            available?: boolean;
            conversations?: {
              conversation_id: string;
              messages?: Message[];
              truncated?: boolean;
            }[];
          };
          if (data.available === false) {
            queryClient.invalidateQueries({ queryKey: ["messages"] });
            break;
          }
          let refreshThreads = false;
          for (const item of data.conversations ?? []) {
            const synced = item.messages ?? [];
            if (synced.length > 0) mergeMessagesIntoCache(queryClient, synced);
            if (item.truncated) {
              queryClient.invalidateQueries({ queryKey: ["messages", item.conversation_id] });
            }
            if (synced.some((message) => message.thread_root_id)) refreshThreads = true;
          }
          if (refreshThreads) queryClient.invalidateQueries({ queryKey: ["thread"] });
          break;
        }
        case "presence.updated": {
          const data = envelope.data as {
            user_id?: string;
            presence?: string;
            last_seen_at?: string;
            custom_status?: string;
          };
          if (data.user_id) {
            const presence = data.presence as PresenceState | undefined;
            setPresence(
              data.user_id,
              presence === "away" || presence === "dnd" || presence === "online"
                ? presence
                : "offline",
            );
          }
          break;
        }
        case "typing.updated": {
          const data = envelope.data as {
            conversation_id?: string;
            user_id?: string;
            display_name?: string;
            typing?: boolean;
          };
          if (!data.conversation_id || !data.user_id) break;
          if (data.user_id === currentUser?.id) break;
          if (data.typing) {
            setTyping(data.conversation_id, {
              user_id: data.user_id,
              display_name: data.display_name ?? "Someone",
              typing: true,
              expires_at: Date.now() + 4500,
            });
            window.setTimeout(() => {
              clearTyping(data.conversation_id as string, data.user_id as string);
            }, 4500);
          } else {
            clearTyping(data.conversation_id, data.user_id);
          }
          break;
        }
        case "message.new": {
          const message = envelope.data as unknown as Message;
          if (!message?.id || !message.conversation_id) break;
          appendMessageToCache(queryClient, message, currentUser?.id);
          if (message.thread_root_id) {
            queryClient.invalidateQueries({ queryKey: ["thread", message.thread_root_id] });
          }
          queryClient.invalidateQueries({ queryKey: ["notifications"] });
          if (!isCurrentConversation(message.conversation_id) && message.sender_id !== currentUser?.id) {
            const conversation = queryClient
              .getQueryData<import("../types").ConversationSummary[]>(["conversations"])
              ?.find((item) => item.id === message.conversation_id);
            const preferences = currentUser?.settings?.notifications;
            const isGroup = conversation?.type === "group";
            if (!isGroup || preferences?.groups !== false) {
              const title = isGroup
                ? t("New message in {name}", { name: conversation?.name ?? t("group") })
                : t("New message from {name}", {
                    name: message.sender?.display_name ?? t("someone"),
                  });
              const preview =
                preferences?.preview === false
                  ? t("New message")
                  : message.content.slice(0, 90) || t("Sent an attachment");
              toast(title, { description: preview });
              if (preferences?.sound !== false) playNotificationSound();
              if (preferences?.desktop !== false) {
                showDesktopNotification(title, preview, message.conversation_id);
              }
            }
          }
          if (isCurrentConversation(message.conversation_id) && message.sender_id !== currentUser?.id) {
            api.messages.read(message.conversation_id, message.sequence_number).catch(() => undefined);
          }
          break;
        }
        case "message.delivered": {
          const data = envelope.data as {
            conversation_id?: string;
            message_id?: string;
            delivered_at?: string;
          };
          if (data.conversation_id && data.message_id && data.delivered_at) {
            patchDeliveredInCache(
              queryClient,
              data.conversation_id,
              data.message_id,
              data.delivered_at,
            );
          }
          break;
        }
        case "message.updated": {
          const message = envelope.data as unknown as Message;
          if (message?.id) patchMessageInCache(queryClient, message);
          if (message?.thread_root_id) {
            queryClient.invalidateQueries({ queryKey: ["thread", message.thread_root_id] });
          }
          break;
        }
        case "message.deleted": {
          const data = envelope.data as { message_id?: string; conversation_id?: string };
          if (data.message_id && data.conversation_id) {
            markMessageDeleted(queryClient, data.conversation_id, data.message_id);
            queryClient.invalidateQueries({ queryKey: ["thread"] });
          }
          break;
        }
        case "message.reaction.updated": {
          const data = envelope.data as {
            message_id?: string;
            conversation_id?: string;
            reactions?: Message["reactions"];
          };
          if (data.message_id && data.conversation_id && data.reactions) {
            patchReactionsInCache(
              queryClient,
              data.conversation_id,
              data.message_id,
              data.reactions,
              currentUser?.id,
            );
            queryClient.invalidateQueries({ queryKey: ["thread"] });
          }
          break;
        }
        case "message.read": {
          const data = envelope.data as { conversation_id?: string; sequence?: number };
          if (data.conversation_id) {
            const sequence = data.sequence ?? 0;
            queryClient.setQueryData<import("../types").ConversationSummary[]>(
              ["conversations"],
              (list) =>
                list?.map((item) =>
                  item.id === data.conversation_id
                    ? {
                        ...item,
                        last_read_sequence: Math.max(item.last_read_sequence, sequence),
                      }
                    : item,
                ),
            );
            queryClient.setQueryData<ConversationDetail>(
              ["conversation", data.conversation_id],
              (conversation) =>
                conversation
                  ? {
                      ...conversation,
                      members: conversation.members.map((member) =>
                        member.user_id === (envelope.data as { user_id?: string }).user_id
                          ? {
                              ...member,
                              last_read_sequence: Math.max(member.last_read_sequence, sequence),
                            }
                          : member,
                      ),
                    }
                  : conversation,
            );
          }
          break;
        }
        case "conversation.updated": {
          const data = envelope.data as { conversation_id?: string };
          queryClient.invalidateQueries({ queryKey: ["conversations"] });
          if (data.conversation_id) {
            queryClient.invalidateQueries({ queryKey: ["conversation", data.conversation_id] });
            queryClient.invalidateQueries({ queryKey: ["conversationMembers", data.conversation_id] });
          }
          break;
        }
        case "notification.new": {
          queryClient.invalidateQueries({ queryKey: ["notifications"] });
          break;
        }
        case "error": {
          const data = envelope.data as { message?: string };
          if (data.message) toast("Realtime event failed", { description: data.message, tone: "danger" });
          break;
        }
        default:
          break;
      }
    });

    return () => {
      unsubscribe();
    };
  }, [
    accessToken,
    clearTyping,
    queryClient,
    setConnected,
    setPresence,
    setPresenceBatch,
    setOnlineBatch,
    setTyping,
    t,
  ]);
}
