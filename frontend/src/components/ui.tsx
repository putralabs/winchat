import {
  createContext,
  forwardRef,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type TextareaHTMLAttributes,
} from "react";
import { createPortal } from "react-dom";
import { Check, Info, Loader2, TriangleAlert, X } from "lucide-react";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { avatarGradient, cn, initials } from "../lib/utils";
import { useToastStore, type ToastTone } from "../stores/toast";
import type { PublicUser } from "../types";

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "subtle";
type ButtonSize = "sm" | "md" | "lg" | "icon";

const buttonVariants: Record<ButtonVariant, string> = {
  primary:
    "border border-brand bg-brand text-white shadow-[3px_3px_0_color-mix(in_srgb,var(--ink)_18%,transparent)] hover:-translate-x-px hover:-translate-y-px hover:bg-brand-2 hover:shadow-[4px_4px_0_color-mix(in_srgb,var(--ink)_22%,transparent)] active:translate-x-0 active:translate-y-0 active:shadow-none",
  secondary:
    "border border-line-strong bg-transparent text-ink hover:border-ink hover:bg-surface active:translate-y-px",
  ghost: "text-muted hover:bg-surface-2 hover:text-ink",
  danger: "border border-danger bg-danger text-white hover:bg-danger/90 active:translate-y-px",
  subtle: "border border-brand/20 bg-brand-soft text-brand hover:border-brand/40 hover:bg-brand/15",
};

const buttonSizes: Record<ButtonSize, string> = {
  sm: "h-8 gap-1.5 rounded-[3px] px-3 text-[12px]",
  md: "h-10 gap-2 rounded-[3px] px-4 text-[13px] font-semibold",
  lg: "h-12 gap-2.5 rounded-[3px] px-6 text-[14px] font-semibold",
  icon: "h-10 w-10 rounded-[3px]",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: ReactNode;
}

export function Button({
  className,
  variant = "primary",
  size = "md",
  loading,
  disabled,
  icon,
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      className={cn(
        "press inline-flex select-none items-center justify-center font-medium transition-all duration-150 disabled:pointer-events-none disabled:opacity-50",
        buttonVariants[variant],
        buttonSizes[size],
        className,
      )}
      disabled={disabled || loading}
      {...props}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : icon}
      {children}
    </button>
  );
}

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  active?: boolean;
}

export function IconButton({
  className,
  label,
  variant = "ghost",
  size = "icon",
  active,
  children,
  ...props
}: IconButtonProps) {
  return (
    <button
      aria-label={label}
      title={label}
      className={cn(
        "press inline-flex select-none items-center justify-center transition-all duration-150 disabled:pointer-events-none disabled:opacity-45",
        buttonVariants[variant],
        buttonSizes[size],
        active && "border border-brand/30 bg-brand-soft text-brand",
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  function Input({ className, ...props }, ref) {
    return (
      <input
        ref={ref}
        className={cn(
          "h-11 w-full rounded-[3px] border border-line-strong bg-surface/70 px-3.5 text-sm text-ink outline-none transition-colors placeholder:text-faint hover:border-muted/60 focus:border-brand focus:bg-surface focus:ring-0 disabled:opacity-60",
          className,
        )}
        {...props}
      />
    );
  },
);

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(
  function Textarea({ className, ...props }, ref) {
    return (
      <textarea
        ref={ref}
        className={cn(
          "w-full resize-none rounded-[3px] border border-line-strong bg-surface/70 px-3.5 py-3 text-sm text-ink outline-none transition-colors placeholder:text-faint hover:border-muted/60 focus:border-brand focus:bg-surface focus:ring-0",
          className,
        )}
        {...props}
      />
    );
  },
);

export function Field({
  label,
  hint,
  error,
  children,
  htmlFor,
}: {
  label: string;
  hint?: string;
  error?: string;
  children: ReactNode;
  htmlFor?: string;
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={htmlFor} className="block text-[12px] font-medium text-ink">
        {label}
      </label>
      {children}
      {error ? (
        <p className="text-xs text-danger">{error}</p>
      ) : hint ? (
        <p className="text-xs text-muted">{hint}</p>
      ) : null}
    </div>
  );
}

export function useProtectedBlob(url: string | null | undefined) {
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    if (!url) {
      setSrc(null);
      return;
    }
    if (!url.includes("/api/v1/attachments")) {
      setSrc(url);
      return;
    }

    let active = true;
    let objectUrl: string | null = null;
    api.attachments
      .fetchBlob(url)
      .then((blob) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      })
      .catch(() => {
        if (active) setSrc(null);
      });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url]);

  return src;
}

