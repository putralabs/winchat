import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api, type SendMessagePayload } from "../lib/api";
import {
  appendMessageToCache,
  markMessageDeleted,
  patchMessageInCache,
  patchReactionsInCache,
} from "../lib/cache";
import { useAuthStore } from "../stores/auth";
import { toast } from "../stores/toast";
import type { ConversationDetail, ConversationSummary, Message, MeUser } from "../types";

const PAGE_SIZE = 50;

export function useDebouncedValue<T>(value: T, delay = 260) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

export function useConversations() {
  return useQuery({
    queryKey: ["conversations"],
    queryFn: api.conversations.list,
    staleTime: 10_000,
  });
}

export function useConversation(conversationId: string | null) {
  return useQuery({
    queryKey: ["conversation", conversationId],
    queryFn: () => api.conversations.get(conversationId as string),
    enabled: Boolean(conversationId),
    staleTime: 10_000,
  });
}

export function useMessages(conversationId: string | null) {
  return useInfiniteQuery({
    queryKey: ["messages", conversationId],
    queryFn: ({ pageParam }) =>
      api.messages.list(conversationId as string, {
        before: pageParam ?? undefined,
        limit: PAGE_SIZE,
      }),
    initialPageParam: null as number | null,
    getNextPageParam: (lastPage) =>
      lastPage.length === PAGE_SIZE ? lastPage[0]?.sequence_number ?? undefined : undefined,
    enabled: Boolean(conversationId),
    refetchOnWindowFocus: false,
  });
}

export function useThread(messageId: string | null) {
  return useQuery({
    queryKey: ["thread", messageId],
    queryFn: () => api.messages.thread(messageId as string),
    enabled: Boolean(messageId),
  });
}

export function usePinnedMessages(conversationId: string | null, enabled = true) {
  return useQuery({
    queryKey: ["pinned", conversationId],
    queryFn: () => api.messages.pinned(conversationId as string),
    enabled: Boolean(conversationId) && enabled,
  });
}

export function useConversationMedia(conversationId: string | null, enabled = true) {
  return useQuery({
    queryKey: ["media", conversationId],
    queryFn: () => api.messages.media(conversationId as string),
    enabled: Boolean(conversationId) && enabled,
  });
}

export function useNotifications(enabled = true) {
  return useQuery({
    queryKey: ["notifications"],
    queryFn: () => api.notifications.list(40, false),
    enabled,
    refetchInterval: 60_000,
  });
}

export function useUnreadNotifications(enabled = true) {
  return useQuery({
    queryKey: ["notifications", "unread"],
    queryFn: api.notifications.unreadCount,
    enabled,
    refetchInterval: 45_000,
  });
}

export function useUserSearch(query: string) {
  const debounced = useDebouncedValue(query.trim(), 240);
  return useQuery({
    queryKey: ["users", "search", debounced],
    queryFn: () => api.users.search(debounced, 16),
    enabled: debounced.length >= 2,
    staleTime: 15_000,
  });
}

export function useMessageSearch(
  query: string,
  options: {
    conversationId?: string;
    senderId?: string;
    from?: string;
    to?: string;
    messageType?: string;
    hasLink?: boolean;
  } = {},
) {
  const debounced = useDebouncedValue(query.trim(), 280);
  const hasFilters = Boolean(
    options.conversationId ||
      options.senderId ||
      options.from ||
      options.to ||
      options.messageType ||
      options.hasLink,
  );
  return useInfiniteQuery({
    queryKey: [
      "search",
      "messages",
      debounced,
      options.conversationId ?? "all",
      options.senderId ?? "all",
      options.from ?? "all",
      options.to ?? "all",
      options.messageType ?? "all",
      options.hasLink ?? false,
    ],
    queryFn: ({ pageParam }) =>
      api.search.messages(debounced, {
        ...options,
        limit: 40,
        before: pageParam ?? undefined,
      }),
    initialPageParam: null as number | null,
    getNextPageParam: (lastPage) =>
      lastPage.length === 40
        ? lastPage[lastPage.length - 1]?.sequence_number ?? undefined
        : undefined,
    enabled: debounced.length >= 2 || hasFilters,
    staleTime: 15_000,
  });
}

export function useMe() {
  const setUser = useAuthStore((state) => state.updateUser);
  const cached = useAuthStore((state) => state.user);
  const query = useQuery({
    queryKey: ["me"],
    queryFn: api.users.me,
    staleTime: 60_000,
  });
  useEffect(() => {
    if (query.data && query.data.id !== cached?.id) setUser(query.data);
  }, [cached?.id, query.data, setUser]);
  return query;
}

