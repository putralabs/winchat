import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
} from "react";
import {
  FileText,
  Image as ImageIcon,
  Loader2,
  Paperclip,
  Pencil,
  Reply,
  Send,
  Smile,
  X,
} from "lucide-react";
import { api, type SendMessagePayload } from "../lib/api";
import { cn, isImage } from "../lib/utils";
import { formatBytes } from "../lib/format";
import { useI18n } from "../lib/i18n";
import { realtime } from "../lib/ws";
import { useAuthStore } from "../stores/auth";
import { toast } from "../stores/toast";
import type { Attachment, ConversationDetail, Message } from "../types";
import { EMOJI_CHOICES } from "./message";
import { IconButton, Tooltip } from "./ui";

const MAX_FILE_SIZE = 25 * 1024 * 1024;

interface PendingUpload {
  key: string;
  name: string;
  size: number;
  progress: number;
  attachment?: Attachment;
  error?: boolean;
}

export interface ComposerProps {
  conversation: ConversationDetail;
  replyingTo?: Message | null;
  editing?: Message | null;
  threadRootId?: string;
  onSend: (payload: SendMessagePayload) => Promise<void>;
  onCancelReply: () => void;
  onCancelEdit: () => void;
  compact?: boolean;
}

function toAttachment(result: {
  id: string;
  file_name: string;
  mime_type: string;
  file_size: number;
  kind: string;
  url: string;
}): Attachment {
  return {
    id: result.id,
    message_id: null,
    file_name: result.file_name,
    mime_type: result.mime_type,
    file_size: result.file_size,
    kind: result.kind as Attachment["kind"],
    url: result.url,
  };
}