export function Avatar({
  user,
  name,
  src,
  size = 40,
  online,
  className,
  ring,
}: {
  user?: PublicUser | null;
  name?: string;
  src?: string | null;
  size?: number;
  online?: boolean;
  className?: string;
  ring?: boolean;
}) {
  const label = name ?? user?.display_name ?? user?.username ?? "?";
  const rawUrl = src ?? user?.avatar_url ?? null;
  const resolved = useProtectedBlob(rawUrl);
  const gradient = avatarGradient(user?.id ?? label);

  return (
    <span
      className={cn("relative inline-flex shrink-0", className)}
      style={{ width: size, height: size }}
    >
      <span
        className={cn(
          "flex h-full w-full items-center justify-center overflow-hidden rounded-[4px] border border-black/10 text-white",
          gradient,
          ring && "ring-2 ring-canvas",
        )}
        style={{ fontSize: Math.max(11, size * 0.34) }}
      >
        {resolved ? (
          <img src={resolved} alt={label} className="h-full w-full object-cover" />
        ) : (
          <span className="font-mono text-[0.9em] font-semibold tracking-widest">{initials(label)}</span>
        )}
      </span>
      {online ? (
        <span className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-[1px] border-2 border-canvas bg-success" />
      ) : null}
    </span>
  );
}

export function AvatarStack({
  users,
  max = 3,
  size = 24,
}: {
  users: PublicUser[];
  max?: number;
  size?: number;
}) {
  const visible = users.slice(0, max);
  const extra = users.length - visible.length;
  return (
    <span className="flex items-center">
      {visible.map((user, index) => (
        <span key={user.id} style={{ marginLeft: index === 0 ? 0 : -8 }}>
          <Avatar user={user} size={size} ring />
        </span>
      ))}
      {extra > 0 ? (
        <span
          className="flex items-center justify-center rounded-[2px] bg-surface-2 font-mono text-[9px] font-semibold text-muted ring-2 ring-canvas"
          style={{ width: size, height: size, marginLeft: -8 }}
        >
          +{extra}
        </span>
      ) : null}
    </span>
  );
}

export function Badge({
  children,
  tone = "neutral",
  className,
}: {
  children: ReactNode;
  tone?: "neutral" | "brand" | "success" | "danger" | "warning";
  className?: string;
}) {
  const tones = {
    neutral: "border border-line bg-transparent text-muted",
    brand: "border border-brand/30 bg-brand-soft text-brand",
    success: "border border-success/30 bg-success/10 text-success",
    danger: "border border-danger/30 bg-danger/10 text-danger",
    warning: "border border-warning/30 bg-warning/10 text-warning",
  };
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-[3px] px-1.5 py-0.5 text-[10.5px] font-medium",
        tones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn("h-5 w-5 animate-spin text-brand", className)} />;
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("animate-shimmer rounded-lg bg-surface-2", className)} />;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center justify-center px-6 py-14 text-center", className)}>
      {icon ? (
        <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-[3px] border border-line-strong bg-surface text-brand">
          {icon}
        </div>
      ) : null}
      <h3 className="font-display text-2xl tracking-tight text-ink">{title}</h3>
      {description ? (
        <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-muted">{description}</p>
      ) : null}
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}

export function Switch({
  checked,
  onChange,
  label,
  description,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  description?: string;
}) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-6 py-3">
      <div className="min-w-0">
        <label htmlFor={id} className="text-sm font-medium text-ink">
          {label}
        </label>
        {description ? <p className="mt-0.5 text-xs leading-relaxed text-muted">{description}</p> : null}
      </div>
      <button
        id={id}
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        className={cn(
          "relative h-6 w-11 shrink-0 rounded-[3px] border transition-colors",
          checked ? "border-brand bg-brand" : "border-line-strong bg-surface-2",
        )}
      >
        <span
          className={cn(
            "absolute left-0 top-0.5 h-5 w-5 rounded-[1px] bg-white shadow-sm transition-transform",
            checked ? "translate-x-[20px]" : "translate-x-0.5",
          )}
        />
      </button>
    </div>
  );
}

