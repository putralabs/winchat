import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import App from "./App";
import "./index.css";
import { applyTheme, useUiStore } from "./stores/ui";
import { useAuthStore } from "./stores/auth";
import { I18nProvider } from "./lib/i18n";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
    mutations: {
      retry: 0,
    },
  },
});

applyTheme(useUiStore.getState().theme);
const initialFontSize = useAuthStore.getState().user?.settings?.font_size;
if (initialFontSize) document.documentElement.dataset.fontSize = initialFontSize;
const initialChatLayout = useAuthStore.getState().user?.settings?.chat_layout;
if (initialChatLayout) document.documentElement.dataset.chatLayout = initialChatLayout;

const colorScheme = window.matchMedia("(prefers-color-scheme: dark)");
colorScheme.addEventListener("change", () => {
  if (useUiStore.getState().theme === "system") applyTheme("system");
});

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <I18nProvider>
        <App />
      </I18nProvider>
    </QueryClientProvider>
  </StrictMode>,
);
