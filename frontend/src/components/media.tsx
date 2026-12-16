import { useEffect, useState } from "react";
import {
  Download,
  FileArchive,
  FileAudio,
  FileSpreadsheet,
  FileText,
  FileVideo,
  Image as ImageIcon,
  X,
} from "lucide-react";
import { api } from "../lib/api";
import { formatBytes } from "../lib/format";
import { useI18n } from "../lib/i18n";
import { cn, fileExtension, isAudio, isImage, isVideo } from "../lib/utils";
import { useProtectedBlob } from "./ui";
import { toast } from "../stores/toast";
import type { Attachment } from "../types";

export function ProtectedImage({
  url,
  alt,
  className,
  onClick,
}: {
  url: string;
  alt: string;
  className?: string;
  onClick?: () => void;
}) {
  const src = useProtectedBlob(url);
  const [failed, setFailed] = useState(false);

  useEffect(() => setFailed(false), [url]);

  if (failed || !src) {
    return (
      <div
        className={cn(
          "flex items-center justify-center bg-surface-2 text-muted",
          className,
        )}
      >
        <ImageIcon className="h-5 w-5" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      onClick={onClick}
      onError={() => setFailed(true)}
      className={cn("cursor-zoom-in object-cover", className)}
    />
  );
}

function iconForAttachment(attachment: Attachment) {
  const extension = fileExtension(attachment.file_name);
  if (isAudio(attachment.mime_type)) return <FileAudio className="h-5 w-5" />;
  if (isVideo(attachment.mime_type)) return <FileVideo className="h-5 w-5" />;
  if (extension === "XLSX" || extension === "CSV")
    return <FileSpreadsheet className="h-5 w-5" />;
  if (extension === "ZIP") return <FileArchive className="h-5 w-5" />;
  return <FileText className="h-5 w-5" />;
}

export async function downloadAttachment(attachment: Attachment, t: (text: string) => string = (text) => text) {
  try {
    const blob = await api.attachments.fetchBlob(attachment.url);
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = attachment.file_name;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(objectUrl);
  } catch (error) {
    toast(t("Download failed"), {
      description: error instanceof Error ? error.message : undefined,
      tone: "danger",
    });
  }
}

export function AttachmentCard({ attachment }: { attachment: Attachment }) {
  const { t } = useI18n();
  return (
    <div className="flex items-center gap-3 rounded-xl border border-line bg-surface/70 p-3">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand">
        {iconForAttachment(attachment)}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-ink">{attachment.file_name}</p>
        <p className="text-[11px] text-muted">
          {fileExtension(attachment.file_name)} · {formatBytes(attachment.file_size)}
        </p>
      </div>
      <button
        type="button"
        onClick={() => downloadAttachment(attachment, t)}
        aria-label={t("Download {name}", { name: attachment.file_name })}
        title={t("Download")}
        className="flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-2 hover:text-ink"
      >
        <Download className="h-4 w-4" />
      </button>
    </div>
  );
}

export function AudioAttachment({ attachment }: { attachment: Attachment }) {
  const src = useProtectedBlob(attachment.url);
  return (
    <div className="space-y-2 rounded-xl border border-line bg-surface/70 p-3">
      <div className="flex items-center gap-2 text-xs text-muted">
        <FileAudio className="h-4 w-4 text-brand" />
        <span className="truncate">{attachment.file_name}</span>
        <span className="ml-auto">{formatBytes(attachment.file_size)}</span>
      </div>
      <audio controls src={src ?? undefined} className="h-9 w-full" />
    </div>
  );
}

export function VideoAttachment({ attachment }: { attachment: Attachment }) {
  const src = useProtectedBlob(attachment.url);
  return (
    <div className="overflow-hidden rounded-xl border border-line bg-black/40">
      <video controls src={src ?? undefined} className="max-h-80 w-full" />
      <div className="flex items-center gap-2 px-3 py-2 text-[11px] text-muted">
        <FileVideo className="h-3.5 w-3.5" />
        <span className="truncate">{attachment.file_name}</span>
        <span className="ml-auto">{formatBytes(attachment.file_size)}</span>
      </div>
    </div>
  );
}

export function ImageAttachment({
  attachment,
  onOpen,
}: {
  attachment: Attachment;
  onOpen: (attachment: Attachment) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onOpen(attachment)}
      className="group relative block overflow-hidden rounded-xl border border-line bg-surface-2"
    >
      <ProtectedImage
        url={attachment.url}
        alt={attachment.file_name}
        className="max-h-72 min-h-32 w-full transition-transform duration-300 group-hover:scale-[1.02]"
      />
      <span className="absolute inset-x-0 bottom-0 flex items-center gap-1.5 bg-gradient-to-t from-black/60 to-transparent px-3 pb-2 pt-6 text-[11px] text-white/90 opacity-0 transition-opacity group-hover:opacity-100">
        <ImageIcon className="h-3.5 w-3.5" />
        {attachment.file_name}
      </span>
    </button>
  );
}

export function ImageLightbox({
  attachment,
  onClose,
}: {
  attachment: Attachment | null;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const src = useProtectedBlob(attachment?.url);
  useEffect(() => {
    if (!attachment) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [attachment, onClose]);

  if (!attachment) return null;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm animate-fade-in">
      <button
        type="button"
        aria-label={t("Close image")}
        onClick={onClose}
        className="absolute inset-0 cursor-zoom-out"
      />
      <div className="relative z-10 max-h-full max-w-5xl">
        <img
          src={src ?? undefined}
          alt={attachment.file_name}
          className="max-h-[85vh] max-w-full rounded-2xl object-contain shadow-2xl"
        />
        <div className="mt-3 flex items-center justify-center gap-3 text-xs text-white/70">
          <span className="truncate">{attachment.file_name}</span>
          <button
            type="button"
            onClick={() => downloadAttachment(attachment, t)}
            className="inline-flex items-center gap-1 rounded-full bg-white/10 px-3 py-1 text-white transition-colors hover:bg-white/20"
          >
            <Download className="h-3.5 w-3.5" /> {t("Download")}
          </button>
        </div>
      </div>
      <button
        type="button"
        onClick={onClose}
        aria-label={t("Close")}
        className="absolute right-4 top-4 z-20 flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20"
      >
        <X className="h-5 w-5" />
      </button>
    </div>
  );
}
