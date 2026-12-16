import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AlertCircle,
  Check,
  CheckCheck,
  Clock,
  Copy,
  Edit3,
  Ellipsis,
  Flag,
  Forward,
  MessageSquare,
  Pin,
  Reply,
  RotateCcw,
  Smile,
  Trash2,
} from "lucide-react";
import { formatTime } from "../lib/format";
import { cn, isAudio, isImage, isVideo } from "../lib/utils";
import type { Attachment, ConversationDetail, Message } from "../types";
import { toast } from "../stores/toast";
import { useI18n } from "../lib/i18n";
import { Avatar, Tooltip } from "./ui";
import {
  AttachmentCard,
  AudioAttachment,
  ImageAttachment,
  VideoAttachment,
} from "./media";

export const EMOJI_CHOICES = ["👍", "❤️", "😂", "🎉", "🙌", "👀", "🔥", "✅", "😮", "😢", "🙏", "💡"];

export function renderRichText(content: string): ReactNode[] {
  const tokens = content.split(/(https?:\/\/[^\s]+|@[a-z0-9_]{3,24})/gi);
  return tokens.map((token, index) => {
    if (/^https?:\/\//i.test(token)) {
      return (
        <a
          key={`${token}-${index}`}
          href={token}
          target="_blank"
          rel="noreferrer noopener"
          className="font-medium underline decoration-current/30 underline-offset-2 hover:decoration-current"
        >
          {token}
        </a>
      );
    }
    if (/^@[a-z0-9_]{3,24}$/i.test(token)) {
      return (
        <span key={`${token}-${index}`} className="rounded bg-brand/20 px-1 font-medium text-brand-2">
          {token}
        </span>
      );
    }
    return <span key={`text-${index}`}>{token}</span>;
  });
}

