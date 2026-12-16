import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  Check,
  MessageSquarePlus,
  Search,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { useCreateConversation, useUserSearch } from "../hooks/data";
import { useRealtimeStore } from "../stores/realtime";
import { useUiStore } from "../stores/ui";
import { toast } from "../stores/toast";
import { cn } from "../lib/utils";
import { useI18n } from "../lib/i18n";
import type { PublicUser } from "../types";
import {
  Avatar,
  Button,
  EmptyState,
  Field,
  Input,
  Spinner,
  Textarea,
} from "../components/ui";

export function NewConversationPage({ initialTab = "people" }: { initialTab?: "people" | "group" }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const createConversation = useCreateConversation();
  const online = useRealtimeStore((state) => state.online);
  const setActiveConversationId = useUiStore((state) => state.setActiveConversationId);
  const setMobilePane = useUiStore((state) => state.setMobilePane);
  const [tab, setTab] = useState<"people" | "group">(initialTab);
  const [query, setQuery] = useState("");
  const [creatingId, setCreatingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [selected, setSelected] = useState<Record<string, PublicUser>>({});
  const users = useUserSearch(query);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  function openConversation(conversationId: string) {
    setActiveConversationId(conversationId);
    setMobilePane("chat");
    navigate(`/app/c/${conversationId}`);
  }

  async function startDirect(user: PublicUser) {
    if (creatingId) return;
    setCreatingId(user.id);
    try {
      const detail = await createConversation.mutateAsync({
        type: "direct",
        member_ids: [user.id],
      });
      openConversation(detail.id);
    } catch (error) {
      toast(t("Could not start conversation"), {
        description: error instanceof Error ? error.message : undefined,
        tone: "danger",
      });
    } finally {
      setCreatingId(null);
    }
  }

  function toggleSelected(user: PublicUser) {
    setSelected((current) => {
      const next = { ...current };
      if (next[user.id]) delete next[user.id];
      else next[user.id] = user;
      return next;
    });
  }

  async function createGroup() {
    const memberIds = Object.keys(selected);
    if (!name.trim()) {
      toast(t("Add a group name"), { tone: "danger" });
      return;
    }
    if (memberIds.length === 0) {
      toast(t("Add at least one member"), { tone: "danger" });
      return;
    }
    try {
      const detail = await createConversation.mutateAsync({
        type: "group",
        name: name.trim(),
        description: description.trim(),
        member_ids: memberIds,
      });
      toast(t("Group created"), { tone: "success" });
      openConversation(detail.id);
    } catch (error) {
      toast(t("Could not create group"), {
        description: error instanceof Error ? error.message : undefined,
        tone: "danger",
      });
    }
  }

  const selectedUsers = Object.values(selected);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-canvas">
      <header className="flex h-[68px] shrink-0 items-center gap-3 border-b border-line bg-canvas px-4 md:px-6">
        <Button variant="ghost" size="sm" icon={<ArrowLeft className="h-4 w-4" />} onClick={() => navigate("/app")}>
          {t("Back")}
        </Button>
        <span className="h-4 w-px bg-line" />
        <h1 className="font-display text-2xl leading-none tracking-[-0.03em] text-ink">
          {t("New conversation")}
        </h1>
      </header>

      <div className="mx-auto w-full max-w-3xl px-5 py-7">
        <div className="mb-6 flex border-b border-line">
          <button
            type="button"
            onClick={() => setTab("people")}
            className={cn(
              "-mb-px flex flex-1 items-center justify-center gap-2 border-b-2 py-2.5 text-[11.5px] font-medium transition-colors",
              tab === "people" ? "border-brand text-ink" : "border-transparent text-muted hover:text-ink",
            )}
          >
            <MessageSquarePlus className="h-3.5 w-3.5" /> {t("Direct message")}
          </button>
          <button
            type="button"
            onClick={() => setTab("group")}
            className={cn(
              "-mb-px flex flex-1 items-center justify-center gap-2 border-b-2 py-2.5 text-[11.5px] font-medium transition-colors",
              tab === "group" ? "border-brand text-ink" : "border-transparent text-muted hover:text-ink",
            )}
          >
            <Users className="h-3.5 w-3.5" /> {t("New group")}
          </button>
        </div>

        {tab === "group" ? (
          <div className="mb-5 space-y-3 border border-line bg-surface p-4">
            <div className="flex items-center gap-2 text-[11px] font-medium text-faint">
              <Users className="h-3.5 w-3.5" /> {t("Group details")}
            </div>
            <Field label={t("Name")}>
              <Input
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder={t("Product team")}
                maxLength={80}
              />
            </Field>
            <Field label={t("Description")} hint={t("Optional")}>
              <Textarea
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder={t("What is this group about?")}
                rows={2}
                maxLength={500}
              />
            </Field>
            {selectedUsers.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {selectedUsers.map((user) => (
                  <span
                    key={user.id}
                    className="flex items-center gap-1.5 border border-brand/30 bg-brand-soft py-0.5 pl-0.5 pr-2 font-mono text-[9px] text-ink"
                  >
                    <Avatar user={user} size={20} />
                    {user.display_name}
                    <button
                      type="button"
                      onClick={() => toggleSelected(user)}
                      className="text-muted hover:text-danger"
                      aria-label={t("Remove {name}", { name: user.display_name })}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-faint" />
          <Input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("Search people by name or @username")}
            className="h-11 pl-10"
          />
        </div>

        <div className="mt-4 min-h-[280px]">
          {query.trim().length < 2 ? (
            <EmptyState
              icon={<Search className="h-6 w-6" />}
              title={t("Search for people")}
              description={t("Type at least two characters to find someone by display name or username.")}
            />
          ) : users.isLoading ? (
            <div className="flex justify-center py-16">
              <Spinner />
            </div>
          ) : (users.data ?? []).length === 0 ? (
            <EmptyState
              icon={<UserPlus className="h-6 w-6" />}
              title={t("No people found")}
              description={t("Try a different spelling, or invite them another way.")}
            />
          ) : (
            <div className="border-t border-line">
              {(users.data ?? []).map((user) => {
                const isSelected = Boolean(selected[user.id]);
                return (
                  <button
                    key={user.id}
                    type="button"
                    onClick={() => (tab === "group" ? toggleSelected(user) : void startDirect(user))}
                    className={cn(
                      "flex w-full items-center gap-3 border-b border-line px-3 py-3 text-left transition-colors",
                      tab === "group" && isSelected
                        ? "bg-brand-soft/50"
                        : "hover:bg-surface-2",
                    )}
                  >
                    <Avatar user={user} size={40} online={online[user.id]} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-ink">
                        {user.display_name}
                      </span>
                      <span className="block truncate text-xs text-muted">@{user.username}</span>
                      {user.custom_status ? (
                        <span className="block truncate text-[11px] text-faint">
                          {user.custom_status}
                        </span>
                      ) : null}
                    </span>
                    {tab === "people" ? (
                      creatingId === user.id ? (
                        <Spinner className="h-4 w-4" />
                      ) : (
                        <span className="border border-brand/25 px-2.5 py-1 text-[11px] font-medium text-brand">
                          {t("Message")}
                        </span>
                      )
                    ) : (
                      <span
                        className={cn(
                          "flex h-5 w-5 items-center justify-center border text-[10px]",
                          isSelected ? "border-brand bg-brand text-white" : "border-line-strong",
                        )}
                      >
                        {isSelected ? <Check className="h-3 w-3" /> : null}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {tab === "group" ? (
          <div className="sticky bottom-0 mt-4 flex items-center justify-between gap-3 border-t border-line bg-canvas py-3">
            <p className="text-xs text-muted">
              {t("{count} {members} selected", { count: selectedUsers.length, members: t(selectedUsers.length === 1 ? "member" : "members") })}
            </p>
            <Button
              onClick={() => void createGroup()}
              loading={createConversation.isPending}
              disabled={!name.trim() || selectedUsers.length === 0}
            >
              {t("Create group")}
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
