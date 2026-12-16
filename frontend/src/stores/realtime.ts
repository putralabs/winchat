import { create } from "zustand";
import type { PresenceState, TypingEntry } from "../types";

interface RealtimeState {
  online: Record<string, boolean>;
  presence: Record<string, PresenceState>;
  typing: Record<string, Record<string, TypingEntry>>;
  connected: boolean;
  setOnline: (userId: string, online: boolean) => void;
  setPresence: (userId: string, presence: PresenceState) => void;
  setOnlineBatch: (userIds: string[]) => void;
  setPresenceBatch: (states: { user_id: string; presence: PresenceState }[]) => void;
  setTyping: (conversationId: string, entry: TypingEntry) => void;
  clearTyping: (conversationId: string, userId?: string) => void;
  setConnected: (connected: boolean) => void;
}

export const useRealtimeStore = create<RealtimeState>()((set) => ({
  online: {},
  presence: {},
  typing: {},
  connected: false,
  setOnline: (userId, online) =>
    set((state) => {
      const next = { ...state.online };
      const presence = { ...state.presence };
      if (online) {
        next[userId] = true;
        presence[userId] = "online";
      } else {
        delete next[userId];
        delete presence[userId];
      }
      return { online: next, presence };
    }),
  setPresence: (userId, presenceState) =>
    set((state) => {
      if (presenceState === "offline") {
        const online = { ...state.online };
        const presence = { ...state.presence };
        delete online[userId];
        delete presence[userId];
        return { online, presence };
      }
      return {
        online: { ...state.online, [userId]: true },
        presence: { ...state.presence, [userId]: presenceState },
      };
    }),
  setOnlineBatch: (userIds) =>
    set(() => ({
      online: Object.fromEntries(userIds.map((id) => [id, true])),
      presence: Object.fromEntries(userIds.map((id) => [id, "online" as PresenceState])),
    })),
  setPresenceBatch: (states) =>
    set(() => ({
      online: Object.fromEntries(states.map((entry) => [entry.user_id, true])),
      presence: Object.fromEntries(states.map((entry) => [entry.user_id, entry.presence])),
    })),
  setTyping: (conversationId, entry) =>
    set((state) => ({
      typing: {
        ...state.typing,
        [conversationId]: {
          ...(state.typing[conversationId] ?? {}),
          [entry.user_id]: entry,
        },
      },
    })),
  clearTyping: (conversationId, userId) =>
    set((state) => {
      const current = state.typing[conversationId];
      if (!current) return state;
      if (!userId) {
        const next = { ...state.typing };
        delete next[conversationId];
        return { typing: next };
      }
      const nextConversation = { ...current };
      delete nextConversation[userId];
      return {
        typing: { ...state.typing, [conversationId]: nextConversation },
      };
    }),
  setConnected: (connected) => set({ connected }),
}));