const ModalContext = createContext<{ close: () => void }>({ close: () => undefined });

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = "md",
}: {
  open: boolean;
  onClose: () => void;
  title?: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  size?: "sm" | "md" | "lg";
}) {
  const { t } = useI18n();
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [open, onClose]);

  if (!open) return null;

  const widths = { sm: "max-w-sm", md: "max-w-lg", lg: "max-w-2xl" };

  return createPortal(
    <ModalContext.Provider value={{ close: onClose }}>
      <div className="fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-6">
        <div
          className="absolute inset-0 bg-black/55 animate-fade-in"
          onClick={onClose}
        />
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={title ? titleId : undefined}
          className={cn(
            "relative z-10 w-full animate-scale-in overflow-hidden rounded-t-[3px] border border-line-strong bg-surface shadow-[0_40px_120px_-40px_rgba(0,0,0,0.8)] sm:rounded-[3px]",
            widths[size],
          )}
        >
          {title ? (
            <div className="flex items-start justify-between gap-4 border-b border-line px-6 py-5">
              <div>
                <h2 id={titleId} className="font-display text-2xl tracking-tight text-ink">
                  {title}
                </h2>
                {description ? <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">{description}</p> : null}
              </div>
              <IconButton label={t("Close dialog")} onClick={onClose}>
                <X className="h-4 w-4" />
              </IconButton>
            </div>
          ) : null}
          <div className="max-h-[70vh] overflow-y-auto px-6 py-5">{children}</div>
          {footer ? (
            <div className="flex items-center justify-end gap-2 border-t border-line bg-surface-2/50 px-6 py-4">
              {footer}
            </div>
          ) : null}
        </div>
      </div>
    </ModalContext.Provider>,
    document.body,
  );
}

export function useModal() {
  return useContext(ModalContext);
}

export function Tooltip({
  label,
  children,
  side = "top",
}: {
  label: string;
  children: ReactNode;
  side?: "top" | "bottom";
}) {
  return (
    <span className="group/tooltip relative inline-flex">
      {children}
      <span
        role="tooltip"
        className={cn(
          "pointer-events-none absolute left-1/2 z-40 -translate-x-1/2 whitespace-nowrap rounded-[2px] border border-line-strong bg-ink px-2 py-1 text-[11px] font-medium text-canvas opacity-0 shadow-lg transition-opacity group-hover/tooltip:opacity-100",
          side === "top" ? "bottom-[calc(100%+6px)]" : "top-[calc(100%+6px)]",
        )}
      >
        {label}
      </span>
    </span>
  );
}

const toastIcons: Record<ToastTone, ReactNode> = {
  default: <Info className="h-4 w-4 text-brand" />,
  success: <Check className="h-4 w-4 text-success" />,
  danger: <TriangleAlert className="h-4 w-4 text-danger" />,
};

export function ToastViewport() {
  const { t } = useI18n();
  const items = useToastStore((state) => state.items);
  const dismiss = useToastStore((state) => state.dismiss);

  return createPortal(
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-[70] flex flex-col items-center gap-2 p-4 sm:items-end">
      {items.map((item) => (
        <div
          key={item.id}
          className="pointer-events-auto flex w-full max-w-sm animate-fade-up items-start gap-3 rounded-[3px] border border-line-strong bg-surface p-3.5 shadow-[0_24px_60px_-24px_rgba(0,0,0,0.45)]"
        >
          <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-surface-2">
            {toastIcons[item.tone]}
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-ink">{item.title}</p>
            {item.description ? (
              <p className="mt-0.5 break-words text-xs leading-relaxed text-muted">{item.description}</p>
            ) : null}
          </div>
          <IconButton label={t("Dismiss notification")} size="sm" onClick={() => dismiss(item.id)}>
            <X className="h-3.5 w-3.5" />
          </IconButton>
        </div>
      ))}
    </div>,
    document.body,
  );
}

export function SectionHeading({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 className="font-display text-3xl tracking-tight text-ink">{title}</h2>
        {description ? <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">{description}</p> : null}
      </div>
      {action}
    </div>
  );
}
