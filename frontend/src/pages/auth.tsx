import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  AtSign,
  Check,
  Eye,
  EyeOff,
  Lock,
  Mail,
  MessageSquare,
  Moon,
  Sparkles,
  Sun,
  User,
} from "lucide-react";
import { api, ApiError } from "../lib/api";
import { cn } from "../lib/utils";
import { useAuthStore } from "../stores/auth";
import { useUiStore } from "../stores/ui";
import { useI18n } from "../lib/i18n";
import { LogoMark } from "../components/layout";
import { Button, Input } from "../components/ui";

function AuthShell({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const { t } = useI18n();
  const theme = useUiStore((state) => state.theme);
  const setTheme = useUiStore((state) => state.setTheme);
  const isDark = theme !== "light";

  return (
    <div className="grid min-h-dvh bg-canvas lg:grid-cols-[1.08fr_0.92fr]">
      <aside className="relative hidden overflow-hidden bg-[#1a1713] text-[#f8f3e8] lg:flex lg:flex-col">
        <div className="relative flex flex-1 flex-col p-10 xl:p-14">
          <Link to="/" className="inline-flex items-center gap-3">
            <LogoMark size={32} />
            <span className="font-display text-2xl leading-none tracking-[-0.03em]">
              WinChat<span className="text-[#ff5a3c]">.</span>
            </span>
          </Link>

          <div className="my-auto max-w-xl">
            <h2 className="text-balance font-display text-[58px] leading-[0.92] tracking-[-0.04em] xl:text-[68px]">
              {t("A calmer place")}
              <br />
              {t("to talk.")}
            </h2>
            <p className="mt-5 max-w-md text-[14px] leading-relaxed text-white/55">
              {t("Direct messages, group chats, shared files, and search. Everything stays together, without getting in the way.")}
            </p>

            <div className="mt-10 border-t border-white/15">
              {[
                [t("Realtime messages"), t("Typing, presence, read state")],
                [t("Group chats"), t("Owners, admins, members")],
                [t("Files and search"), t("Everything easy to find again")],
                [t("Session control"), t("Review and revoke access anytime")],
              ].map(([title, detail]) => (
                <div key={title} className="flex items-baseline gap-4 border-b border-white/15 py-3">
                  <span className="text-[12.5px] font-medium text-white/85">{title}</span>
                  <span className="ml-auto hidden text-[11px] text-white/35 sm:block">{detail}</span>
                </div>
              ))}
            </div>
          </div>

          <p className="relative flex items-center gap-2 text-[11px] text-white/35">
            <span className="h-1.5 w-1.5 bg-[#ff5a3c]" />
            {t("Private by default. Built for real conversation.")}
          </p>
        </div>
      </aside>

      <main className="relative flex min-h-dvh flex-col bg-canvas">
        <div className="flex h-[68px] items-center justify-between border-b border-line px-5 md:px-8">
          <Link to="/" className="flex items-center gap-2.5 lg:hidden">
            <LogoMark size={28} />
            <span className="font-display text-xl leading-none tracking-[-0.03em]">
              WinChat<span className="text-brand">.</span>
            </span>
          </Link>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setTheme(isDark ? "light" : "dark")}
              aria-label={t("Toggle theme")}
              className="press flex h-9 w-9 items-center justify-center border border-line text-muted transition-colors hover:border-ink hover:text-ink"
            >
              {isDark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>

        <div className="flex flex-1 items-center justify-center px-5 py-12 md:px-8">
          <div className="w-full max-w-[430px] animate-fade-up">
            <h1 className="font-display text-[42px] leading-[0.95] tracking-[-0.04em] text-ink">
              {title}
            </h1>
            <p className="mt-3 text-[13.5px] leading-relaxed text-muted">{subtitle}</p>
            <div className="mt-8 border-t border-line pt-6">{children}</div>
            {footer ? (
              <div className="mt-6 border-t border-line pt-4 text-center text-[12px] text-muted">
                {footer}
              </div>
            ) : null}
          </div>
        </div>
      </main>
    </div>
  );
}

function ErrorBanner({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div className="mb-4 flex items-start gap-2 border border-danger/30 border-l-2 border-l-danger bg-danger/8 px-3 py-2.5 text-xs text-danger">
      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span className="leading-relaxed">{message}</span>
    </div>
  );
}

function PasswordInput({
  value,
  onChange,
  placeholder,
  autoComplete,
  id,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  autoComplete?: string;
  id?: string;
}) {
  const { t } = useI18n();
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-faint" />
      <Input
        id={id}
        type={visible ? "text" : "password"}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder ?? t("Your password")}
        autoComplete={autoComplete}
        className="pl-10 pr-10"
      />
      <button
        type="button"
        onClick={() => setVisible((current) => !current)}
        aria-label={visible ? t("Hide password") : t("Show password")}
        className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-[2px] p-1 text-faint transition-colors hover:bg-surface-2 hover:text-ink"
      >
        {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </button>
    </div>
  );
}

