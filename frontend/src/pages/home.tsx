import { useMemo } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowRight, MessagesSquare, Search, SquarePen, Users } from "lucide-react";
import { useConversations } from "../hooks/data";
import { conversationName, lastPreview } from "../lib/conversation";
import { useI18n } from "../lib/i18n";
import { useAuthStore } from "../stores/auth";
import { useUiStore } from "../stores/ui";
import { Avatar, Button } from "../components/ui";

function greeting(t: (text: string) => string) {
  const hour = new Date().getHours();
  if (hour < 5) return t("Still up");
  if (hour < 12) return t("Good morning");
  if (hour < 18) return t("Good afternoon");
  return t("Good evening");
}

export function HomePage() {
  const { t, formatListTime } = useI18n();
  const user = useAuthStore((state) => state.user);
  const setSearchOpen = useUiStore((state) => state.setSearchOpen);
  const setActiveConversationId = useUiStore((state) => state.setActiveConversationId);
  const setMobilePane = useUiStore((state) => state.setMobilePane);
  const navigate = useNavigate();
  const conversations = useConversations();
  const timeFormat = user?.settings?.time_format ?? "24h";

  const recent = useMemo(
    () => (conversations.data ?? []).filter((item) => !item.archived_at).slice(0, 4),
    [conversations.data],
  );

  function openConversation(id: string) {
    setActiveConversationId(id);
    setMobilePane("chat");
    navigate(`/app/c/${id}`);
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-y-auto bg-canvas">
      <div className="relative mx-auto grid w-full max-w-5xl gap-10 px-6 py-10 lg:grid-cols-[1.05fr_0.95fr] lg:gap-14 lg:py-16">
        <div className="animate-fade-up">
          <h1 className="text-balance font-display text-[44px] leading-[0.95] tracking-[-0.04em] text-ink sm:text-[56px]">
            {greeting(t)}, {user?.display_name?.split(" ")[0] ?? "there"}.
          </h1>
          <p className="mt-5 max-w-lg text-pretty text-[14px] leading-relaxed text-muted">
            {t("Pick up a conversation or start a new one. Everything you need is right here.")}
          </p>

          <div className="mt-7 flex flex-wrap gap-2">
            <Button icon={<SquarePen className="h-4 w-4" />} onClick={() => navigate("/app/new")}>
              {t("New conversation")}
            </Button>
            <Button
              variant="secondary"
              icon={<Search className="h-4 w-4" />}
              onClick={() => setSearchOpen(true)}
            >
              {t("Search")}
            </Button>
            <Button
              variant="ghost"
              icon={<Users className="h-4 w-4" />}
              onClick={() => navigate("/app/new-group")}
            >
              {t("New group")}
            </Button>
          </div>

          <p className="mt-4 text-[11px] text-faint">{t("Tip: press Ctrl K to search from anywhere.")}</p>
        </div>

        <div className="animate-fade-up lg:pt-2" style={{ animationDelay: "80ms" }}>
          <div className="paper-panel">
            <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
              <h2 className="font-display text-xl leading-none tracking-[-0.02em] text-ink">
                {t("Recent conversations")}
              </h2>
              <Link
                to="/app"
                className="flex items-center gap-1 text-[11.5px] font-medium text-muted transition-colors hover:text-ink"
              >
                {t("View all")} <ArrowRight className="h-3 w-3" />
              </Link>
            </div>

            {recent.length > 0 ? (
              <div>
                {recent.map((conversation) => (
                  <button
                    key={conversation.id}
                    type="button"
                    onClick={() => openConversation(conversation.id)}
                    className="group flex w-full items-center gap-3 border-b border-line px-4 py-3 text-left transition-colors last:border-b-0 hover:bg-surface-2/60"
                  >
                    <Avatar
                      user={conversation.type === "direct" ? conversation.other_user : undefined}
                      name={conversationName(conversation)}
                      size={36}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline justify-between gap-3">
                        <span className="truncate text-[12.5px] font-semibold text-ink">
                          {conversationName(conversation)}
                        </span>
                        <span className="shrink-0 font-mono text-[8px] text-faint">
                          {formatListTime(conversation.last_message_at, timeFormat) || t("No messages")}
                        </span>
                      </span>
                      <span className="mt-0.5 flex items-center justify-between gap-2">
                        <span className="truncate text-[11px] text-muted">{lastPreview(conversation)}</span>
                        {conversation.unread_count > 0 ? (
                          <span className="flex h-[17px] min-w-[17px] items-center justify-center rounded-[2px] bg-brand px-1 font-mono text-[8px] font-semibold text-white">
                            {conversation.unread_count > 99 ? "99+" : conversation.unread_count}
                          </span>
                        ) : (
                          <ArrowRight className="h-3 w-3 shrink-0 text-faint transition-transform group-hover:translate-x-0.5 group-hover:text-brand" />
                        )}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <div className="px-4 py-10 text-center">
                <MessagesSquare className="mx-auto h-6 w-6 text-faint" />
                <p className="mt-3 font-display text-2xl tracking-[-0.02em] text-ink">
                  {t("No conversations yet")}.
                </p>
                <p className="mt-1 text-[12px] text-muted">
                  {t("Start a direct message or create a group.")}
                </p>
                <Button size="sm" className="mt-4" onClick={() => navigate("/app/new")}>
                  {t("Start a conversation")}
                </Button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
