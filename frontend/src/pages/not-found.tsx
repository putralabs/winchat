import { Link } from "react-router-dom";
import { ArrowLeft, Home, MessagesSquare } from "lucide-react";
import { LogoMark } from "../components/layout";
import { useAuthStore } from "../stores/auth";
import { useI18n } from "../lib/i18n";

export function NotFoundPage() {
  const { t } = useI18n();
  const user = useAuthStore((state) => state.user);
  return (
    <div className="relative flex min-h-dvh flex-col overflow-hidden bg-canvas px-6 text-center">
      <div className="relative mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center py-16">
        <LogoMark size={34} />
        <p className="mt-10 font-display text-[112px] leading-[0.8] tracking-[-0.04em] text-ink sm:text-[152px]">
          404
        </p>
        <h1 className="mt-6 font-display text-4xl leading-none tracking-[-0.035em] text-ink">
          {t("This page slipped away.")}
        </h1>
        <p className="mx-auto mt-3 max-w-sm text-[13px] leading-relaxed text-muted">
          {t("The link may be old, or the page may have moved. Your conversations are safe.")}
        </p>
        <div className="mt-8 flex flex-col justify-center gap-2 sm:flex-row">
          <Link
            to={user ? "/app" : "/"}
            className="press inline-flex h-11 items-center justify-center gap-2 border border-brand bg-brand px-5 text-[13px] font-semibold text-white transition-colors hover:bg-brand-2"
          >
            {user ? <MessagesSquare className="h-4 w-4" /> : <Home className="h-4 w-4" />}
            {user ? t("Back to messages") : t("Back to home")}
          </Link>
          <Link
            to={user ? "/app" : "/login"}
            className="press inline-flex h-11 items-center justify-center gap-2 border border-line-strong px-5 text-[13px] font-medium text-ink transition-colors hover:border-ink hover:bg-surface"
          >
            <ArrowLeft className="h-4 w-4" /> {t("Go back")}
          </Link>
        </div>
      </div>
    </div>
  );
}