function IconInput({
  icon,
  value,
  onChange,
  placeholder,
  type = "text",
  autoComplete,
  id,
}: {
  icon: ReactNode;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  type?: string;
  autoComplete?: string;
  id?: string;
}) {
  return (
    <div className="relative">
      <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-faint">{icon}</span>
      <Input
        id={id}
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        autoComplete={autoComplete}
        className="pl-10"
      />
    </div>
  );
}

function useRedirectIfAuthed(skip = false, destination = "/app") {
  const user = useAuthStore((state) => state.user);
  const navigate = useNavigate();
  useEffect(() => {
    if (user && !skip) navigate(destination, { replace: true });
  }, [destination, navigate, skip, user]);
}

export function LoginPage() {
  const { t } = useI18n();
  const [params] = useSearchParams();
  const next = params.get("next");
  const destination = next && next.startsWith("/") ? next : "/app";
  useRedirectIfAuthed(false, destination);
  const navigate = useNavigate();
  const setSession = useAuthStore((state) => state.setSession);
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (!identifier.trim() || !password) {
      setError(t("Enter your email or username and password."));
      return;
    }
    setLoading(true);
    try {
      const response = await api.auth.login({
        identifier: identifier.trim(),
        password,
        device_name: navigator.platform || "Web browser",
      });
      setSession(response);
      navigate(destination, { replace: true });
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : t("Could not sign in. Try again."));
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthShell
      title={t("Welcome back")}
      subtitle={t("Sign in to pick up your conversations where you left off.")}
      footer={
        <>
          {t("New to WinChat?")}{" "}
          <Link to="/register" className="font-medium text-brand hover:underline">
            {t("Create an account")}
          </Link>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-3.5">
        <ErrorBanner message={error} />
        <div>
          <label htmlFor="identifier" className="mb-2 block text-[12px] font-medium text-ink">
            {t("Email or username")}
          </label>
          <IconInput
            id="identifier"
            icon={<AtSign className="h-4 w-4" />}
            value={identifier}
            onChange={setIdentifier}
            placeholder="you@example.com"
            autoComplete="username"
          />
        </div>
        <div>
          <label htmlFor="password" className="mb-2 block text-[12px] font-medium text-ink">
            {t("Password")}
          </label>
          <PasswordInput id="password" value={password} onChange={setPassword} autoComplete="current-password" />
          <div className="mt-2 flex justify-end">
            <Link to="/forgot-password" className="text-[11.5px] text-brand hover:underline">
              {t("Forgot password?")}
            </Link>
          </div>
        </div>
        <Button type="submit" size="lg" loading={loading} className="w-full">
          {t("Sign in")}
        </Button>
        <Link
          to="/"
          className="flex items-center justify-center gap-1.5 pt-1 text-[11.5px] text-muted transition-colors hover:text-ink"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> {t("Back to home")}
        </Link>
      </form>
    </AuthShell>
  );
}

