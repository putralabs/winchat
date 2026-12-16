import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { Theme } from "../types";

export type ContextTab = "info" | "media" | "pinned";
export type MobilePane = "list" | "chat";

interface UiState {
  theme: Theme;
  contextTab: ContextTab;
  contextOpen: boolean;
  mobilePane: MobilePane;
  searchOpen: boolean;
  threadId: string | null;
  activeConversationId: string | null;
  setTheme: (theme: Theme) => void;
  setContextTab: (tab: ContextTab) => void;
  toggleContext: (value?: boolean) => void;
  setMobilePane: (pane: MobilePane) => void;
  setSearchOpen: (open: boolean) => void;
  setThreadId: (id: string | null) => void;
  setActiveConversationId: (id: string | null) => void;
}

export function applyTheme(theme: Theme) {
  const resolved =
    theme === "system"
      ? window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light"
      : theme;
  document.documentElement.dataset.theme = resolved;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", resolved === "light" ? "#f2eee5" : "#15130f");
}

export const useUiStore = create<UiState>()(
  persist(
    (set) => ({
      theme: "light",
      contextTab: "info",
      contextOpen: true,
      mobilePane: "list",
      searchOpen: false,
      threadId: null,
      activeConversationId: null,
      setTheme: (theme) => {
        applyTheme(theme);
        set({ theme });
      },
      setContextTab: (contextTab) => set({ contextTab, contextOpen: true }),
      toggleContext: (value) => set((state) => ({ contextOpen: value ?? !state.contextOpen })),
      setMobilePane: (mobilePane) => set({ mobilePane }),
      setSearchOpen: (searchOpen) => set({ searchOpen }),
      setThreadId: (threadId) => set({ threadId }),
      setActiveConversationId: (activeConversationId) => set({ activeConversationId }),
    }),
    {
      name: "winchat-ui",
      partialize: (state) => ({
        theme: state.theme,
        contextTab: state.contextTab,
        contextOpen: state.contextOpen,
      }),
    },
  ),
);
