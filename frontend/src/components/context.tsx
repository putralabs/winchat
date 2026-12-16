import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Bell,
  BellOff,
  Camera,
  ChevronDown,
  ChevronUp,
  Copy,
  FileText,
  Link2,
  Loader2,
  LogOut,
  Pencil,
  PinOff,
  Plus,
  Search,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import { conversationHandle, conversationName, isMuted } from "../lib/conversation";
import { useI18n } from "../lib/i18n";
import { cn, isImage } from "../lib/utils";
import {
  useConversationMedia,
  useConversationPreferences,
  usePinnedMessages,
  useUpdateConversation,
  useUserSearch,
} from "../hooks/data";
import { useAuthStore } from "../stores/auth";
import { useRealtimeStore } from "../stores/realtime";
import { useUiStore, type ContextTab } from "../stores/ui";
import { toast } from "../stores/toast";
import type { Attachment, ConversationDetail, ConversationMember } from "../types";
import { AttachmentCard, ProtectedImage } from "./media";
import {
  Avatar,
  Badge,
  Button,
  EmptyState,
  Field,
  IconButton,
  Input,
  Modal,
  Spinner,
  Textarea,
} from "./ui";

export function ContextPanel({
  conversation,
  open,
  onClose,
  onOpenImage,
}: {
  conversation: ConversationDetail;
  open: boolean;
  onClose: () => void;
  onOpenImage: (attachment: Attachment) => void;
}) {
  const { t, formatDate } = useI18n();
  const tab = useUiStore((state) => state.contextTab);
  const setTab = useUiStore((state) => state.setContextTab);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const currentUser = useAuthStore((state) => state.user);
  const online = useRealtimeStore((state) => state.online);
  const media = useConversationMedia(conversation.id, open && tab === "media");
  const pinned = usePinnedMessages(conversation.id, open && tab === "pinned");
  const updateConversation = useUpdateConversation(conversation.id);
  const preferences = useConversationPreferences(conversation.id);

  const [editOpen, setEditOpen] = useState(false);
  const [name, setName] = useState(conversation.name ?? "");
  const [description, setDescription] = useState(conversation.description ?? "");
  const [avatarUrl, setAvatarUrl] = useState<string | null>(conversation.avatar_url);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [addQuery, setAddQuery] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [removeTarget, setRemoveTarget] = useState<ConversationMember | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteCode, setInviteCode] = useState("");
  const [permissionsOpen, setPermissionsOpen] = useState(false);
  const userSearch = useUserSearch(addQuery);

  useEffect(() => {
    setName(conversation.name ?? "");
    setDescription(conversation.description ?? "");
    setAvatarUrl(conversation.avatar_url);
  }, [conversation.id, conversation.name, conversation.description, conversation.avatar_url]);

  const canManage = conversation.type === "group" && conversation.role !== "member";
  const canEditInfo = conversation.type === "group" && conversation.capabilities.edit_info;
  const canInvite = conversation.type === "group" && conversation.capabilities.invite_members;
  const isOwner = conversation.type === "group" && conversation.role === "owner";
  const muted = isMuted(conversation);

  const addMembers = useMutation({
    mutationFn: (userIds: string[]) => api.conversations.addMembers(conversation.id, userIds),
    onSuccess: (members) => {
      queryClient.setQueryData(["conversation", conversation.id], {
        ...conversation,
        members,
        member_count: members.length,
      });
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
      toast(t("Added {count} {members}", { count: selected.size, members: t(selected.size === 1 ? "member" : "members") }), {
        tone: "success",
      });
      setAddOpen(false);
      setSelected(new Set());
      setAddQuery("");
    },
    onError: (error) =>
      toast(t("Could not add members"), {
        description: error instanceof Error ? error.message : undefined,
        tone: "danger",
      }),
  });

  const removeMember = useMutation({
    mutationFn: (userId: string) => api.conversations.removeMember(conversation.id, userId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["conversation", conversation.id] });
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
      toast(t("Member removed"), { tone: "success" });
      setRemoveTarget(null);
    },
    onError: (error) =>
      toast(t("Could not remove member"), {
        description: error instanceof Error ? error.message : undefined,
        tone: "danger",
      }),
  });

  const updateRole = useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: "owner" | "admin" | "member" }) =>
      api.conversations.updateMemberRole(conversation.id, userId, role),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["conversation", conversation.id] });
      toast(t("Member role updated"), { tone: "success" });
    },
    onError: (error) =>
      toast(t("Could not update role"), {
        description: error instanceof Error ? error.message : undefined,
        tone: "danger",
      }),
  });

  const createInvite = useMutation({
    mutationFn: () => api.conversations.createInvite(conversation.id, {}),
    onSuccess: (invite) => {
      setInviteCode(invite.code ?? "");
    },
    onError: (error) =>
      toast(t("Could not create invite link"), {
        description: error instanceof Error ? error.message : undefined,
        tone: "danger",
      }),
  });

  const leave = useMutation({
    mutationFn: () => api.conversations.remove(conversation.id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
      queryClient.removeQueries({ queryKey: ["conversation", conversation.id] });
      queryClient.removeQueries({ queryKey: ["messages", conversation.id] });
      toast(conversation.type === "group" ? t("You left the group") : t("Conversation removed"), {
        tone: "success",
      });
      navigate("/app");
    },
    onError: (error) =>
      toast(t("Could not leave conversation"), {
        description: error instanceof Error ? error.message : undefined,
        tone: "danger",
      }),
  });

  const availableUsers = useMemo(() => {
    const existing = new Set(conversation.members.map((member) => member.user_id));
    return (userSearch.data ?? []).filter((user) => !existing.has(user.id));
  }, [conversation.members, userSearch.data]);

  function toggleSelected(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleMute() {
    const mutedUntil = muted ? null : new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString();
    preferences.mutate(
      { muted_until: mutedUntil },
      {
        onSuccess: () =>
          toast(muted ? t("Notifications unmuted") : t("Muted for 8 hours"), { tone: "success" }),
        onError: (error) =>
          toast(t("Could not update notifications"), {
            description: error instanceof Error ? error.message : undefined,
            tone: "danger",
          }),
      },
    );
  }

  async function changeGroupPhoto(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast(t("Choose an image file"), { tone: "danger" });
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast(t("Image is too large"), { description: t("Use an image under 5 MB."), tone: "danger" });
      return;
    }
    setUploadingAvatar(true);
    try {
      const result = await api.attachments.upload(file);
      setAvatarUrl(result.url);
      updateConversation.mutate(
        { avatar_url: result.url },
        {
          onSuccess: () => toast(t("Group photo updated"), { tone: "success" }),
          onError: (error) =>
            toast(t("Could not update group"), {
              description: error instanceof Error ? error.message : undefined,
              tone: "danger",
            }),
        },
      );
    } catch (error) {
      toast(t("Could not upload photo"), {
        description: error instanceof Error ? error.message : undefined,
        tone: "danger",
      });
    } finally {
      setUploadingAvatar(false);
    }
  }

  function archive() {
    const restoring = Boolean(conversation.archived_at);
    preferences.mutate(
      { archived: !restoring },
      {
        onSuccess: () => {
          toast(restoring ? t("Conversation restored") : t("Conversation archived"), {
            tone: "success",
          });
          if (!restoring) navigate("/app");
        },
        onError: (error) =>
          toast(restoring ? t("Could not restore conversation") : t("Could not archive"), {
            description: error instanceof Error ? error.message : undefined,
            tone: "danger",
          }),
      },
    );
  }

  if (!open) return null;

  const tabs: { id: ContextTab; label: string }[] = [
    { id: "info", label: t("Info") },
    { id: "media", label: t("Media") },
    { id: "pinned", label: t("Pinned") },
  ];

  return (
    <>
      <button
        type="button"
        aria-label={t("Close details")}
        onClick={onClose}
        className="fixed inset-0 z-30 bg-black/40 xl:hidden"
      />
      <aside className="fixed inset-y-0 right-0 z-40 flex w-[340px] max-w-[86vw] shrink-0 flex-col border-l border-line bg-sidebar shadow-[-20px_0_60px_-30px_rgba(0,0,0,0.7)] xl:static xl:z-auto xl:max-w-none xl:shadow-none">
        <header className="flex h-[68px] shrink-0 items-center justify-between border-b border-line px-4">
          <h2 className="font-display text-xl leading-none tracking-[-0.02em] text-ink">
            {t("Details")}
          </h2>
          <IconButton label={t("Close details")} onClick={onClose}>
            <X className="h-4 w-4" />
          </IconButton>
        </header>

        <div className="border-b border-line px-4 py-4">
          <div className="flex items-center gap-3">
            <Avatar
              user={conversation.type === "direct" ? conversation.other_user : undefined}
              name={conversationName(conversation)}
              src={conversation.type === "group" ? conversation.avatar_url : undefined}
              size={52}
            />
            <div className="min-w-0">
              <p className="truncate font-display text-2xl leading-none tracking-[-0.02em] text-ink">
                {conversationName(conversation)}
              </p>
              <p className="mt-1 truncate text-[11px] text-muted">
                {conversationHandle(conversation)}
              </p>
            </div>
          </div>
          {conversation.description ? (
            <p className="mt-3 text-xs leading-relaxed text-muted">{conversation.description}</p>
          ) : null}
          {conversation.type === "direct" && conversation.other_user ? (
            <p className="mt-3 text-xs leading-relaxed text-muted">
              {conversation.other_user.bio || conversation.other_user.custom_status || t("No bio yet.")}
            </p>
          ) : null}
        </div>

        <div className="flex gap-5 border-b border-line px-4">
          {tabs.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={cn(
                "-mb-px border-b-2 py-2.5 text-[11.5px] font-medium transition-colors",
                tab === item.id
                  ? "border-brand text-ink"
                  : "border-transparent text-muted hover:text-ink",
              )}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
          {tab === "info" ? (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-2">
                <Button variant="secondary" size="sm" onClick={toggleMute} loading={preferences.isPending}>
                  {muted ? <Bell className="h-3.5 w-3.5" /> : <BellOff className="h-3.5 w-3.5" />}
                  {muted ? t("Unmute") : t("Mute")}
                </Button>
                <Button variant="secondary" size="sm" onClick={archive} loading={preferences.isPending}>
                  {conversation.archived_at ? t("Unarchive") : t("Archive")}
                </Button>
                {canEditInfo ? (
                  <Button variant="secondary" size="sm" onClick={() => setEditOpen(true)}>
                    <Pencil className="h-3.5 w-3.5" /> {t("Edit")}
                  </Button>
                ) : null}
                <Button
                  variant="secondary"
                  size="sm"
                  className={cn(
                    "border-danger/30 text-danger hover:border-danger hover:bg-danger/5",
                    conversation.type !== "group" && "col-span-2",
                  )}
                  onClick={() => setConfirmLeave(true)}
                >
                  <LogOut className="h-3.5 w-3.5" />
                  {conversation.type === "group" ? t("Leave") : t("Delete")}
                </Button>
              </div>

              {conversation.type === "group" ? (
                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <h3 className="flex items-center gap-1.5 text-[12px] font-semibold text-ink">
                      <Users className="h-3.5 w-3.5 text-muted" /> {t("Members")} ({conversation.member_count})
                    </h3>
                    {canInvite ? (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setInviteCode("");
                            setInviteOpen(true);
                          }}
                          className="flex items-center gap-1 border border-line-strong px-2 py-1 text-[11px] font-medium text-ink transition-colors hover:bg-surface-2"
                        >
                          <Link2 className="h-3 w-3" /> {t("Invite")}
                        </button>
                        <button
                          type="button"
                          onClick={() => setAddOpen(true)}
                          className="flex items-center gap-1 border border-brand/25 px-2 py-1 text-[11px] font-medium text-brand transition-colors hover:bg-brand-soft"
                        >
                          <Plus className="h-3 w-3" /> {t("Add")}
                        </button>
                      </div>
                    ) : null}
                  </div>
                  <div className="space-y-0.5">
                    {conversation.members.map((member) => (
                      <div
                        key={member.id}
                        className="group flex items-center gap-2.5 border-b border-line px-1 py-2.5 transition-colors last:border-b-0 hover:bg-surface-2/40"
                      >
                        <Avatar user={member.user} size={32} online={online[member.user_id]} />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[12.5px] font-medium text-ink">
                            {member.user.display_name}
                          </p>
                          <p className="truncate text-[10.5px] text-muted">@{member.user.username}</p>
                        </div>
                        <div className="ml-auto flex shrink-0 items-center">
                          {member.role === "owner" ? (
                            <Badge tone="brand">{member.role}</Badge>
                          ) : isOwner && member.user_id !== currentUser?.id ? (
                            <select
                              value={member.role}
                              onChange={(event) =>
                                updateRole.mutate({
                                  userId: member.user_id,
                                  role: event.target.value as "owner" | "admin" | "member",
                                })
                              }
                              className="h-7 w-[84px] border border-line bg-surface px-1.5 text-[10px] text-muted outline-none focus:border-brand"
                              aria-label={t("Role for {name}", { name: member.user.display_name })}
                            >
                              <option value="member">{t("Member")}</option>
                              <option value="admin">{t("Admin")}</option>
                              <option value="owner">{t("Owner")}</option>
                            </select>
                          ) : member.role !== "member" ? (
                            <Badge tone={member.role === "admin" ? "neutral" : "brand"}>
                              {member.role}
                            </Badge>
                          ) : null}
                          {canManage && member.role !== "owner" && member.user_id !== conversation.other_user?.id ? (
                            <button
                              type="button"
                              onClick={() => setRemoveTarget(member)}
                              aria-label={t("Remove {name}", { name: member.user.display_name })}
                              className="w-0 shrink-0 overflow-hidden rounded p-0 text-faint opacity-0 transition-all duration-150 hover:bg-danger/10 hover:text-danger focus-visible:ml-1 focus-visible:w-[22px] focus-visible:p-1 focus-visible:opacity-100 group-hover:ml-1 group-hover:w-[22px] group-hover:p-1 group-hover:opacity-100"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                  {isOwner ? (
                    <div className="mt-4 border border-line bg-surface-2/30 p-3">
                      <button
                        type="button"
                        onClick={() => setPermissionsOpen((open) => !open)}
                        aria-expanded={permissionsOpen}
                        className="flex w-full items-center justify-between gap-2 text-left"
                      >
                        <span>
                          <span className="block text-[12px] font-semibold text-ink">
                            {t("Group permissions")}
                          </span>
                          <span className="mt-0.5 block text-[11px] leading-relaxed text-muted">
                            {t("Decide which roles can do each action.")}
                          </span>
                        </span>
                        {permissionsOpen ? (
                          <ChevronUp className="h-5 w-5 shrink-0 text-muted" />
                        ) : (
                          <ChevronDown className="h-5 w-5 shrink-0 text-muted" />
                        )}
                      </button>
                      {permissionsOpen ? (
                        <div className="mt-2 space-y-2">
                          {([
                            ["send_messages", t("Send messages")],
                            ["invite_members", t("Invite members")],
                            ["edit_info", t("Edit group info")],
                            ["pin_messages", t("Pin messages")],
                            ["delete_messages", t("Delete member messages")],
                            ["mention_everyone", t("Mention everyone")],
                          ] as const).map(([key, label]) => (
                            <label key={key} className="flex items-center justify-between gap-3">
                              <span className="text-[11.5px] text-muted">{label}</span>
                              <select
                                value={conversation.permissions[key] ?? (key === "send_messages" ? "everyone" : "admin")}
                                onChange={(event) =>
                                  updateConversation.mutate({
                                    permissions: {
                                      ...conversation.permissions,
                                      [key]: event.target.value as "everyone" | "admin",
                                    },
                                  })
                                }
                                className="h-8 border border-line-strong bg-surface px-2 text-[11px] text-ink outline-none focus:border-brand"
                              >
                                <option value="everyone">{t("Everyone")}</option>
                                <option value="admin">{t("Admins")}</option>
                              </select>
                            </label>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="space-y-2">
                  <h3 className="text-[12px] font-semibold text-ink">{t("About")}</h3>
                  <div className="border border-line bg-surface/60 p-3 text-[12px] leading-relaxed text-muted">
                    <p>
                      <span className="font-medium text-ink">{t("Username")}:</span> @
                      {conversation.other_user?.username ?? "unknown"}
                    </p>
                    <p className="mt-1">
                      <span className="font-medium text-ink">{t("Joined")}:</span>{" "}
                      {conversation.other_user ? formatDate(conversation.other_user.created_at) : t("Unknown")}
                    </p>
                  </div>
                </div>
              )}
            </div>
          ) : tab === "media" ? (
            media.isLoading ? (
              <div className="flex justify-center py-12">
                <Spinner />
              </div>
            ) : (media.data ?? []).length === 0 ? (
              <EmptyState
                icon={<FileText className="h-6 w-6" />}
                title={t("No media yet")}
                description={t("Photos, videos, and files shared here will appear in this tab.")}
              />
            ) : (
              <div className="space-y-2">
                <div className="grid grid-cols-3 gap-1.5">
                  {(media.data ?? [])
                    .filter((attachment) => isImage(attachment.mime_type))
                    .map((attachment) => (
                      <button
                        key={attachment.id}
                        type="button"
                        onClick={() => onOpenImage(attachment)}
                        className="overflow-hidden border border-line"
                      >
                        <ProtectedImage
                          url={attachment.url}
                          alt={attachment.file_name}
                          className="aspect-square w-full"
                        />
                      </button>
                    ))}
                </div>
                {(media.data ?? [])
                  .filter((attachment) => !isImage(attachment.mime_type))
                  .map((attachment) => (
                    <AttachmentCard key={attachment.id} attachment={attachment} />
                  ))}
              </div>
            )
          ) : pinned.isLoading ? (
            <div className="flex justify-center py-12">
              <Spinner />
            </div>
          ) : (pinned.data ?? []).length === 0 ? (
            <EmptyState
              icon={<PinOff className="h-6 w-6" />}
              title={t("No pinned messages")}
              description={t("Pin important messages to keep them within reach.")}
            />
          ) : (
            <div className="space-y-2">
              {(pinned.data ?? []).map((message) => (
                <div key={message.id} className="border border-line bg-surface/60 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-[11.5px] font-medium text-ink">
                      {message.sender?.display_name ?? t("Unknown")}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        api.messages
                          .pin(message.id, false)
                          .then(() => {
                            queryClient.invalidateQueries({ queryKey: ["pinned", conversation.id] });
                            toast(t("Message unpinned"), { tone: "success" });
                          })
                          .catch((error: unknown) =>
                            toast(t("Could not unpin"), {
                              description: error instanceof Error ? error.message : undefined,
                              tone: "danger",
                            }),
                          );
                      }}
                      className="rounded p-1 text-faint transition-colors hover:bg-surface-2 hover:text-ink"
                      aria-label={t("Unpin message")}
                    >
                      <PinOff className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <p className="mt-1 line-clamp-3 text-xs leading-relaxed text-muted">
                    {message.deleted_at ? t("This message was deleted") : message.content || t("Attachment")}
                  </p>
                  <p className="mt-1.5 text-[10px] text-faint">{formatDate(message.created_at)}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </aside>

      <Modal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title={t("Edit group")}
        description={t("Update the name and description for everyone.")}
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditOpen(false)}>
              {t("Cancel")}
            </Button>
            <Button
              loading={updateConversation.isPending}
              disabled={!name.trim()}
              onClick={() =>
                updateConversation.mutate(
                  { name: name.trim(), description: description.trim(), avatar_url: avatarUrl ?? undefined },
                  {
                    onSuccess: () => {
                      toast(t("Group updated"), { tone: "success" });
                      setEditOpen(false);
                    },
                    onError: (error) =>
                      toast(t("Could not update group"), {
                        description: error instanceof Error ? error.message : undefined,
                        tone: "danger",
                      }),
                  },
                )
              }
            >
              {t("Save changes")}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {conversation.type === "group" ? (
            <div className="flex items-center gap-3">
              <Avatar name={name || conversationName(conversation)} src={avatarUrl} size={56} />
              <div>
                <p className="text-[12px] font-medium text-ink">{t("Group photo")}</p>
                <button
                  type="button"
                  onClick={() => avatarInputRef.current?.click()}
                  disabled={uploadingAvatar}
                  className="mt-1 inline-flex items-center gap-1.5 border border-line-strong px-2.5 py-1 text-[11px] font-medium text-ink transition-colors hover:bg-surface-2 disabled:opacity-60"
                >
                  {uploadingAvatar ? <Loader2 className="h-3 w-3 animate-spin" /> : <Camera className="h-3 w-3" />}
                  {t("Change group photo")}
                </button>
                <input ref={avatarInputRef} type="file" accept="image/*" className="hidden" onChange={changeGroupPhoto} />
              </div>
            </div>
          ) : null}
          <Field label={t("Group name")}>
            <Input value={name} onChange={(event) => setName(event.target.value)} maxLength={80} />
          </Field>
          <Field label={t("Description")}>
            <Textarea
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              rows={3}
              maxLength={500}
              placeholder={t("What is this group about?")}
            />
          </Field>
        </div>
      </Modal>

      <Modal
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        title={t("Invite to group")}
        description={t("Create a link that lets people join this group.")}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setInviteOpen(false)}>
              {t("Close")}
            </Button>
            <Button
              loading={createInvite.isPending}
              icon={<Link2 className="h-3.5 w-3.5" />}
              onClick={() => createInvite.mutate()}
            >
              {inviteCode ? t("New link") : t("Create link")}
            </Button>
          </>
        }
      >
        {inviteCode ? (
          <div className="space-y-3">
            <p className="text-sm leading-relaxed text-muted">
              {t("Anyone with this link can join the group. It expires in 7 days.")}
            </p>
            <div className="flex gap-2">
              <Input readOnly value={`${window.location.origin}/join/${inviteCode}`} />
              <Button
                variant="secondary"
                icon={<Copy className="h-3.5 w-3.5" />}
                onClick={() => {
                  void navigator.clipboard?.writeText(
                    `${window.location.origin}/join/${inviteCode}`,
                  );
                  toast(t("Invite link copied"), { tone: "success" });
                }}
              >
                {t("Copy")}
              </Button>
            </div>
          </div>
        ) : (
          <p className="text-sm leading-relaxed text-muted">
            {t("Create a shareable link for this group. Links can be revoked by creating a new one.")}
          </p>
        )}
      </Modal>

      <Modal
        open={addOpen}
        onClose={() => {
          setAddOpen(false);
          setSelected(new Set());
        }}
        title={t("Add members")}
        description={t("Search for people and add them to this group.")}
        footer={
          <>
            <Button variant="ghost" onClick={() => setAddOpen(false)}>
              {t("Cancel")}
            </Button>
            <Button
              loading={addMembers.isPending}
              disabled={selected.size === 0}
              onClick={() => addMembers.mutate(Array.from(selected))}
            >
              {t("Add")} {selected.size > 0 ? selected.size : ""}
            </Button>
          </>
        }
      >
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-faint" />
          <Input
            value={addQuery}
            onChange={(event) => setAddQuery(event.target.value)}
            placeholder={t("Search by name or username")}
            className="pl-9"
          />
        </div>
        <div className="mt-3 min-h-[180px] space-y-1">
          {addQuery.trim().length < 2 ? (
            <p className="py-10 text-center text-xs text-muted">{t("Type at least two characters.")}</p>
          ) : userSearch.isLoading ? (
            <div className="flex justify-center py-10">
              <Spinner />
            </div>
          ) : availableUsers.length === 0 ? (
            <p className="py-10 text-center text-xs text-muted">{t("No people to add.")}</p>
          ) : (
            availableUsers.map((user) => {
              const checked = selected.has(user.id);
              return (
                <button
                  key={user.id}
                  type="button"
                  onClick={() => toggleSelected(user.id)}
                  className={cn(
                    "flex w-full items-center gap-3 border-b border-line px-2 py-2.5 text-left transition-colors last:border-b-0",
                    checked ? "bg-brand-soft" : "hover:bg-surface-2",
                  )}
                >
                  <Avatar user={user} size={34} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-ink">
                      {user.display_name}
                    </span>
                    <span className="block truncate text-xs text-muted">@{user.username}</span>
                  </span>
                  <span
                    className={cn(
                      "flex h-4 w-4 items-center justify-center rounded-[2px] border font-mono text-[9px]",
                      checked ? "border-brand bg-brand text-white" : "border-line-strong",
                    )}
                  >
                    {checked ? "✓" : ""}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </Modal>

      <Modal
        open={Boolean(removeTarget)}
        onClose={() => setRemoveTarget(null)}
        title={t("Remove member")}
        description={
          removeTarget
            ? t("Remove {name} from this group?", { name: removeTarget.user.display_name })
            : undefined
        }
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setRemoveTarget(null)}>
              {t("Cancel")}
            </Button>
            <Button
              variant="danger"
              loading={removeMember.isPending}
              onClick={() => removeTarget && removeMember.mutate(removeTarget.user_id)}
            >
              {t("Remove")}
            </Button>
          </>
        }
      >
        <p className="text-sm leading-relaxed text-muted">
          {t("They will lose access to the conversation. You can add them again later.")}
        </p>
      </Modal>

      <Modal
        open={confirmLeave}
        onClose={() => setConfirmLeave(false)}
        title={conversation.type === "group" ? "Leave group" : "Delete conversation"}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmLeave(false)}>
              {t("Cancel")}
            </Button>
            <Button variant="danger" loading={leave.isPending} onClick={() => leave.mutate()}>
              {conversation.type === "group" ? t("Leave") : t("Delete")}
            </Button>
          </>
        }
      >
        <p className="text-sm leading-relaxed text-muted">
          {conversation.type === "group"
            ? "You will stop receiving messages from this group. Your existing messages stay visible to the remaining members."
            : "This removes the conversation from your list. The other person keeps their copy."}
        </p>
      </Modal>
    </>
  );
}