export function RegisterPage() {
  const { t } = useI18n();
  const [justRegistered, setJustRegistered] = useState(false);
  useRedirectIfAuthed(justRegistered);
  const navigate = useNavigate();
  const setSession = useAuthStore((state) => state.setSession);
  const [displayName, setDisplayName] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (!email.trim() || !username.trim() || !password) {
      setError(t("Fill in your email, username, and password."));
      return;
    }
    if (!/^[a-zA-Z0-9_]{3,24}$/.test(username)) {
      setError(t("Usernames are 3 to 24 letters, numbers, or underscores."));
      return;
    }
    if (password.length < 8) {
      setError(t("Use at least 8 characters for your password."));
      return;
    }
    if (password !== confirm) {
      setError(t("The passwords do not match."));
      return;
    }
    setLoading(true);
    try {
      const response = await api.auth.register({
        email: email.trim(),
        username: username.trim().toLowerCase(),
        password,
        display_name: displayName.trim() || undefined,
      });
      setJustRegistered(true);
      setSession(response);
      if (response.dev_verification_token) {
        navigate(`/verify-email?token=${encodeURIComponent(response.dev_verification_token)}&next=/app`, {
          replace: true,
        });
      } else {
        navigate("/app", { replace: true });
      }
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : t("Could not create your account."));
    } finally {
      setLoading(false);
    }
  }

  const strength = password.length >= 12 ? 3 : password.length >= 8 ? 2 : password.length > 0 ? 1 : 0;

  return (
    <AuthShell
      title={t("Create your account")}
      subtitle={t("A minute of setup, then straight into the conversation.")}
      footer={
        <>
          {t("Already have an account?")}{" "}
          <Link to="/login" className="font-medium text-brand hover:underline">
            {t("Sign in")}
          </Link>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-3">
        <ErrorBanner message={error} />
        <div>
          <label htmlFor="display" className="mb-2 block text-[12px] font-medium text-ink">
            {t("Display name")} <span className="font-normal text-faint">{t("optional")}</span>
          </label>
          <IconInput
            id="display"
            icon={<User className="h-4 w-4" />}
            value={displayName}
            onChange={setDisplayName}
            placeholder="Maya Chen"
            autoComplete="name"
          />
        </div>
        <div>
          <label htmlFor="username" className="mb-2 block text-[12px] font-medium text-ink">
            {t("Username")}
          </label>
          <IconInput
            id="username"
            icon={<AtSign className="h-4 w-4" />}
            value={username}
            onChange={(value) => setUsername(value.replace(/[^a-zA-Z0-9_]/g, "").toLowerCase())}
            placeholder="maya"
            autoComplete="username"
          />
        </div>
        <div>
          <label htmlFor="email" className="mb-2 block text-[12px] font-medium text-ink">
            {t("Email")}
          </label>
          <IconInput
            id="email"
            icon={<Mail className="h-4 w-4" />}
            value={email}
            onChange={setEmail}
            placeholder="you@example.com"
            type="email"
            autoComplete="email"
          />
        </div>
        <div>
          <label htmlFor="new-password" className="mb-2 block text-[12px] font-medium text-ink">
            {t("Password")}
          </label>
          <PasswordInput id="new-password" value={password} onChange={setPassword} autoComplete="new-password" />
          {password ? (
            <div className="mt-1.5 flex items-center gap-1.5">
              {[1, 2, 3].map((level) => (
                <span
                  key={level}
                  className={cn(
                    "h-1 flex-1 transition-colors",
                    strength >= level
                      ? strength === 1
                        ? "bg-danger"
                        : strength === 2
                          ? "bg-warning"
                          : "bg-success"
                      : "bg-surface-2",
                  )}
                />
              ))}
              <span className="w-12 text-right text-[10px] text-muted">
                {strength === 3 ? t("Strong") : strength === 2 ? t("Good") : t("Weak")}
              </span>
            </div>
          ) : null}
        </div>
        <div>
          <label htmlFor="confirm" className="mb-2 block text-[12px] font-medium text-ink">
            {t("Confirm password")}
          </label>
          <PasswordInput id="confirm" value={confirm} onChange={setConfirm} autoComplete="new-password" />
        </div>
        <Button type="submit" size="lg" loading={loading} className="w-full">
          {t("Create account")}
        </Button>
        <p className="text-center text-[10.5px] leading-relaxed text-faint">
          {t("By creating an account you agree to keep conversations respectful and to follow your workspace rules.")}
        </p>
      </form>
    </AuthShell>
  );
}

