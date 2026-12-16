import { useEffect, useMemo, useRef, useState } from "react";
import {
  Bell,
  ChevronRight,
  LogOut,
  MessagesSquare,
  Moon,
  Plus,
  Search,
  Settings,
  Shield,
  SquarePen,
  Sun,
  User,
  Users,
  X,
} from "lucide-react";
import {
  Link,
  NavLink,
  Outlet,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import {
  conversationName,
  conversationOnline,
  isMuted,
  lastPreview,
} from "../lib/conversation";
import { useI18n } from "../lib/i18n";
import { cn } from "../lib/utils";
import { realtime } from "../lib/ws";
import { useConversations, useUnreadNotifications, useUserSearch, useMessageSearch, useDebouncedValue } from "../hooks/data";
import { useRealtime } from "../hooks/useRealtime";
import { useAuthStore } from "../stores/auth";
import { useRealtimeStore } from "../stores/realtime";
import { useUiStore } from "../stores/ui";
import { avatarGradient, initials } from "../lib/utils";
import type { ConversationSummary, PublicUser } from "../types";
import {
  Avatar,
  Badge,
  Button,
  EmptyState,
  IconButton,
  Input,
  Modal,
  Spinner,
  Tooltip,
  useProtectedBlob,
} from "./ui";

export function LogoMark({ size = 32 }: { size?: number }) {
  return (
    <img
      src="/favicon.svg"
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      draggable={false}
      className="shrink-0"
    />
  );
}

export function Wordmark() {
  return (
    <span className="flex items-center gap-2.5">
      <LogoMark size={30} />
      <span className="font-display text-[22px] font-semibold leading-none tracking-[-0.04em] text-ink">
        WinChat<span className="text-brand">.</span>
      </span>
    </span>
  );
}

function railLinkClass(active: boolean) {
  return cn(
    "press relative flex h-10 w-10 items-center justify-center rounded-[2px] border transition-all duration-150",
    active
      ? "border-ink bg-ink text-canvas"
      : "border-transparent text-muted hover:border-line-strong hover:bg-surface hover:text-ink",
  );
}

function Rail() {
  const { t } = useI18n();
  const { user, clear } = useAuthStore();
  const { theme, setTheme, setSearchOpen } = useUiStore();
  const location = useLocation();
  const navigate = useNavigate();
  const unread = useUnreadNotifications();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [menuOpen]);

  const isDark = document.documentElement.dataset.theme !== "light";

  async function signOut() {
    try {
      await api.auth.logout(useAuthStore.getState().refreshToken);
    } catch {
      // The local session is cleared even if the server is unreachable.
    }
    realtime.disconnect();
    clear();
    navigate("/");
  }

  return (
    <aside className="hidden w-[76px] shrink-0 flex-col items-center border-r border-line bg-canvas py-4 md:flex">
      <Link to="/app" className="mb-7 flex h-11 w-11 items-center justify-center" aria-label="WinChat home">
        <LogoMark size={32} />
      </Link>

      <nav className="flex flex-1 flex-col items-center gap-1">
        <Tooltip label={t("Messages")}>
          <NavLink to="/app" end className={({ isActive }) => railLinkClass(isActive || location.pathname.startsWith("/app/c/"))}>
            <MessagesSquare className="h-[18px] w-[18px]" />
          </NavLink>
        </Tooltip>
        <Tooltip label={t("New conversation")}>
          <NavLink to="/app/new" className={({ isActive }) => railLinkClass(isActive)}>
            <SquarePen className="h-[18px] w-[18px]" />
          </NavLink>
        </Tooltip>
        <Tooltip label={t("Search")}>
          <button type="button" onClick={() => setSearchOpen(true)} className={railLinkClass(false)} aria-label={t("Search")}>
            <Search className="h-[18px] w-[18px]" />
          </button>
        </Tooltip>
        <Tooltip label={t("Notifications")}>
          <NavLink to="/app/notifications" className={({ isActive }) => railLinkClass(isActive)}>
            <Bell className="h-[18px] w-[18px]" />
            {(unread.data?.unread_count ?? 0) > 0 ? (
              <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-[2px] bg-danger px-1 font-mono text-[8px] font-semibold text-white">
                {unread.data?.unread_count && unread.data.unread_count > 9 ? "9+" : unread.data?.unread_count}
              </span>
            ) : null}
          </NavLink>
        </Tooltip>
        {user?.role === "admin" ? (
          <Tooltip label={t("Admin dashboard")}>
            <NavLink to="/app/admin" className={({ isActive }) => railLinkClass(isActive)}>
              <Shield className="h-[18px] w-[18px]" />
            </NavLink>
          </Tooltip>
        ) : null}
        <Tooltip label={t("Settings")}>
          <NavLink to="/app/settings" className={({ isActive }) => railLinkClass(isActive)}>
            <Settings className="h-[18px] w-[18px]" />
          </NavLink>
        </Tooltip>
      </nav>

      <div className="flex flex-col items-center gap-2">
        <Tooltip label={isDark ? t("Switch to light theme") : t("Switch to dark theme")}>
          <button
            type="button"
            aria-label={t("Toggle theme")}
            onClick={() => setTheme(isDark ? "light" : "dark")}
            className={railLinkClass(false)}
          >
            {isDark ? <Sun className="h-[18px] w-[18px]" /> : <Moon className="h-[18px] w-[18px]" />}
          </button>
        </Tooltip>

        <div className="relative" ref={menuRef}>
          <button
            type="button"
            onClick={() => setMenuOpen((value) => !value)}
            className="rounded-[4px] ring-offset-2 ring-offset-canvas transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-brand"
            aria-label={t("Open account menu")}
          >
            <Avatar user={user} size={36} />
          </button>
          {menuOpen ? (
            <div className="absolute bottom-0 left-14 z-40 w-60 animate-scale-in rounded-[2px] border border-line-strong bg-surface p-2 shadow-[0_30px_80px_-30px_rgba(0,0,0,0.7)]">
              <div className="border-b border-line px-2.5 pb-3 pt-2">
                <p className="text-[11px] text-faint">{t("Signed in")}</p>
                <div className="mt-2 flex items-center gap-3">
                  <Avatar user={user} size={34} />
                  <div className="min-w-0">
                    <p className="truncate text-[13px] font-semibold text-ink">{user?.display_name}</p>
                    <p className="truncate font-mono text-[9px] text-muted">@{user?.username}</p>
                  </div>
                </div>
              </div>
              <Link
                to="/app/profile"
                onClick={() => setMenuOpen(false)}
                className="mt-1 flex items-center gap-2.5 rounded-[2px] px-2.5 py-2 text-[12px] font-medium text-ink transition-colors hover:bg-surface-2"
              >
                <User className="h-3.5 w-3.5 text-muted" /> {t("Profile")}
              </Link>
              <Link
                to="/app/settings"
                onClick={() => setMenuOpen(false)}
                className="flex items-center gap-2.5 rounded-[2px] px-2.5 py-2 text-[12px] font-medium text-ink transition-colors hover:bg-surface-2"
              >
                <Settings className="h-3.5 w-3.5 text-muted" /> {t("Settings")}
              </Link>
              <button
                type="button"
                onClick={signOut}
                className="flex w-full items-center gap-2.5 rounded-[2px] px-2.5 py-2 text-[12px] font-medium text-danger transition-colors hover:bg-danger/10"
              >
                <LogOut className="h-3.5 w-3.5" /> {t("Sign out")}
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </aside>
  );
}

function ConversationRow({ conversation, active }: { conversation: ConversationSummary; active: boolean }) {
  const { formatListTime } = useI18n();
  const navigate = useNavigate();
  const setActiveConversationId = useUiStore((state) => state.setActiveConversationId);
  const setMobilePane = useUiStore((state) => state.setMobilePane);
  const online = useRealtimeStore((state) => state.online);
  const typing = useRealtimeStore((state) => state.typing[conversation.id]);
  const timeFormat = useAuthStore((state) => state.user?.settings?.time_format ?? "24h");
  const name = conversationName(conversation);
  const isTyping = Object.values(typing ?? {}).some(
    (entry) => entry.typing && entry.expires_at > Date.now(),
  );
  const onlineNow = conversationOnline(conversation, online);

  return (
    <button
      type="button"
      onClick={() => {
        setActiveConversationId(conversation.id);
        setMobilePane("chat");
        navigate(`/app/c/${conversation.id}`);
      }}
      className={cn(
        "group relative flex w-full items-center gap-3 border-b border-line px-4 py-3 text-left transition-colors",
        active ? "bg-surface" : "hover:bg-surface/60",
      )}
    >
      {active ? <span className="absolute inset-y-0 left-0 w-[3px] bg-brand" /> : null}
      <Avatar
        user={conversation.type === "direct" ? conversation.other_user : undefined}
        name={name}
        src={conversation.type === "group" ? conversation.avatar_url : undefined}
        size={42}
        online={onlineNow}
      />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className="truncate text-[13px] font-semibold text-ink">{name}</span>
          <span className="shrink-0 font-mono text-[9px] text-faint">
            {formatListTime(conversation.last_message_at, timeFormat)}
          </span>
        </span>
        <span className="mt-0.5 flex items-center justify-between gap-2">
          <span
            className={cn(
              "truncate text-[12px]",
              isTyping ? "text-brand" : conversation.unread_count > 0 ? "text-ink/80" : "text-muted",
            )}
          >
            {isTyping ? "typing..." : lastPreview(conversation)}
          </span>
          <span className="flex shrink-0 items-center gap-1">
            {isMuted(conversation) ? <span className="h-1.5 w-1.5 rounded-full bg-faint" /> : null}
            {conversation.unread_count > 0 ? (
              <span className="flex h-[18px] min-w-[18px] items-center justify-center rounded-[2px] bg-brand px-1 font-mono text-[9px] font-semibold text-white">
                {conversation.unread_count > 99 ? "99+" : conversation.unread_count}
              </span>
            ) : null}
          </span>
        </span>
      </span>
    </button>
  );
}

function ConversationList() {
  const { t } = useI18n();
  const { data, isLoading } = useConversations();
  const location = useLocation();
  const setSearchOpen = useUiStore((state) => state.setSearchOpen);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<"all" | "unread" | "groups" | "archived">("all");
  const unread = useUnreadNotifications();
  const activeId = location.pathname.match(/\/app\/c\/([^/]+)/)?.[1];

  const filtered = useMemo(() => {
    const list = data ?? [];
    return list.filter((conversation) => {
      if (tab === "archived") {
        if (!conversation.archived_at) return false;
      } else {
        if (conversation.archived_at) return false;
        if (tab === "unread" && conversation.unread_count === 0) return false;
        if (tab === "groups" && conversation.type !== "group") return false;
      }
      if (!query.trim()) return true;
      const name = conversationName(conversation).toLowerCase();
      const preview = (conversation.last_message?.content ?? "").toLowerCase();
      return name.includes(query.toLowerCase()) || preview.includes(query.toLowerCase());
    });
  }, [data, query, tab]);

  const emptyTitle = query
    ? t("No matches")
    : tab === "archived"
      ? t("No archived conversations")
      : t("No conversations yet");
  const emptyDescription = query
    ? t("Try a different name or keyword.")
    : tab === "archived"
      ? t("Conversations you archive will appear here.")
      : t("Start a direct message or create a group to begin.");

  return (
    <section className="flex h-full w-full shrink-0 flex-col border-r border-line bg-sidebar md:w-[340px]">
      <div className="border-b border-line px-4 pb-3 pt-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 md:hidden">
            <Wordmark />
          </div>
          <div className="hidden md:block">
            <h1 className="font-display text-[32px] leading-none tracking-[-0.035em] text-ink">
              {t("Inbox")}
            </h1>
          </div>
          <div className="flex items-center gap-1.5">
            <IconButton label={t("Search")} onClick={() => setSearchOpen(true)}>
              <Search className="h-4 w-4" />
            </IconButton>
            <Link
              to="/app/new"
              className="press flex h-10 w-10 items-center justify-center rounded-[2px] border border-brand bg-brand text-white transition-colors hover:bg-brand-2"
              aria-label={t("New conversation")}
            >
              <Plus className="h-4 w-4" />
            </Link>
          </div>
        </div>
        <p className="mt-2 hidden text-[11px] text-muted md:block">
          {(unread.data?.unread_count ?? 0) > 0
            ? t("{count} unread notifications", { count: unread.data?.unread_count ?? 0 })
            : t("All caught up")}
        </p>
      </div>

      <div className="px-3 pt-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-1 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-faint" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("Filter conversations")}
            className="h-9 rounded-none border-0 border-b border-line bg-transparent pl-7 text-[12px] hover:border-line-strong focus:border-brand focus:bg-transparent"
          />
        </div>
      </div>

      <div className="mt-2 flex items-center gap-5 border-b border-line px-4">
        {(["all", "unread", "groups", "archived"] as const).map((value) => (
          <button
            key={value}
            type="button"
            onClick={() => setTab(value)}
            className={cn(
              "-mb-px border-b-2 py-2 text-[11.5px] font-medium capitalize transition-colors",
              tab === value
                ? "border-brand text-ink"
                : "border-transparent text-muted hover:text-ink",
            )}
          >
            {t(value)}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto pb-3">
        {isLoading ? (
          <div>
            {Array.from({ length: 7 }).map((_, index) => (
              <div key={index} className="flex items-center gap-3 border-b border-line px-4 py-3">
                <div className="h-10 w-10 animate-shimmer rounded-[3px] bg-surface-2" />
                <div className="flex-1 space-y-2">
                  <div className="h-3 w-1/2 animate-shimmer rounded bg-surface-2" />
                  <div className="h-2.5 w-3/4 animate-shimmer rounded bg-surface-2" />
                </div>
              </div>
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <EmptyState
            className="py-16"
            icon={<MessagesSquare className="h-6 w-6" />}
            title={emptyTitle}
            description={emptyDescription}
            action={
              query ? (
                <Button variant="secondary" size="sm" onClick={() => setQuery("")}>
                  {t("Clear search")}
                </Button>
              ) : tab === "archived" ? null : (
                <Button size="sm" onClick={() => setSearchOpen(true)} icon={<Plus className="h-4 w-4" />}>
                  {t("New conversation")}
                </Button>
              )
            }
          />
        ) : (
          <div>
            {filtered.map((conversation) => (
              <ConversationRow
                key={conversation.id}
                conversation={conversation}
                active={conversation.id === activeId}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

function MobileDock() {
  const { t } = useI18n();
  const unread = useUnreadNotifications();
  const setSearchOpen = useUiStore((state) => state.setSearchOpen);
  const item = (active: boolean) =>
    cn(
      "relative flex flex-1 flex-col items-center gap-1 py-2.5 text-[10px] font-medium transition-colors",
      active ? "bg-surface text-brand" : "text-muted hover:text-ink",
    );

  return (
    <nav className="fixed inset-x-0 bottom-0 z-40 flex border-t border-line bg-sidebar pb-[env(safe-area-inset-bottom)] md:hidden">
      <NavLink to="/app" className={({ isActive }) => item(isActive)}>
        <MessagesSquare className="h-5 w-5" /> {t("Chats")}
      </NavLink>
      <button type="button" onClick={() => setSearchOpen(true)} className={item(false)}>
        <Search className="h-5 w-5" /> {t("Search")}
      </button>
      <NavLink to="/app/notifications" className={({ isActive }) => item(isActive)}>
        <span className="relative">
          <Bell className="h-5 w-5" />
          {(unread.data?.unread_count ?? 0) > 0 ? (
            <span className="absolute -right-1.5 -top-1 h-3.5 min-w-3.5 rounded-full bg-danger px-0.5 text-[8px] leading-[14px] text-white" />
          ) : null}
        </span>
        {t("Alerts")}
      </NavLink>
      <NavLink to="/app/settings" className={({ isActive }) => item(isActive)}>
        <Settings className="h-5 w-5" /> {t("Settings")}
      </NavLink>
    </nav>
  );
}

function UserResult({ user, onSelect }: { user: PublicUser; onSelect: (user: PublicUser) => void }) {
  const online = useRealtimeStore((state) => state.online[user.id]);
  return (
    <button
      type="button"
      onClick={() => onSelect(user)}
      className="flex w-full items-center gap-3 border-b border-line px-3 py-2.5 text-left transition-colors hover:bg-surface-2"
    >
      <Avatar user={user} size={36} online={online} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-semibold text-ink">{user.display_name}</span>
        <span className="block truncate text-[11px] text-muted">@{user.username}</span>
      </span>
      <ChevronRight className="h-4 w-4 text-faint" />
    </button>
  );
}

function SearchModal() {
  const { t } = useI18n();
  const open = useUiStore((state) => state.searchOpen);
  const setOpen = useUiStore((state) => state.setSearchOpen);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<"people" | "messages">("people");
  const [messageType, setMessageType] = useState<string | undefined>(undefined);
  const [hasLink, setHasLink] = useState(false);
  const [conversationId, setConversationId] = useState<string | undefined>(undefined);
  const [senderId, setSenderId] = useState<string | undefined>(undefined);
  const [senderName, setSenderName] = useState("");
  const [senderQuery, setSenderQuery] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const debounced = useDebouncedValue(query);
  const senderDebounced = useDebouncedValue(senderQuery, 240);
  const conversations = useConversations();
  const me = useAuthStore((state) => state.user);
  const users = useUserSearch(debounced);
  const senderResults = useUserSearch(senderDebounced);
  const messages = useMessageSearch(debounced, {
    conversationId,
    senderId,
    from: fromDate ? new Date(`${fromDate}T00:00:00`).toISOString() : undefined,
    to: toDate ? new Date(`${toDate}T23:59:59.999`).toISOString() : undefined,
    messageType,
    hasLink,
  });
  const messageResults = useMemo(
    () => messages.data?.pages.flat() ?? [],
    [messages.data?.pages],
  );
  const loadMoreRef = useRef<HTMLDivElement>(null);
  const senderSuggestions = useMemo(() => {
    const term = senderDebounced.trim().toLowerCase();
    if (senderId || term.length < 2) return [];
    const all = [...(me ? [me] : []), ...(senderResults.data ?? [])];
    return all
      .filter((user, index) => all.findIndex((item) => item.id === user.id) === index)
      .filter(
        (user) =>
          user.username.toLowerCase().includes(term) ||
          user.display_name.toLowerCase().includes(term),
      )
      .slice(0, 6);
  }, [me, senderDebounced, senderId, senderResults.data]);
  const hasAdvancedFilters = Boolean(conversationId || senderId || fromDate || toDate);
  const hasMessageFilters = Boolean(hasAdvancedFilters || messageType || hasLink);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setTab("people");
      setMessageType(undefined);
      setHasLink(false);
      setConversationId(undefined);
      setSenderId(undefined);
      setSenderName("");
      setSenderQuery("");
      setFromDate("");
      setToDate("");
    }
  }, [open]);

  useEffect(() => {
    if (tab !== "messages" || !messages.hasNextPage || messages.isFetchingNextPage) return;
    const target = loadMoreRef.current;
    if (!target) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) messages.fetchNextPage();
      },
      { rootMargin: "180px" },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [
    tab,
    debounced,
    conversationId,
    senderId,
    fromDate,
    toDate,
    messageType,
    hasLink,
    messages.hasNextPage,
    messages.isFetchingNextPage,
    messages.fetchNextPage,
  ]);

  async function startChat(user: PublicUser) {
    const detail = await api.conversations.create({ type: "direct", member_ids: [user.id] });
    await queryClient.invalidateQueries({ queryKey: ["conversations"] });
    setOpen(false);
    useUiStore.getState().setActiveConversationId(detail.id);
    useUiStore.getState().setMobilePane("chat");
    navigate(`/app/c/${detail.id}`);
  }

  return (
    <Modal open={open} onClose={() => setOpen(false)} title={t("Search WinChat")} description={t("Find people or messages in your conversations.")} size="lg">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-faint" />
        <Input
          autoFocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("Search people or messages")}
          className="h-11 pl-10"
        />
        {query ? (
          <IconButton label={t("Clear search")} size="sm" className="absolute right-1.5 top-1.5" onClick={() => setQuery("")}>
            <X className="h-3.5 w-3.5" />
          </IconButton>
        ) : null}
      </div>

      <div className="mt-4 flex gap-5 border-b border-line">
        {(["people", "messages"] as const).map((value) => (
          <button
            key={value}
            type="button"
            onClick={() => setTab(value)}
            className={cn(
              "-mb-px border-b-2 px-1 py-2 text-[11.5px] font-medium capitalize transition-colors",
              tab === value
                ? "border-brand text-ink"
                : "border-transparent text-muted hover:text-ink",
            )}
          >
            {t(value)}
          </button>
        ))}
      </div>

      {tab === "messages" ? (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {[
            { label: t("All"), active: !messageType && !hasLink, onClick: () => { setMessageType(undefined); setHasLink(false); } },
            { label: t("Images"), active: messageType === "image", onClick: () => { setMessageType("image"); setHasLink(false); } },
            { label: t("Video"), active: messageType === "video", onClick: () => { setMessageType("video"); setHasLink(false); } },
            { label: t("Audio"), active: messageType === "audio", onClick: () => { setMessageType("audio"); setHasLink(false); } },
            { label: t("Documents"), active: messageType === "document", onClick: () => { setMessageType("document"); setHasLink(false); } },
            { label: t("Links"), active: hasLink, onClick: () => { setMessageType(undefined); setHasLink(true); } },
          ].map((filter) => (
            <button
              key={filter.label}
              type="button"
              onClick={filter.onClick}
              className={cn(
                "border px-2.5 py-1 text-[11px] font-medium transition-colors",
                filter.active
                  ? "border-brand bg-brand-soft text-ink"
                  : "border-line text-muted hover:border-line-strong hover:text-ink",
              )}
            >
              {filter.label}
            </button>
          ))}
        </div>
      ) : null}

      {tab === "messages" ? (
        <div className="mt-3 space-y-2 border border-line bg-surface-2/35 p-3">
          <div className="grid gap-2 sm:grid-cols-3">
            <label className="block">
              <span className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.12em] text-faint">
                {t("Conversation")}
              </span>
              <select
                value={conversationId ?? ""}
                onChange={(event) => setConversationId(event.target.value || undefined)}
                className="h-9 w-full rounded-[3px] border border-line-strong bg-surface px-2 text-[12px] text-ink outline-none focus:border-brand"
              >
                <option value="">{t("All conversations")}</option>
                {(conversations.data ?? []).map((item) => (
                  <option key={item.id} value={item.id}>
                    {conversationName(item)}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.12em] text-faint">
                {t("From date")}
              </span>
              <input
                type="date"
                value={fromDate}
                max={toDate || undefined}
                onChange={(event) => setFromDate(event.target.value)}
                className="h-9 w-full rounded-[3px] border border-line-strong bg-surface px-2 text-[12px] text-ink outline-none focus:border-brand"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.12em] text-faint">
                {t("To date")}
              </span>
              <input
                type="date"
                value={toDate}
                min={fromDate || undefined}
                onChange={(event) => setToDate(event.target.value)}
                className="h-9 w-full rounded-[3px] border border-line-strong bg-surface px-2 text-[12px] text-ink outline-none focus:border-brand"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-end gap-2">
            <div className="relative min-w-[180px] flex-1">
              <span className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.12em] text-faint">
                {t("Sender")}
              </span>
              {senderId ? (
                <div className="flex h-9 items-center gap-2 border border-line-strong bg-surface px-2.5 text-[12px] text-ink">
                  <span className="min-w-0 flex-1 truncate">{senderName}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setSenderId(undefined);
                      setSenderName("");
                      setSenderQuery("");
                    }}
                    className="text-faint transition-colors hover:text-danger"
                    aria-label={t("Clear sender")}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ) : (
                <>
                  <Input
                    value={senderQuery}
                    onChange={(event) => setSenderQuery(event.target.value)}
                    placeholder={t("Filter by sender")}
                    className="h-9 text-[12px]"
                  />
                  {senderSuggestions.length > 0 ? (
                    <div className="absolute left-0 right-0 top-full z-20 mt-1 border border-line-strong bg-surface shadow-lg">
                      {senderSuggestions.map((user) => (
                        <button
                          key={user.id}
                          type="button"
                          onClick={() => {
                            setSenderId(user.id);
                            setSenderName(user.display_name || user.username);
                            setSenderQuery("");
                          }}
                          className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[12px] text-ink transition-colors hover:bg-surface-2"
                        >
                          <Avatar user={user} size={20} />
                          <span className="truncate">{user.display_name || user.username}</span>
                          <span className="ml-auto truncate text-[10px] text-faint">@{user.username}</span>
                        </button>
                      ))}
                    </div>
                  ) : null}
                </>
              )}
            </div>
            {hasAdvancedFilters ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setConversationId(undefined);
                  setSenderId(undefined);
                  setSenderName("");
                  setSenderQuery("");
                  setFromDate("");
                  setToDate("");
                }}
              >
                {t("Clear filters")}
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="mt-3 min-h-[240px]">
        {tab === "people" && (!debounced || debounced.length < 2) ? (
          <EmptyState
            className="py-12"
            icon={<Search className="h-6 w-6" />}
            title={t("Type at least two characters")}
            description={t("Search for a teammate, a friend, or a phrase from a conversation.")}
          />
        ) : tab === "messages" && (!debounced || debounced.length < 2) && !hasMessageFilters ? (
          <EmptyState
            className="py-12"
            icon={<Search className="h-6 w-6" />}
            title={t("Type at least two characters")}
            description={t("Search for a phrase, or choose a filter to browse your messages.")}
          />
        ) : tab === "people" ? (
          users.isLoading ? (
            <div className="flex justify-center py-12"><Spinner /></div>
          ) : (users.data ?? []).length === 0 ? (
            <EmptyState className="py-12" title={t("No people found")} description={t("Check the spelling or try a different name.")} />
          ) : (
            <div className="space-y-1">
              {(users.data ?? []).map((user) => (
                <UserResult key={user.id} user={user} onSelect={startChat} />
              ))}
            </div>
          )
        ) : messages.isLoading ? (
          <div className="flex justify-center py-12"><Spinner /></div>
        ) : messageResults.length === 0 ? (
          <EmptyState className="py-12" title={t("No messages found")} description={t("Try another keyword.")} />
        ) : (
          <div className="space-y-1">
            {messageResults.map((message) => (
              <button
                key={message.id}
                type="button"
                onClick={() => {
                  setOpen(false);
                  useUiStore.getState().setActiveConversationId(message.conversation_id);
                  useUiStore.getState().setMobilePane("chat");
                  navigate(`/app/c/${message.conversation_id}`);
                }}
                className="flex w-full items-start gap-3 border-b border-line px-3 py-2.5 text-left transition-colors hover:bg-surface-2"
              >
                <Avatar user={message.sender} size={34} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-sm font-medium text-ink">
                      {message.sender?.display_name ?? t("Unknown")}
                    </span>
                    <span className="shrink-0 text-[10px] text-faint">
                      {new Date(message.created_at).toLocaleDateString()}
                    </span>
                  </span>
                  <span className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-muted">
                    {message.deleted_at ? t("This message was deleted") : message.content}
                  </span>
                </span>
              </button>
            ))}
            <div ref={loadMoreRef} className="flex h-10 items-center justify-center">
              {messages.isFetchingNextPage ? (
                <>
                  <Spinner />
                  <span className="sr-only">{t("Loading more results")}</span>
                </>
              ) : null}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

export function AppShell() {
  useRealtime();
  const location = useLocation();
  const { user, accessToken } = useAuthStore();
  const setActiveConversationId = useUiStore((state) => state.setActiveConversationId);
  const setSearchOpen = useUiStore((state) => state.setSearchOpen);
  const mobilePane = useUiStore((state) => state.mobilePane);

  const conversationId = location.pathname.match(/\/app\/c\/([^/]+)/)?.[1] ?? null;
  const inChat = Boolean(conversationId);
  const isHome = location.pathname === "/app";
  const standalone = !isHome && !inChat;
  const showListOnMobile = !inChat && !standalone && mobilePane === "list";

  useEffect(() => {
    setActiveConversationId(conversationId);
  }, [conversationId, setActiveConversationId]);

  useEffect(() => {
    if (!accessToken) return;
    api.users.me().then((me) => useAuthStore.getState().updateUser(me)).catch(() => undefined);
  }, [accessToken]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setSearchOpen]);

  if (!user) return null;

  return (
    <div className="flex h-dvh overflow-hidden bg-canvas">
      <Rail />
      <div className={cn("min-h-0 w-full flex-1 md:w-auto md:flex-none", showListOnMobile || (!inChat && !standalone) ? "block" : "hidden md:block")}>
        <ConversationList />
      </div>
      <main
        className={cn(
          "min-h-0 min-w-0 flex-1",
          showListOnMobile ? "hidden md:flex" : "flex",
          !inChat && "pb-14 md:pb-0",
        )}
      >
        <Outlet />
      </main>
      {!inChat ? <MobileDock /> : null}
      <SearchModal />
    </div>
  );
}
