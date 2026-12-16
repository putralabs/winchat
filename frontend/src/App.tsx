import { useEffect } from "react";
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation, useRouteError } from "react-router-dom";
import { AppShell, LogoMark } from "./components/layout";
import { Button, ToastViewport } from "./components/ui";
import { useAuthStore } from "./stores/auth";
import { useI18n } from "./lib/i18n";
import { LandingPage } from "./pages/landing";
import {
  ForgotPasswordPage,
  LoginPage,
  RegisterPage,
  ResetPasswordPage,
  VerifyEmailPage,
} from "./pages/auth";
import { HomePage } from "./pages/home";
import { ChatPage } from "./pages/chat";
import { NewConversationPage } from "./pages/new";
import { SettingsPage } from "./pages/settings";
import { ProfilePage } from "./pages/profile";
import { UserProfilePage } from "./pages/user";
import { NotificationsPage } from "./pages/notifications";
import { AdminPage } from "./pages/admin";
import { JoinGroupPage } from "./pages/join";
import { NotFoundPage } from "./pages/not-found";

function BootSplash() {
  const { t } = useI18n();
  return (
    <div className="flex min-h-dvh items-center justify-center bg-canvas">
      <div className="flex flex-col items-center gap-3">
        <LogoMark size={44} />
        <span className="h-1 w-16 overflow-hidden rounded-full bg-surface-2">
          <span className="block h-full w-1/2 animate-shimmer rounded-full bg-brand" />
        </span>
        <p className="text-[11px] text-faint">{t("Preparing your workspace")}</p>
      </div>
    </div>
  );
}

function ProtectedRoute() {
  const accessToken = useAuthStore((state) => state.accessToken);
  const hydrated = useAuthStore((state) => state.hydrated);
  const location = useLocation();
  if (!hydrated && !accessToken) return <BootSplash />;
  if (!accessToken) {
    const next = encodeURIComponent(`${location.pathname}${location.search}`);
    return <Navigate to={`/login?next=${next}`} replace />;
  }
  return <Outlet />;
}

function ScrollToTop() {
  const location = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [location.pathname]);
  return null;
}

function RouteErrorPage() {
  const { t } = useI18n();
  const error = useRouteError();
  const message = error instanceof Error ? error.message : t("An unexpected error occurred.");
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-canvas px-6 text-center">
      <LogoMark size={40} />
      <h1 className="mt-5 text-2xl font-semibold tracking-tight text-ink">{t("Something went wrong")}</h1>
      <p className="mt-2 max-w-md text-sm leading-relaxed text-muted">{message}</p>
      <Button className="mt-6" onClick={() => window.location.assign("/app")}>
        {t("Reload WinChat")}
      </Button>
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <ScrollToTop />
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/verify-email" element={<VerifyEmailPage />} />

        <Route element={<ProtectedRoute />}>
          <Route path="/app" element={<AppShell />} errorElement={<RouteErrorPage />}>
            <Route index element={<HomePage />} />
            <Route path="c/:conversationId" element={<ChatPage />} />
            <Route path="new" element={<NewConversationPage initialTab="people" />} />
            <Route path="new-group" element={<NewConversationPage initialTab="group" />} />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="profile" element={<ProfilePage />} />
            <Route path="u/:userId" element={<UserProfilePage />} />
            <Route path="notifications" element={<NotificationsPage />} />
            <Route path="admin" element={<AdminPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
          <Route path="/join/:code" element={<JoinGroupPage />} />
        </Route>

        <Route path="/settings" element={<Navigate to="/app/settings" replace />} />
        <Route path="/profile" element={<Navigate to="/app/profile" replace />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
      <ToastViewport />
    </BrowserRouter>
  );
}
