import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { AlertCircle, MessagesSquare } from "lucide-react";
import { api } from "../lib/api";
import { useUiStore } from "../stores/ui";
import { Button, EmptyState, Spinner } from "../components/ui";
import { LogoMark } from "../components/layout";
import { useI18n } from "../lib/i18n";

export function JoinGroupPage() {
  const { t } = useI18n();
  const { code = "" } = useParams();
  const navigate = useNavigate();
  const setActiveConversationId = useUiStore((state) => state.setActiveConversationId);
  const started = useRef(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    api.conversations
      .joinInvite(code)
      .then((result) => {
        setActiveConversationId(result.conversation_id);
        navigate(`/app/c/${result.conversation_id}`, { replace: true });
      })
      .catch((reason: unknown) => {
        setError(reason instanceof Error ? reason.message : t("This invite link is not valid."));
      });
  }, [code, navigate, setActiveConversationId]);

  if (error) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-canvas px-5">
        <EmptyState
          icon={<AlertCircle className="h-6 w-6" />}
          title={t("Could not join group")}
          description={error}
          action={
            <Button variant="secondary" onClick={() => navigate("/app")}>
              {t("Back to messages")}
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-canvas">
      <LogoMark size={40} />
      <div className="flex items-center gap-2 text-sm text-muted">
        <Spinner />
        <MessagesSquare className="h-4 w-4" /> {t("Joining the group...")}
      </div>
    </div>
  );
}