export function useSendMessage(conversationId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: SendMessagePayload) => api.messages.send(conversationId, payload),
    onMutate: async (payload) => {
      await queryClient.cancelQueries({ queryKey: ["messages", conversationId] });
      const previous = queryClient.getQueryData<InfiniteData<Message[], number | null>>([
        "messages",
        conversationId,
      ]);
      const user = useAuthStore.getState().user;
      if (!user) return { tempId: null, previous };

      const tempId = `temp-${crypto.randomUUID()}`;
      const temp: Message = {
        id: tempId,
        conversation_id: conversationId,
        sender_id: user.id,
        sequence_number: Number.MAX_SAFE_INTEGER,
        content: payload.content ?? "",
        message_type: payload.message_type ?? "text",
        reply_to_message_id: payload.reply_to_message_id ?? null,
        thread_root_id: payload.thread_root_id ?? null,
        pinned_at: null,
        edited_at: null,
        deleted_at: null,
        delivered_at: null,
        created_at: new Date().toISOString(),
        sender: user,
        reply_preview: null,
        reactions: [],
        attachments: [],
        status: "sending",
        client_id: payload.client_id ?? tempId,
      };

      if (previous) {
        queryClient.setQueryData<InfiniteData<Message[], number | null>>(
          ["messages", conversationId],
          {
            ...previous,
            pages: previous.pages.map((page, index) =>
              index === 0 ? [...page, temp] : page,
            ),
          },
        );
      }

      return { tempId, previous };
    },
    onSuccess: (message) => {
      appendMessageToCache(queryClient, message, useAuthStore.getState().user?.id);
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
    },
    onError: (error, payload, context) => {
      if (context?.tempId) {
        queryClient.setQueryData<InfiniteData<Message[], number | null>>(
          ["messages", conversationId],
          (data) => {
            if (!data) return data;
            return {
              ...data,
              pages: data.pages.map((page) =>
                page.map((item) =>
                  item.id === context.tempId ? { ...item, status: "failed" as const } : item,
                ),
              ),
            };
          },
        );
      }
      toast("Message not sent", {
        description: error instanceof Error ? error.message : "Check your connection and try again.",
        tone: "danger",
      });
      if (payload.content) {
        const conversations = queryClient.getQueryData<ConversationSummary[]>(["conversations"]);
        if (!conversations) queryClient.invalidateQueries({ queryKey: ["conversations"] });
      }
    },
  });
}

export function useEditMessage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ messageId, content }: { messageId: string; content: string }) =>
      api.messages.edit(messageId, content),
    onSuccess: (message) => patchMessageInCache(queryClient, message),
    onError: (error) =>
      toast("Could not edit message", {
        description: error instanceof Error ? error.message : undefined,
        tone: "danger",
      }),
  });
}

export function useDeleteMessage(conversationId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (messageId: string) => api.messages.remove(messageId),
    onSuccess: (_data, messageId) => markMessageDeleted(queryClient, conversationId, messageId),
    onError: (error) =>
      toast("Could not delete message", {
        description: error instanceof Error ? error.message : undefined,
        tone: "danger",
      }),
  });
}

export function useReactToMessage(conversationId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ messageId, emoji }: { messageId: string; emoji: string }) =>
      api.messages.react(messageId, emoji),
    onSuccess: (data, variables) =>
      patchReactionsInCache(
        queryClient,
        conversationId,
        variables.messageId,
        data.reactions,
        useAuthStore.getState().user?.id,
      ),
    onError: (error) =>
      toast("Could not update reaction", {
        description: error instanceof Error ? error.message : undefined,
        tone: "danger",
      }),
  });
}

export function useMarkRead(conversationId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (sequence: number) => api.messages.read(conversationId, sequence),
    onSuccess: () => {
      queryClient.setQueryData<ConversationSummary[]>(["conversations"], (list) =>
        list?.map((item) =>
          item.id === conversationId ? { ...item, unread_count: 0 } : item,
        ),
      );
    },
    onError: () => undefined,
  });
}

export function useCreateConversation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: api.conversations.create,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
    },
  });
}

export function useUpdateConversation(conversationId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: Parameters<typeof api.conversations.update>[1]) =>
      api.conversations.update(conversationId, payload),
    onSuccess: (data) => {
      queryClient.setQueryData(["conversation", conversationId], data);
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
    },
  });
}

export function useConversationPreferences(conversationId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: { muted_until?: string | null; archived?: boolean }) =>
      api.conversations.preferences(conversationId, payload),
    onMutate: async (payload) => {
      await Promise.all([
        queryClient.cancelQueries({ queryKey: ["conversations"] }),
        queryClient.cancelQueries({ queryKey: ["conversation", conversationId] }),
      ]);

      const previousList = queryClient.getQueryData<ConversationSummary[]>(["conversations"]);
      const previousDetail = queryClient.getQueryData<ConversationDetail>([
        "conversation",
        conversationId,
      ]);
      const patch: Partial<ConversationSummary> = {};
      if (payload.muted_until !== undefined) patch.muted_until = payload.muted_until;
      if (payload.archived !== undefined) {
        patch.archived_at = payload.archived ? new Date().toISOString() : null;
      }

      queryClient.setQueryData<ConversationSummary[]>(["conversations"], (current) =>
        current?.map((item) => (item.id === conversationId ? { ...item, ...patch } : item)),
      );
      queryClient.setQueryData<ConversationDetail>(["conversation", conversationId], (current) =>
        current ? { ...current, ...patch } : current,
      );

      return { previousList, previousDetail };
    },
    onError: (_error, _payload, context) => {
      if (context?.previousList) {
        queryClient.setQueryData(["conversations"], context.previousList);
      }
      if (context?.previousDetail) {
        queryClient.setQueryData(["conversation", conversationId], context.previousDetail);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
      queryClient.invalidateQueries({ queryKey: ["conversation", conversationId] });
    },
  });
}

export function useUpdateProfile() {
  const setUser = useAuthStore((state) => state.updateUser);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: Parameters<typeof api.users.updateMe>[0]) => api.users.updateMe(payload),
    onSuccess: (user: MeUser) => {
      setUser(user);
      queryClient.setQueryData(["me"], user);
      toast("Profile updated", { tone: "success" });
    },
    onError: (error) =>
      toast("Could not update profile", {
        description: error instanceof Error ? error.message : undefined,
        tone: "danger",
      }),
  });
}

export function usePinMessage(conversationId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ messageId, pinned }: { messageId: string; pinned: boolean }) =>
      api.messages.pin(messageId, pinned),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["pinned", conversationId] });
      queryClient.invalidateQueries({ queryKey: ["messages", conversationId] });
    },
    onError: (error) =>
      toast("Could not pin message", {
        description: error instanceof Error ? error.message : undefined,
        tone: "danger",
      }),
  });
}