export function MessageContent({
  message,
  onOpenImage,
  compact = false,
}: {
  message: Message;
  onOpenImage?: (attachment: Attachment) => void;
  compact?: boolean;
}) {
  const { t } = useI18n();
  const images = message.attachments.filter((attachment) => isImage(attachment.mime_type));
  const videos = message.attachments.filter((attachment) => isVideo(attachment.mime_type));
  const audios = message.attachments.filter((attachment) => isAudio(attachment.mime_type));
  const files = message.attachments.filter(
    (attachment) =>
      !isImage(attachment.mime_type) &&
      !isVideo(attachment.mime_type) &&
      !isAudio(attachment.mime_type),
  );

  return (
    <div className="min-w-0 space-y-2">
      {message.reply_preview ? (
        <div className="border-l-2 border-brand bg-brand-soft px-2.5 py-1.5 text-[11.5px]">
          <p className="text-[11px] font-semibold text-brand">
            {message.reply_preview.sender_name}
          </p>
          <p className="truncate opacity-75">
            {message.reply_preview.deleted ? t("This message was deleted") : message.reply_preview.content}
          </p>
        </div>
      ) : null}

      {message.deleted_at ? (
        <p className="italic opacity-60">{t("This message was deleted")}</p>
      ) : message.content ? (
        <p className="whitespace-pre-wrap break-words">{renderRichText(message.content)}</p>
      ) : null}

      {images.length > 0 ? (
        <div
          className={cn(
            "grid gap-1.5",
            images.length === 1 ? "grid-cols-1" : "grid-cols-2",
            compact && "max-w-[260px]",
          )}
        >
          {images.map((attachment) => (
            <ImageAttachment
              key={attachment.id}
              attachment={attachment}
              onOpen={onOpenImage ?? (() => undefined)}
            />
          ))}
        </div>
      ) : null}

      {videos.map((attachment) => (
        <VideoAttachment key={attachment.id} attachment={attachment} />
      ))}
      {audios.map((attachment) => (
        <AudioAttachment key={attachment.id} attachment={attachment} />
      ))}
      {files.length > 0 ? (
        <div className="space-y-1.5">
          {files.map((attachment) => (
            <AttachmentCard key={attachment.id} attachment={attachment} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function Reactions({
  message,
  conversation,
  onReact,
}: {
  message: Message;
  conversation: ConversationDetail;
  onReact: (message: Message, emoji: string) => void;
}) {
  const { t } = useI18n();
  if (message.reactions.length === 0) return null;
  const memberNames = new Map(
    conversation.members.map((member) => [
      member.user_id,
      member.user.display_name || member.user.username,
    ]),
  );
  return (
    <div className="mt-1.5 flex flex-wrap gap-1">
      {message.reactions.map((reaction) => {
        const names = reaction.users.map(
          (userId) => memberNames.get(userId) ?? t("Someone"),
        );
        const description = t("{names} reacted with {emoji}", {
          names: names.join(", "),
          emoji: reaction.emoji,
        });
        return (
          <button
            key={reaction.emoji}
            type="button"
            onClick={() => onReact(message, reaction.emoji)}
            className={cn(
              "flex items-center gap-1 rounded-[2px] border px-1.5 py-0.5 text-[10.5px] transition-colors",
              reaction.reacted_by_me
                ? "border-brand/50 bg-brand/15 text-brand-2"
                : "border-line bg-surface/60 text-muted hover:border-line-strong",
            )}
            title={description}
            aria-label={description}
          >
            <span>{reaction.emoji}</span>
            <span className="font-medium">{reaction.count}</span>
          </button>
        );
      })}
    </div>
  );
}

function EmojiPopover({
  onSelect,
  onClose,
}: {
  onSelect: (emoji: string) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const handler = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) onClose();
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [onClose]);

  return (
    <div
      ref={ref}
      className="absolute bottom-full right-0 z-30 mb-2 flex max-w-[220px] flex-wrap gap-1 rounded-[2px] border border-line-strong bg-elevated p-2 shadow-xl"
    >
      {EMOJI_CHOICES.map((emoji) => (
        <button
          key={emoji}
          type="button"
          onClick={() => {
            onSelect(emoji);
            onClose();
          }}
          className="flex h-8 w-8 items-center justify-center rounded-[2px] text-base transition-colors hover:bg-surface-2"
        >
          {emoji}
        </button>
      ))}
    </div>
  );
}

export interface MessageItemProps {
  message: Message;
  conversation: ConversationDetail;
  currentUserId: string;
  previous?: Message;
  timeFormat: "12h" | "24h";
  canModerate: boolean;
  canPin: boolean;
  onReply: (message: Message) => void;
  onForward: (message: Message) => void;
  onEdit: (message: Message) => void;
  onDelete: (message: Message) => void;
  onReport: (message: Message) => void;
  onPin: (message: Message) => void;
  onReact: (message: Message, emoji: string) => void;
  onOpenThread: (message: Message) => void;
  onOpenImage: (attachment: Attachment) => void;
  onRetry?: (message: Message) => void;
  onMenuOpenChange?: (messageId: string, open: boolean, menuHeight: number) => void;
  actionsLocked?: boolean;
}

export function MessageItem({
  message,
  conversation,
  currentUserId,
  previous,
  timeFormat,
  canModerate,
  canPin,
  onReply,
  onForward,
  onEdit,
  onDelete,
  onReport,
  onPin,
  onReact,
  onOpenThread,
  onOpenImage,
  onRetry,
  onMenuOpenChange,
  actionsLocked = false,
}: MessageItemProps) {
  const { t } = useI18n();
  const isOwn = message.sender_id === currentUserId;
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handler = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [menuOpen]);

  useLayoutEffect(() => {
    if (!menuOpen) return;
    onMenuOpenChange?.(message.id, true, menuRef.current?.offsetHeight ?? 0);
    return () => onMenuOpenChange?.(message.id, false, 0);
  }, [menuOpen, message.id, onMenuOpenChange]);

  const compact = useMemo(() => {
    if (!previous) return false;
    if (previous.sender_id !== message.sender_id) return false;
    if (previous.deleted_at) return false;
    const gap = new Date(message.created_at).getTime() - new Date(previous.created_at).getTime();
    return gap < 5 * 60_000;
  }, [message.created_at, message.sender_id, previous]);

  if (message.message_type === "system") {
    return (
      <div className="flex justify-center px-4 py-2">
        <span className="border-y border-line px-3 py-1 text-[11px] text-muted">
          {message.content}
        </span>
      </div>
    );
  }

  const sender = message.sender;
  const name = sender?.display_name ?? t("Unknown");
  const canEdit = isOwn && !message.deleted_at;
  const canDelete = (isOwn || canModerate) && !message.deleted_at;
  const readByOthers =
    isOwn &&
    !message.id.startsWith("temp-") &&
    conversation.members.some(
      (member) =>
        member.user_id !== currentUserId &&
        member.last_read_sequence >= message.sequence_number,
    );
  const delivered = isOwn && (readByOthers || Boolean(message.delivered_at));

  return (
    <div
      className={cn(
        "message-row group flex gap-2.5 px-4 md:px-6",
        isOwn ? "flex-row-reverse" : "flex-row",
        compact ? "mt-0.5" : "message-row-spaced mt-3",
      )}
    >
      {!isOwn ? (
        <div className="w-8 shrink-0 pt-0.5">
          {!compact ? <Avatar user={sender} size={30} /> : null}
        </div>
      ) : null}

      <div className={cn("flex min-w-0 max-w-[min(82%,620px)] flex-col", isOwn ? "items-end" : "items-start")}>
        {!compact && !isOwn ? (
          <div className="mb-1 flex items-baseline gap-2">
            <LinkName name={name} userId={sender?.id} />
          </div>
        ) : null}

        <div className="relative">
          <div
            className={cn(
              "text-[14px] leading-relaxed",
              isOwn
                ? "message-out rounded-[3px] px-3.5 py-2.5"
                : "message-in rounded-[3px] border border-line px-3.5 py-2.5",
              message.deleted_at && "opacity-70",
            )}
          >
            <MessageContent message={message} onOpenImage={onOpenImage} />
            <div
              className={cn(
                "mt-1.5 flex items-center justify-end gap-1 text-[10px]",
                isOwn ? "opacity-55" : "text-faint",
              )}
            >
              {message.edited_at && !message.deleted_at ? <span>{t("edited")}</span> : null}
              <span>{formatTime(message.created_at, timeFormat)}</span>
              {isOwn ? (
                message.status === "sending" ? (
                  <Clock className="h-3 w-3" />
                ) : message.status === "failed" ? (
                  <span className="flex items-center gap-1 text-white">
                    <AlertCircle className="h-3 w-3" />
                    {t("failed")}
                  </span>
                ) : delivered ? (
                  <CheckCheck
                    className="h-3 w-3"
                    aria-label={readByOthers ? t("Read") : t("Delivered")}
                  />
                ) : (
                  <Check className="h-3 w-3" aria-label={t("Sent")} />
                )
              ) : null}
            </div>
          </div>

          <Reactions message={message} conversation={conversation} onReact={onReact} />

          {emojiOpen ? (
            <EmojiPopover
              onSelect={(emoji) => onReact(message, emoji)}
              onClose={() => setEmojiOpen(false)}
            />
          ) : null}

          {menuOpen ? (
            <div
              ref={menuRef}
              data-message-menu="true"
              className={cn(
                "absolute top-full z-30 mt-1 w-48 rounded-[2px] border border-line-strong bg-elevated p-1.5 shadow-xl",
                isOwn ? "right-0" : "left-0",
              )}
            >
              {canEdit ? (
                <MenuItem icon={<Edit3 className="h-3.5 w-3.5" />} label={t("Edit message")} onClick={() => { setMenuOpen(false); onEdit(message); }} />
              ) : null}
              {!message.deleted_at ? (
                <MenuItem
                  icon={<MessageSquare className="h-3.5 w-3.5" />}
                  label={t("Reply in thread")}
                  onClick={() => { setMenuOpen(false); onOpenThread(message); }}
                />
              ) : null}
              {!message.deleted_at && canPin ? (
                <MenuItem
                  icon={<Pin className="h-3.5 w-3.5" />}
                  label={message.pinned_at ? t("Unpin message") : t("Pin message")}
                  onClick={() => { setMenuOpen(false); onPin(message); }}
                />
              ) : null}
              {!message.deleted_at ? (
                <MenuItem
                  icon={<Forward className="h-3.5 w-3.5" />}
                  label={t("Forward")}
                  onClick={() => { setMenuOpen(false); onForward(message); }}
                />
              ) : null}
              {!message.deleted_at ? (
                <MenuItem
                  icon={<Copy className="h-3.5 w-3.5" />}
                  label={t("Copy text")}
                  onClick={() => {
                    navigator.clipboard?.writeText(message.content).then(
                      () => toast(t("Copied to clipboard"), { tone: "success" }),
                      () => toast(t("Could not copy"), { tone: "danger" }),
                    );
                    setMenuOpen(false);
                  }}
                />
              ) : null}
              {canDelete ? (
                <MenuItem
                  icon={<Trash2 className="h-3.5 w-3.5" />}
                  label={t("Delete message")}
                  danger
                  onClick={() => { setMenuOpen(false); onDelete(message); }}
                />
              ) : null}
              {!isOwn && !message.deleted_at ? (
                <MenuItem
                  icon={<Flag className="h-3.5 w-3.5" />}
                  label={t("Report message")}
                  danger
                  onClick={() => { setMenuOpen(false); onReport(message); }}
                />
              ) : null}
            </div>
          ) : null}

          {!message.deleted_at ? (
            <div
              className={cn(
                "absolute -top-4 z-20 flex items-center gap-0.5 rounded-[2px] border border-line-strong bg-elevated p-0.5 shadow-lg transition-opacity",
                isOwn ? "right-1" : "left-1",
                menuOpen
                  ? "opacity-100"
                  : actionsLocked
                    ? "pointer-events-none opacity-0"
                    : "opacity-0 group-hover:opacity-100 has-[button:focus-visible]:opacity-100",
              )}
            >
              <IconAction label={t("React")} onClick={() => setEmojiOpen((value) => !value)}>
                <Smile className="h-3.5 w-3.5" />
              </IconAction>
              <IconAction label={t("Reply")} onClick={() => onReply(message)}>
                <Reply className="h-3.5 w-3.5" />
              </IconAction>
              <IconAction label={t("More actions")} onClick={() => setMenuOpen((value) => !value)}>
                <Ellipsis className="h-3.5 w-3.5" />
              </IconAction>
            </div>
          ) : null}
        </div>

        {isOwn && message.status === "failed" ? (
          <button
            type="button"
            onClick={() => onRetry?.(message)}
            className="mt-1 inline-flex items-center gap-1 border border-danger/30 bg-danger/10 px-2 py-0.5 text-[11px] font-medium text-danger transition-colors hover:bg-danger/20"
          >
            <RotateCcw className="h-3 w-3" /> {t("Retry")}
          </button>
        ) : null}
      </div>
    </div>
  );
}

function LinkName({ name, userId }: { name: string; userId?: string }) {
  const content = (
    <span className="text-[12px] font-semibold text-ink">
      {name}
    </span>
  );
  if (!userId) return content;
  return (
    <a href={`/app/u/${userId}`} className="transition-opacity hover:opacity-80">
      {content}
    </a>
  );
}

function IconAction({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="flex h-6 w-6 items-center justify-center rounded-[2px] text-muted transition-colors hover:bg-surface-2 hover:text-ink"
    >
      {children}
    </button>
  );
}

function MenuItem({
  icon,
  label,
  onClick,
  danger,
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex w-full items-center gap-2 rounded-[2px] px-2 py-1.5 text-left text-[12px] transition-colors",
        danger ? "text-danger hover:bg-danger/10" : "text-ink hover:bg-surface-2",
      )}
    >
      {icon}
      {label}
    </button>
  );
}

export function DaySeparator({ date }: { date: string }) {
  return (
    <div className="my-4 flex items-center gap-3 px-5">
      <span className="h-px flex-1 bg-line" />
      <span className="text-[11px] font-medium text-muted">{date}</span>
      <span className="h-px flex-1 bg-line" />
    </div>
  );
}

export function TypingIndicator({ names }: { names: string[] }) {
  if (names.length === 0) return null;
  const label =
    names.length === 1
      ? `${names[0]} is typing`
      : names.length === 2
        ? `${names[0]} and ${names[1]} are typing`
        : `${names.length} people are typing`;

  return (
    <div className="flex animate-fade-in items-center gap-2 px-6 py-2 text-[11px] text-muted">
      <span className="flex items-center gap-1">
        <span className="typing-dot h-1 w-1 rounded-full bg-brand" />
        <span className="typing-dot h-1 w-1 rounded-full bg-brand" />
        <span className="typing-dot h-1 w-1 rounded-full bg-brand" />
      </span>
      {label}
    </div>
  );
}

export function ThreadRow({
  message,
  currentUserId,
  timeFormat,
  onOpenImage,
}: {
  message: Message;
  currentUserId: string;
  timeFormat: "12h" | "24h";
  onOpenImage: (attachment: Attachment) => void;
}) {
  const { t } = useI18n();
  const isOwn = message.sender_id === currentUserId;
  return (
    <div className={cn("flex gap-2.5", isOwn && "flex-row-reverse")}>
      <Avatar user={message.sender} size={30} />
      <div className={cn("min-w-0 max-w-[86%]", isOwn && "items-end")}>
        <div className={cn("mb-1 flex items-baseline gap-2", isOwn && "justify-end")}>
          <span className="text-[12px] font-semibold text-ink">
            {message.sender?.display_name ?? t("Unknown")}
          </span>
        </div>
        <div
          className={cn(
            "text-[13px] leading-relaxed",
            isOwn
              ? "message-out rounded-[3px] px-3 py-2"
              : "message-in bg-transparent px-0 py-0",
          )}
        >
          <MessageContent message={message} onOpenImage={onOpenImage} compact />
          <div
            className={cn(
              "mt-1.5 flex items-center justify-end gap-1 text-[10px]",
              isOwn ? "opacity-55" : "text-faint",
            )}
          >
            <span>{formatTime(message.created_at, timeFormat)}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