export function Composer({
  conversation,
  replyingTo,
  editing,
  threadRootId,
  onSend,
  onCancelReply,
  onCancelEdit,
  compact,
}: ComposerProps) {
  const { t } = useI18n();
  const user = useAuthStore((state) => state.user);
  const [text, setText] = useState("");
  const [uploads, setUploads] = useState<PendingUpload[]>([]);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [sending, setSending] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const emojiRef = useRef<HTMLDivElement>(null);
  const typingTimer = useRef<number | null>(null);
  const lastTypingSent = useRef(0);
  const previousEditing = useRef<string | null>(null);

  const ready = uploads.filter((upload) => upload.attachment).map((upload) => upload.attachment as Attachment);
  const uploading = uploads.some((upload) => !upload.attachment && !upload.error);
  const hasFailedUpload = uploads.some((upload) => upload.error);
  const canSend = (text.trim().length > 0 || ready.length > 0) && !uploading && !sending;

  const mentionCandidates = useMemo(() => {
    if (mentionQuery === null) return [];
    const needle = mentionQuery.toLowerCase();
    return conversation.members
      .filter((member) => member.user_id !== user?.id)
      .filter(
        (member) =>
          !needle ||
          member.user.username.toLowerCase().includes(needle) ||
          member.user.display_name.toLowerCase().includes(needle),
      )
      .slice(0, 6);
  }, [conversation.members, mentionQuery, user?.id]);

  const showEveryoneMention =
    mentionQuery !== null &&
    conversation.type === "group" &&
    conversation.capabilities.mention_everyone &&
    "everyone".includes(mentionQuery.toLowerCase());

  useEffect(() => {
    if (editing) {
      if (previousEditing.current !== editing.id) {
        setText(editing.content);
        setUploads([]);
      }
    } else if (previousEditing.current) {
      setText("");
    }
    previousEditing.current = editing?.id ?? null;
  }, [editing]);

  useEffect(() => {
    if (replyingTo) textareaRef.current?.focus();
  }, [replyingTo]);

  useEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, 144)}px`;
  }, [text]);

  useEffect(() => {
    if (!emojiOpen) return;
    const handler = (event: MouseEvent) => {
      if (!emojiRef.current?.contains(event.target as Node)) setEmojiOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [emojiOpen]);

  useEffect(() => {
    return () => {
      if (typingTimer.current) window.clearTimeout(typingTimer.current);
      realtime.send("typing.stop", { conversation_id: conversation.id });
    };
  }, [conversation.id]);

  function stopTyping() {
    if (typingTimer.current) {
      window.clearTimeout(typingTimer.current);
      typingTimer.current = null;
    }
    if (lastTypingSent.current) {
      lastTypingSent.current = 0;
      realtime.send("typing.stop", { conversation_id: conversation.id });
    }
  }

  function signalTyping() {
    const now = Date.now();
    if (now - lastTypingSent.current > 2200) {
      lastTypingSent.current = now;
      realtime.send("typing.start", { conversation_id: conversation.id });
    }
    if (typingTimer.current) window.clearTimeout(typingTimer.current);
    typingTimer.current = window.setTimeout(() => {
      lastTypingSent.current = 0;
      realtime.send("typing.stop", { conversation_id: conversation.id });
    }, 2600);
  }

  function updateMentions(value: string, cursor: number) {
    const match = value.slice(0, cursor).match(/(?:^|\s)@([a-z0-9_]*)$/i);
    setMentionQuery(match ? match[1] : null);
    setMentionIndex(0);
  }

  function handleChange(event: ChangeEvent<HTMLTextAreaElement>) {
    const value = event.target.value;
    setText(value);
    updateMentions(value, event.target.selectionStart ?? value.length);
    if (value.trim() && !editing) signalTyping();
    else stopTyping();
  }

  function selectMention(username: string) {
    const element = textareaRef.current;
    const cursor = element?.selectionStart ?? text.length;
    const before = text.slice(0, cursor).replace(/@([a-z0-9_]*)$/i, `@${username} `);
    const next = before + text.slice(cursor);
    setText(next);
    setMentionQuery(null);
    window.requestAnimationFrame(() => {
      element?.focus();
      element?.setSelectionRange(before.length, before.length);
    });
  }

  function insertEmoji(emoji: string) {
    const element = textareaRef.current;
    const start = element?.selectionStart ?? text.length;
    const end = element?.selectionEnd ?? text.length;
    const next = text.slice(0, start) + emoji + text.slice(end);
    setText(next);
    setEmojiOpen(false);
    window.requestAnimationFrame(() => {
      element?.focus();
      element?.setSelectionRange(start + emoji.length, start + emoji.length);
    });
  }

  async function uploadFile(file: File) {
    if (file.size > MAX_FILE_SIZE) {
      toast(t("File is too large"), {
        description: `${file.name} exceeds the 25 MB limit.`,
        tone: "danger",
      });
      return;
    }
    const key = `upload-${crypto.randomUUID()}`;
    setUploads((current) => [...current, { key, name: file.name, size: file.size, progress: 0 }]);
    try {
      const result = await api.attachments.upload(file, (progress) => {
        setUploads((current) =>
          current.map((upload) => (upload.key === key ? { ...upload, progress } : upload)),
        );
      });
      setUploads((current) =>
        current.map((upload) =>
          upload.key === key
            ? { ...upload, progress: 100, attachment: toAttachment(result) }
            : upload,
        ),
      );
    } catch (error) {
      setUploads((current) =>
        current.map((upload) => (upload.key === key ? { ...upload, error: true } : upload)),
      );
      toast(t("Upload failed"), {
        description: error instanceof Error ? error.message : file.name,
        tone: "danger",
      });
    }
  }

  async function handleFiles(files: FileList | File[]) {
    for (const file of Array.from(files)) {
      await uploadFile(file);
    }
  }

  function handleFileInput(event: ChangeEvent<HTMLInputElement>) {
    if (event.target.files?.length) {
      void handleFiles(event.target.files);
      event.target.value = "";
    }
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    if (event.dataTransfer.files?.length) void handleFiles(event.dataTransfer.files);
  }

  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const files = Array.from(event.clipboardData.files);
    if (files.length > 0) {
      event.preventDefault();
      void handleFiles(files);
    }
  }

  function extractMentions(value: string): string[] {
    const names = new Set(
      Array.from(value.matchAll(/@([a-z0-9_]{3,24})/gi)).map((match) => match[1].toLowerCase()),
    );
    if (names.size === 0) return [];
    return conversation.members
      .filter(
        (member) =>
          names.has(member.user.username.toLowerCase()) ||
          names.has(member.user.display_name.toLowerCase().replace(/\s+/g, "")),
      )
      .map((member) => member.user_id);
  }

  function inferType(): string {
    if (ready.length === 0) {
      return /https?:\/\/\S+/i.test(text.trim()) ? "link" : "text";
    }
    if (ready.every((attachment) => isImage(attachment.mime_type))) return "image";
    if (ready.some((attachment) => attachment.kind === "video")) return "video";
    if (ready.some((attachment) => attachment.kind === "audio")) return "audio";
    return "document";
  }

  async function submit() {
    if (!canSend) return;
    const trimmed = text.trim();
    setSending(true);
    try {
      await onSend({
        content: trimmed || undefined,
        message_type: inferType(),
        reply_to_message_id: replyingTo?.id ?? null,
        thread_root_id: threadRootId ?? null,
        attachment_ids: ready.map((attachment) => attachment.id),
        mentions: extractMentions(trimmed),
        client_id: crypto.randomUUID(),
      });
      setText("");
      setUploads([]);
      setMentionQuery(null);
      onCancelReply();
      onCancelEdit();
      stopTyping();
    } catch {
      // The caller surfaces the error and keeps the draft for a retry.
    } finally {
      setSending(false);
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (mentionQuery !== null && mentionCandidates.length > 0) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setMentionIndex((index) => (index + 1) % mentionCandidates.length);
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setMentionIndex((index) => (index - 1 + mentionCandidates.length) % mentionCandidates.length);
        return;
      }
      if ((event.key === "Enter" && !event.ctrlKey && !event.metaKey) || event.key === "Tab") {
        event.preventDefault();
        selectMention(mentionCandidates[mentionIndex].user.username);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setMentionQuery(null);
        return;
      }
    }

    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      const textarea = event.currentTarget;
      const start = textarea.selectionStart;
      const end = textarea.selectionEnd;
      setText(`${text.slice(0, start)}\n${text.slice(end)}`);
      requestAnimationFrame(() => {
        textarea.selectionStart = start + 1;
        textarea.selectionEnd = start + 1;
      });
      return;
    }

    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void submit();
    }
  }

  return (
    <div className={cn("px-3 pb-3 md:px-5 md:pb-4", compact && "px-3 pb-3")}>
      <div
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        className={cn(
          "relative rounded-[3px] border bg-surface transition-colors focus-within:border-brand",
          dragging ? "border-brand bg-brand-soft/30" : "border-line-strong",
        )}
      >
        {dragging ? (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-[3px] border-2 border-dashed border-brand bg-surface/95 text-[12px] font-medium text-brand">
            {t("Drop files to attach")}
          </div>
        ) : null}

        {editing ? (
          <div className="flex items-center gap-2 border-b border-line px-3 py-2">
            <Pencil className="h-3.5 w-3.5 text-brand" />
            <span className="text-[11px] font-medium text-brand">{t("Editing")}</span>
            <span className="truncate text-[11px] text-muted">{editing.content}</span>
            <button type="button" onClick={onCancelEdit} className="ml-auto rounded p-1 text-muted hover:bg-surface-2 hover:text-ink" aria-label={t("Cancel edit")}>
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : replyingTo ? (
          <div className="flex items-center gap-2 border-b border-line px-3 py-2">
            <Reply className="h-3.5 w-3.5 text-brand" />
            <span className="text-[11px] font-medium text-brand">
              {t("Reply to {name}", { name: replyingTo.sender?.display_name ?? t("message") })}
            </span>
            <span className="truncate text-[11px] text-muted">{replyingTo.content}</span>
            <button type="button" onClick={onCancelReply} className="ml-auto rounded p-1 text-muted hover:bg-surface-2 hover:text-ink" aria-label={t("Cancel reply")}>
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : threadRootId ? (
          <div className="flex items-center gap-2 border-b border-line px-3 py-2 text-[11px] font-medium text-muted">
            <Reply className="h-3.5 w-3.5 text-brand" /> {t("Replying in thread")}
          </div>
        ) : null}

        {uploads.length > 0 ? (
          <div className="flex flex-wrap gap-2 border-b border-line px-3 py-2.5">
            {uploads.map((upload) => (
              <div
                key={upload.key}
                className={cn(
                  "relative flex items-center gap-2 rounded-[2px] border px-2 py-1.5 font-mono text-[9px]",
                  upload.error ? "border-danger/40 bg-danger/5 text-danger" : "border-line-strong bg-surface-2/50",
                )}
              >
                {upload.attachment && isImage(upload.attachment.mime_type) ? (
                  <ImageIcon className="h-3.5 w-3.5 text-brand" />
                ) : (
                  <FileText className="h-3.5 w-3.5 text-brand" />
                )}
                <span className="max-w-[150px] truncate">{upload.name}</span>
                <span className="text-faint">{formatBytes(upload.size)}</span>
                {!upload.attachment && !upload.error ? (
                  <span className="w-14">
                    <span className="block h-1 overflow-hidden bg-surface-2">
                      <span className="block h-full bg-brand transition-all" style={{ width: `${upload.progress}%` }} />
                    </span>
                  </span>
                ) : null}
                {upload.error ? <span>{t("failed")}</span> : null}
                <button
                  type="button"
                  onClick={() => setUploads((current) => current.filter((item) => item.key !== upload.key))}
                  className="rounded p-0.5 text-muted hover:bg-surface-2 hover:text-ink"
                  aria-label={t("Remove {name}", { name: upload.name })}
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        ) : null}

        <div className="flex items-center gap-1.5 p-1.5">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={handleFileInput}
          />
          <Tooltip label={t("Attach files")}>
            <IconButton
              label={t("Attach files")}
              size="sm"
              className="h-9 w-9 shrink-0 px-0"
              disabled={Boolean(editing)}
              onClick={() => fileInputRef.current?.click()}
            >
              <Paperclip className="h-4 w-4" />
            </IconButton>
          </Tooltip>

          <div className="relative min-w-0 flex-1">
            <textarea
              ref={textareaRef}
              value={text}
              onChange={handleChange}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              onBlur={stopTyping}
              rows={1}
              placeholder={editing ? t("Edit your message") : t("Write a message")}
              className="block max-h-36 min-h-[40px] w-full resize-none bg-transparent py-[9px] text-[14px] leading-[22px] text-ink outline-none focus-visible:outline-none placeholder:text-faint"
              aria-label={t("Message")}
            />

            {mentionQuery !== null && (mentionCandidates.length > 0 || showEveryoneMention) ? (
              <div className="absolute bottom-full left-0 z-30 mb-1 w-64 overflow-hidden rounded-[2px] border border-line-strong bg-elevated shadow-xl">
                <p className="border-b border-line px-3 py-1.5 text-[11px] font-medium text-faint">
                  {t("Mention someone")}
                </p>
                {showEveryoneMention ? (
                  <button
                    type="button"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => selectMention("everyone")}
                    className="flex w-full items-center gap-2 px-3 py-2 text-left text-[12px] text-muted transition-colors hover:bg-surface-2"
                  >
                    <span className="font-medium text-ink">{t("Everyone")}</span>
                    <span className="text-faint">@everyone</span>
                  </button>
                ) : null}
                {mentionCandidates.map((member, index) => (
                  <button
                    key={member.user_id}
                    type="button"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => selectMention(member.user.username)}
                    className={cn(
                      "flex w-full items-center gap-2 px-3 py-2 text-left text-[12px] transition-colors",
                      index === mentionIndex ? "bg-brand-soft text-ink" : "text-muted hover:bg-surface-2",
                    )}
                  >
                    <span className="truncate font-medium text-ink">{member.user.display_name}</span>
                    <span className="truncate text-faint">@{member.user.username}</span>
                  </button>
                ))}
              </div>
            ) : null}

            {emojiOpen ? (
              <div
                ref={emojiRef}
                className="absolute bottom-full right-0 z-30 mb-2 flex max-w-[220px] flex-wrap gap-1 rounded-[2px] border border-line-strong bg-elevated p-2 shadow-xl"
              >
                {EMOJI_CHOICES.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => insertEmoji(emoji)}
                    className="flex h-8 w-8 items-center justify-center rounded-[2px] text-base transition-colors hover:bg-surface-2"
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          <Tooltip label={t("Emoji")}>
            <IconButton
              label={t("Insert emoji")}
              size="sm"
              className="h-9 w-9 shrink-0 px-0"
              onClick={() => setEmojiOpen((value) => !value)}
            >
              <Smile className="h-4 w-4" />
            </IconButton>
          </Tooltip>

          <button
            type="button"
            onClick={() => void submit()}
            disabled={!canSend || hasFailedUpload}
            aria-label={t("Send message")}
            className={cn(
              "press flex h-9 w-9 shrink-0 items-center justify-center rounded-[2px] border transition-all",
              canSend && !hasFailedUpload
                ? "border-brand bg-brand text-white hover:bg-brand-2"
                : "border-transparent bg-surface-2 text-faint",
            )}
          >
            {sending || uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          </button>
        </div>

        <div className="flex items-center justify-between px-3 pb-2 text-[10.5px] text-faint">
          <span>{t("Enter to send, Ctrl+Enter for a new line")}</span>
          {text.length > 1800 ? <span>{text.length}/2000</span> : null}
        </div>
      </div>
    </div>
  );
}
