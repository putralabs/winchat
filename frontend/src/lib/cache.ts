import type { InfiniteData, QueryClient } from "@tanstack/react-query";
import { useUiStore } from "../stores/ui";
import type { ConversationSummary, Message } from "../types";

type MessagePages = InfiniteData<Message[], number | null>;

export function appendMessageToCache(
  queryClient: QueryClient,
  message: Message,
  currentUserId?: string,
) {
  queryClient.setQueryData<MessagePages>(["messages", message.conversation_id], (data) => {
    if (!data) return data;
    const pages = data.pages.map((page, index) => {
      const cleaned = page.filter(
        (item) =>
          item.id !== message.id &&
          !(
            item.status === "sending" &&
            item.sender_id === message.sender_id &&
            item.content === message.content &&
            currentUserId === message.sender_id
          ),
      );
      return index === 0 ? [...cleaned, message] : cleaned;
    });
    return { ...data, pages };
  });

  queryClient.setQueryData<ConversationSummary[]>(["conversations"], (list) => {
    if (!list) return list;
    const index = list.findIndex((item) => item.id === message.conversation_id);
    if (index === -1) return list;
    const conversation = list[index];
    const active = useUiStore.getState().activeConversationId === message.conversation_id;
    const mine = message.sender_id === currentUserId;
    const unread = active || mine ? conversation.unread_count : conversation.unread_count + 1;

    const updated: ConversationSummary = {
      ...conversation,
      last_message_at: message.created_at,
      unread_count: unread,
      last_message: {
        content: message.deleted_at ? "This message was deleted" : message.content,
        message_type: message.message_type,
        sender_name: message.sender?.display_name ?? "Unknown",
        deleted: Boolean(message.deleted_at),
      },
    };

    return [updated, ...list.slice(0, index), ...list.slice(index + 1)];
  });
}

export function patchMessageInCache(queryClient: QueryClient, message: Message) {
  queryClient.setQueryData<MessagePages>(["messages", message.conversation_id], (data) => {
    if (!data) return data;
    return {
      ...data,
      pages: data.pages.map((page) =>
        page.map((item) => (item.id === message.id ? { ...item, ...message } : item)),
      ),
    };
  });
  queryClient.setQueryData<Message[]>(["thread", message.id], (items) =>
    items?.map((item) => (item.id === message.id ? { ...item, ...message } : item)),
  );
}

export function patchDeliveredInCache(
  queryClient: QueryClient,
  conversationId: string,
  messageId: string,
  deliveredAt: string,
) {
  const mutate = (item: Message): Message =>
    item.id === messageId ? { ...item, delivered_at: deliveredAt } : item;

  queryClient.setQueryData<MessagePages>(["messages", conversationId], (data) => {
    if (!data) return data;
    return { ...data, pages: data.pages.map((page) => page.map(mutate)) };
  });
  queryClient.setQueryData<Message[]>(["thread", messageId], (items) => items?.map(mutate));
}

export function markMessageDeleted(queryClient: QueryClient, conversationId: string, messageId: string) {
  const mutate = (item: Message): Message =>
    item.id === messageId
      ? {
          ...item,
          content: "",
          deleted_at: new Date().toISOString(),
          reactions: [],
          attachments: [],
        }
      : item;

  queryClient.setQueryData<MessagePages>(["messages", conversationId], (data) => {
    if (!data) return data;
    return { ...data, pages: data.pages.map((page) => page.map(mutate)) };
  });
  queryClient.setQueryData<Message[]>(["thread", messageId], (items) => items?.map(mutate));
}

export function patchReactionsInCache(
  queryClient: QueryClient,
  conversationId: string,
  messageId: string,
  reactions: Message["reactions"],
  currentUserId?: string,
) {
  const resolved = currentUserId
    ? reactions.map((reaction) => ({
        ...reaction,
        reacted_by_me: reaction.users.includes(currentUserId),
      }))
    : reactions;
  const mutate = (item: Message): Message =>
    item.id === messageId ? { ...item, reactions: resolved } : item;

  queryClient.setQueryData<MessagePages>(["messages", conversationId], (data) => {
    if (!data) return data;
    return { ...data, pages: data.pages.map((page) => page.map(mutate)) };
  });
  queryClient.setQueryData<Message[]>(["thread", messageId], (items) => items?.map(mutate));
}


export function collectConversationCursors(
  queryClient: QueryClient,
  limit = 50,
): { conversation_id: string; last_sequence: number }[] {
  const cursors: { conversation_id: string; last_sequence: number }[] = [];
  const queries = queryClient.getQueryCache().findAll({ queryKey: ["messages"] });
  for (const query of queries) {
    const conversationId = query.queryKey[1];
    if (typeof conversationId !== "string") continue;
    const data = query.state.data as MessagePages | undefined;
    let lastSequence = 0;
    for (const page of data?.pages ?? []) {
      for (const item of page) {
        if (item.sequence_number > lastSequence) lastSequence = item.sequence_number;
      }
    }
    if (lastSequence > 0) {
      cursors.push({ conversation_id: conversationId, last_sequence: lastSequence });
    }
    if (cursors.length >= limit) break;
  }
  return cursors;
}

export function mergeMessagesIntoCache(queryClient: QueryClient, messages: Message[]) {
  const grouped = new Map<string, Message[]>();
  for (const message of messages) {
    const list = grouped.get(message.conversation_id) ?? [];
    list.push(message);
    grouped.set(message.conversation_id, list);
  }

  for (const [conversationId, incoming] of grouped) {
    queryClient.setQueryData<MessagePages>(["messages", conversationId], (data) => {
      if (!data) return data;
      const existingIds = new Set(data.pages.flat().map((item) => item.id));
      const fresh = incoming.filter((item) => !existingIds.has(item.id));
      if (fresh.length === 0) return data;
      const firstPage = data.pages[0] ?? [];
      const merged = [...firstPage, ...fresh].sort(
        (left, right) => left.sequence_number - right.sequence_number,
      );
      return { ...data, pages: [merged, ...data.pages.slice(1)] };
    });
  }
}