export function ForgotPasswordPage() {
  const { t } = useI18n();
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [devToken, setDevToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (!email.trim()) {
      setError(t("Enter the email on your account."));
      return;
    }
    setLoading(true);
    try {
      const response = await api.auth.forgotPassword(email.trim());
      setSent(true);
      setDevToken(response.dev_token ?? null);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : t("Could not send the reset link."));
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthShell
      title={t("Reset your password")}
      subtitle={t("We will send a secure link to the email on your account.")}
      footer={
        <>
          {t("Remembered it?")}{" "}
          <Link to="/login" className="font-medium text-brand hover:underline">
            {t("Back to sign in")}
          </Link>
        </>
      }
    >
      {sent ? (
        <div className="space-y-4">
          <div className="border border-success/30 border-l-2 border-l-success bg-success/5 p-4">
            <p className="flex items-center gap-2 text-sm font-medium text-ink">
              <Check className="h-4 w-4 text-success" /> {t("Check your email")}
            </p>
            <p className="mt-1 text-xs leading-relaxed text-muted">
              {t("If an account exists for {email}, a reset link is on its way. The link expires in 30 minutes.", { email })}
            </p>
          </div>
          {devToken ? (
            <div className="border border-warning/30 border-l-2 border-l-warning bg-warning/5 p-3 text-xs text-muted">
              {t("Development mode:")}{" "}
              <Link
                to={`/reset-password?token=${encodeURIComponent(devToken)}`}
                className="font-medium text-brand underline"
              >
                {t("open the reset link")}
              </Link>
            </div>
          ) : null}
          <Button variant="secondary" className="w-full" onClick={() => setSent(false)}>
            {t("Use a different email")}
          </Button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-3.5">
          <ErrorBanner message={error} />
          <div>
            <label htmlFor="forgot-email" className="mb-2 block text-[12px] font-medium text-ink">
              {t("Email")}
            </label>
            <IconInput
              id="forgot-email"
              icon={<Mail className="h-4 w-4" />}
              value={email}
              onChange={setEmail}
              placeholder="you@example.com"
              type="email"
              autoComplete="email"
            />
          </div>
          <Button type="submit" size="lg" loading={loading} className="w-full">
            {t("Send reset link")}
          </Button>
        </form>
      )}
    </AuthShell>
  );
}

export function ResetPasswordPage() {
  const { t } = useI18n();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [token, setToken] = useState(params.get("token") ?? "");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (!token.trim()) {
      setError(t("Paste the reset token from your email."));
      return;
    }
    if (password.length < 8) {
      setError(t("Use at least 8 characters for your new password."));
      return;
    }
    if (password !== confirm) {
      setError(t("The passwords do not match."));
      return;
    }
    setLoading(true);
    try {
      await api.auth.resetPassword(token.trim(), password);
      setDone(true);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : t("Could not reset your password."));
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthShell
      title={t("Choose a new password")}
      subtitle={t("For your security, every active session will be signed out.")}
      footer={
        <Link to="/login" className="font-medium text-brand hover:underline">
          {t("Back to sign in")}
        </Link>
      }
    >
      {done ? (
        <div className="space-y-4">
          <div className="border border-success/30 border-l-2 border-l-success bg-success/5 p-4">
            <p className="flex items-center gap-2 text-sm font-medium text-ink">
              <Check className="h-4 w-4 text-success" /> {t("Password updated")}
            </p>
            <p className="mt-1 text-xs leading-relaxed text-muted">
              {t("Sign in with your new password to get back to your conversations.")}
            </p>
          </div>
          <Button className="w-full" onClick={() => navigate("/login")}>
            {t("Continue to sign in")}
          </Button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-3.5">
          <ErrorBanner message={error} />
          <div>
            <label htmlFor="reset-token" className="mb-2 block text-[12px] font-medium text-ink">
              {t("Reset token")}
            </label>
            <Input
              id="reset-token"
              value={token}
              onChange={(event) => setToken(event.target.value)}
              placeholder={t("Paste the token from your email")}
            />
          </div>
          <div>
            <label htmlFor="reset-password" className="mb-2 block text-[12px] font-medium text-ink">
              {t("New password")}
            </label>
            <PasswordInput id="reset-password" value={password} onChange={setPassword} autoComplete="new-password" />
          </div>
          <div>
            <label htmlFor="reset-confirm" className="mb-2 block text-[12px] font-medium text-ink">
              {t("Confirm new password")}
            </label>
            <PasswordInput id="reset-confirm" value={confirm} onChange={setConfirm} autoComplete="new-password" />
          </div>
          <Button type="submit" size="lg" loading={loading} className="w-full">
            {t("Update password")}
          </Button>
        </form>
      )}
    </AuthShell>
  );
}

export function VerifyEmailPage() {
  const { t } = useI18n();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const token = params.get("token") ?? "";
  const next = params.get("next") ?? "/app";
  const [status, setStatus] = useState<"loading" | "success" | "error">("loading");
  const [message, setMessage] = useState(t("Verifying your email..."));
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (!token) {
      setStatus("error");
      setMessage(t("This verification link is missing its token."));
      return;
    }
    api.auth
      .verifyEmail(token)
      .then((response) => {
        setStatus("success");
        setMessage(response.message);
        const timer = window.setTimeout(() => navigate(next, { replace: true }), 1800);
        return () => window.clearTimeout(timer);
      })
      .catch((caught) => {
        setStatus("error");
        setMessage(
          caught instanceof ApiError
            ? caught.message
            : t("This link may have expired. Request a new one from your account."),
        );
      });
  }, [navigate, next, token]);

  return (
    <AuthShell
      title={status === "success" ? t("Email verified") : status === "error" ? t("Verification failed") : t("Verifying your email")}
      subtitle={t("A quick check to keep your account secure.")}
    >
      <div className="flex flex-col items-center gap-4 border border-line bg-surface p-8 text-center">
        {status === "loading" ? (
          <>
            <span className="flex h-12 w-12 items-center justify-center border border-brand/30 bg-brand-soft">
              <span className="h-5 w-5 animate-spin rounded-full border-2 border-brand border-t-transparent" />
            </span>
            <p className="text-sm text-muted">{message}</p>
          </>
        ) : status === "success" ? (
          <>
            <span className="flex h-12 w-12 items-center justify-center border border-success/30 bg-success/10 text-success">
              <Check className="h-6 w-6" />
            </span>
            <p className="text-sm text-muted">{message}</p>
            <p className="text-xs text-faint">{t("Taking you to WinChat...")}</p>
            <Button size="sm" onClick={() => navigate(next, { replace: true })}>
              {t("Continue now")}
            </Button>
          </>
        ) : (
          <>
            <span className="flex h-12 w-12 items-center justify-center border border-danger/30 bg-danger/10 text-danger">
              <AlertCircle className="h-6 w-6" />
            </span>
            <p className="text-sm text-muted">{message}</p>
            <div className="flex gap-2">
              <Button variant="secondary" size="sm" onClick={() => navigate("/login")}>
                {t("Sign in")}
              </Button>
              <Button size="sm" onClick={() => navigate("/app")}>
                {t("Open WinChat")} <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </>
        )}
      </div>
    </AuthShell>
  );
}
