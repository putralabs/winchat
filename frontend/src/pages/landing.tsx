import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  CheckCheck,
  FileUp,
  Inbox,
  Lock,
  MessageSquare,
  Moon,
  Paperclip,
  Search,
  Send,
  ShieldCheck,
  Sun,
  Users,
} from "lucide-react";
import { Wordmark } from "../components/layout";
import { Avatar } from "../components/ui";
import { useI18n } from "../lib/i18n";
import { useAuthStore } from "../stores/auth";
import { useUiStore } from "../stores/ui";

function useReveal() {
  useEffect(() => {
    const elements = Array.from(document.querySelectorAll<HTMLElement>("[data-reveal]"));
    if (!("IntersectionObserver" in window)) {
      elements.forEach((element) => element.classList.add("is-visible"));
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add("is-visible");
          observer.unobserve(entry.target);
        });
      },
      { threshold: 0.12, rootMargin: "0px 0px -8% 0px" },
    );
    elements.forEach((element) => observer.observe(element));
    return () => observer.disconnect();
  }, []);
}

function TopNav() {
  const { t } = useI18n();
  const user = useAuthStore((state) => state.user);
  const theme = useUiStore((state) => state.theme);
  const setTheme = useUiStore((state) => state.setTheme);
  const isDark = theme !== "light";

  return (
    <header className="sticky top-0 z-40 border-b border-line bg-canvas/95">
      <div className="mx-auto flex h-[68px] w-full max-w-[1240px] items-center justify-between gap-4 px-5 md:px-8">
        <Link to="/" aria-label="WinChat home">
          <Wordmark />
        </Link>

        <nav className="hidden items-center gap-7 lg:flex" aria-label={t("Primary")}>
          {[
            [t("Features"), "#features"],
            [t("How it works"), "#how-it-works"],
            [t("Security"), "#security"],
          ].map(([label, href]) => (
            <a
              key={href}
              href={href}
              className="text-[12px] font-medium text-muted transition-colors hover:text-ink"
            >
              {label}
            </a>
          ))}
        </nav>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setTheme(isDark ? "light" : "dark")}
            aria-label={t("Toggle color theme")}
            className="press flex h-9 w-9 items-center justify-center border border-line text-muted transition-colors hover:border-ink hover:text-ink"
          >
            {isDark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          </button>
          {user ? (
            <Link
              to="/app"
              className="press inline-flex h-9 items-center gap-2 border border-ink bg-ink px-4 text-[12px] font-semibold text-canvas transition-colors hover:border-brand hover:bg-brand hover:text-white"
            >
              {t("Open WinChat")} <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          ) : (
            <>
              <Link
                to="/login"
                className="hidden h-9 items-center px-2 text-[12px] font-medium text-muted transition-colors hover:text-ink sm:inline-flex"
              >
                {t("Sign in")}
              </Link>
              <Link
                to="/register"
                className="press inline-flex h-9 items-center gap-2 border border-brand bg-brand px-4 text-[12px] font-semibold text-white transition-colors hover:bg-brand-2"
              >
                {t("Get started")} <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}

type Entry = { id: number; name: string; text: string; time: string; mine?: boolean };

const clock = () =>
  new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });

function ChatPreview() {
  const { t } = useI18n();
  const [entries, setEntries] = useState<Entry[]>([
    {
      id: 1,
      name: "Indah NQ",
      text: t("The launch note is ready. I left two comments on the last paragraph."),
      time: "09:41",
    },
    {
      id: 2,
      name: t("You"),
      text: t("Saw them. Tightening the opening now."),
      time: "09:42",
      mine: true,
    },
    {
      id: 3,
      name: "Indah NQ",
      text: t("Good. I'll send the final after lunch."),
      time: "09:43",
    },
  ]);
  const [draft, setDraft] = useState("");
  const [typing, setTyping] = useState(false);
  const nextId = useRef(10);
  const timer = useRef<number | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const node = scroller.current;
    if (!node) return;
    node.scrollTo({ top: node.scrollHeight, behavior: "smooth" });
  }, [entries, typing]);

  useEffect(() => {
    return () => {
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, []);

  function send(text: string) {
    const value = text.trim();
    if (!value) return;
    const id = nextId.current++;
    setEntries((current) => [
      ...current,
      { id, name: t("You"), text: value, time: clock(), mine: true },
    ]);
    setDraft("");
    setTyping(true);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      setEntries((current) => [
        ...current,
        {
          id: nextId.current++,
          name: "Indah NQ",
          text: t("Got it. I'll add it to the thread."),
          time: clock(),
        },
      ]);
      setTyping(false);
    }, 1000);
  }

  return (
    <div className="paper-panel w-full">
      <div className="border-b border-line px-4 py-3">
        <div className="flex items-center gap-3">
          <Avatar name="Indah NQ" size={34} online />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-semibold text-ink">Indah NQ</p>
            <p className="text-[11px] text-success">{t("Online now")}</p>
          </div>
        </div>
      </div>

      <div ref={scroller} className="h-[284px] space-y-4 overflow-y-auto px-4 py-4" aria-live="polite">
        {entries.map((entry) => (
          <div key={entry.id} className={entry.mine ? "flex justify-end" : "flex items-start gap-2.5"}>
            {!entry.mine ? <Avatar name={entry.name} size={24} /> : null}
            <div
              className={`flex max-w-[82%] flex-col ${entry.mine ? "items-end" : "min-w-0 items-start"}`}
            >
              {!entry.mine ? (
                <p className="mb-1 text-[10px] font-medium text-muted">{entry.name}</p>
              ) : null}
              <div
                className={`inline-block rounded-[3px] px-2.5 py-2 text-left text-[11.5px] leading-relaxed ${
                  entry.mine
                    ? "bg-ink text-canvas"
                    : "border border-line bg-canvas/60 text-ink"
                }`}
              >
                <p>{entry.text}</p>
                <div
                  className={`mt-1.5 flex items-center justify-end gap-1 text-[10px] ${
                    entry.mine ? "opacity-55" : "text-faint"
                  }`}
                >
                  <span>{entry.time}</span>
                  {entry.mine ? <CheckCheck className="h-3 w-3" /> : null}
                </div>
              </div>
            </div>
          </div>
        ))}
        {typing ? (
          <div className="flex items-center gap-2 pl-8 text-[11px] text-muted">
            <span className="flex gap-1">
              <span className="typing-dot h-1 w-1 bg-brand" />
              <span className="typing-dot h-1 w-1 bg-brand" />
              <span className="typing-dot h-1 w-1 bg-brand" />
            </span>
            {t("Indah is typing")}
          </div>
        ) : null}
      </div>

      <div className="border-t border-line p-3">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            send(draft);
          }}
          className="flex items-center gap-2 border border-line-strong bg-canvas/40 px-2.5 py-1.5 focus-within:border-brand"
        >
          <Paperclip className="h-3.5 w-3.5 shrink-0 text-faint" aria-hidden="true" />
          <label htmlFor="preview-message" className="sr-only">
            {t("Try the message composer")}
          </label>
          <input
            id="preview-message"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder={t("Write a message")}
            className="h-8 min-w-0 flex-1 bg-transparent text-[12px] text-ink outline-none placeholder:text-faint"
          />
          <button
            type="submit"
            aria-label={t("Send preview message")}
            className="press flex h-7 w-7 shrink-0 items-center justify-center bg-brand text-white transition-colors hover:bg-brand-2 disabled:opacity-40"
            disabled={!draft.trim()}
          >
            <Send className="h-3 w-3" />
          </button>
        </form>
      </div>
    </div>
  );
}



function Specimen({ active }: { active: number }) {
  return (
    <div className="relative min-h-[420px] overflow-hidden bg-[#1a1713] p-4 text-[#f8f3e8] sm:p-6">
      <div key={active} className="relative animate-fade-in">
        {active === 0 ? <DirectSpecimen /> : null}
        {active === 1 ? <GroupSpecimen /> : null}
        {active === 2 ? <FileSpecimen /> : null}
        {active === 3 ? <SearchSpecimen /> : null}
        {active === 4 ? <AdminSpecimen /> : null}
      </div>
    </div>
  );
}

function SpecimenTitle({ title }: { title: string }) {
  return (
    <div className="mb-5">
      <h3 className="font-display text-3xl leading-none tracking-[-0.02em]">{title}</h3>
    </div>
  );
}

function DirectSpecimen() {
  const { t } = useI18n();
  return (
    <div>
      <SpecimenTitle title={t("Direct messages")} />
      <div className="space-y-3">
        {[
          [t("Maya Chen"), t("The brief is ready for a second read."), "09:41"],
          [t("You"), t("On it. I will return it before the review."), "09:42"],
          [t("Maya Chen"), t("Perfect. The file is attached below."), "09:43"],
        ].map(([name, text, time], index) => (
          <div key={name + time} className={index === 1 ? "flex justify-end" : "flex items-start gap-2.5"}>
            {index !== 1 ? <Avatar name={name} size={22} /> : null}
            <div
              className={`flex max-w-[82%] flex-col ${
                index === 1 ? "items-end" : "min-w-0 items-start"
              }`}
            >
              {index !== 1 ? <p className="mb-1 text-[10px] text-white/40">{name}</p> : null}
              <div
                className={
                  index === 1
                    ? "bg-[#f8f3e8] px-2.5 py-2 text-[#1a1713]"
                    : "text-white/80"
                }
              >
                <p className="text-left text-[11px] leading-relaxed">{text}</p>
                <p
                  className={`mt-1 flex items-center justify-end gap-1 text-[10px] ${
                    index === 1 ? "opacity-55" : "text-white/35"
                  }`}
                >
                  {time}
                  {index === 1 ? <CheckCheck className="h-3 w-3" /> : null}
                </p>
              </div>
            </div>
          </div>
        ))}
      </div>
      <div className="mt-5 flex items-center gap-2 border border-white/15 px-3 py-2 text-[10px] text-white/40">
        <Paperclip className="h-3 w-3" />
        {t("Drop a file into the conversation")}
        <span className="ml-auto flex h-5 w-5 items-center justify-center bg-[#ff5a3c] text-white">
          <Send className="h-2.5 w-2.5" />
        </span>
      </div>
    </div>
  );
}

function GroupSpecimen() {
  const { t } = useI18n();
  return (
    <div>
      <SpecimenTitle title={t("Group chats")} />
      <div className="flex items-center gap-3 border-y border-white/15 py-3">
        <div className="flex -space-x-1">
          {["Maya Chen", "Theo Park", "Ines Duarte"].map((name) => (
            <span key={name} className="border border-[#1a1713]">
              <Avatar name={name} size={28} />
            </span>
          ))}
        </div>
        <div>
          <p className="text-[12px] font-semibold">{t("Launch room")}</p>
          <p className="text-[10px] text-white/40">{t("12 members / 3 admins")}</p>
        </div>
        <button className="ml-auto border border-white/20 px-2 py-1 text-[10px] text-white/60">
          {t("Invite")}
        </button>
      </div>
      <div className="mt-4 space-y-2">
        {[
          [t("Maya Chen"), t("Owner")],
          [t("Theo Park"), t("Admin")],
          [t("Ines Duarte"), t("Member")],
        ].map(([name, role]) => (
          <div key={name} className="flex items-center gap-2.5 border-b border-white/10 pb-2">
            <Avatar name={name} size={24} />
            <span className="text-[11px] text-white/75">{name}</span>
            <span className="ml-auto text-[10px] text-white/40">{role}</span>
          </div>
        ))}
      </div>
      <p className="mt-4 border-l-2 border-[#ff5a3c] pl-3 text-[11px] leading-relaxed text-white/70">
        {t("Pinned: Final copy is due at 16:00. Reply in thread.")}
      </p>
    </div>
  );
}

function FileSpecimen() {
  const { t } = useI18n();
  return (
    <div>
      <SpecimenTitle title={t("Files stay with the message")} />
      <div className="space-y-2">
        {[
          ["onboarding-spec.pdf", "PDF", "2.4 MB"],
          ["launch-cut.mp4", "MP4", "48.1 MB"],
          ["brand-notes.md", "MD", "18 KB"],
          ["handoff.zip", "ZIP", "12.7 MB"],
        ].map(([name, kind, size]) => (
          <div key={name} className="flex items-center gap-3 border border-white/12 bg-white/[0.03] px-3 py-3">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center border border-white/20 font-mono text-[8px] text-[#ff5a3c]">
              {kind}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[11.5px] text-white/80">{name}</p>
              <p className="text-[10px] text-white/35">{size}</p>
            </div>
            <ArrowUpRight className="h-3.5 w-3.5 text-white/35" />
          </div>
        ))}
      </div>
      <div className="mt-4 flex border border-white/12">
        {[1, 2, 3].map((item) => (
          <div
            key={item}
            className="aspect-square flex-1 border-r border-white/10 bg-gradient-to-br from-white/15 to-white/[0.02] last:border-r-0"
          />
        ))}
      </div>
    </div>
  );
}

function SearchSpecimen() {
  const { t } = useI18n();
  return (
    <div>
      <SpecimenTitle title={t("Find anything")} />
      <div className="flex items-center gap-2 border border-white/20 px-3 py-2">
        <Search className="h-3.5 w-3.5 text-white/40" />
        <span className="text-[11.5px] text-white/75">handoff timeline</span>
        <span className="ml-auto text-[10px] text-white/35">Enter</span>
      </div>
      <div className="mt-4 space-y-0">
        {[
          [t("Launch room"), t("Maya Chen"), t("The handoff timeline moved to Thursday.")],
          [t("Maya Chen"), t("Direct message"), t("I left the timeline in the pinned note.")],
          [t("Theo Park"), t("Launch room"), t("Timeline is clear from my side.")],
        ].map(([room, who, text]) => (
          <div key={text} className="border-t border-white/12 py-3">
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-medium text-[#ff5a3c]">{room}</span>
              <span className="text-[10px] text-white/35">{who}</span>
            </div>
            <p className="mt-1 text-[11px] text-white/65">{text}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

function AdminSpecimen() {
  const { t } = useI18n();
  return (
    <div>
      <SpecimenTitle title={t("Admin tools")} />
      <div className="grid grid-cols-3 border-y border-white/15">
        {[
          [t("Members"), "1,284"],
          [t("Active"), "932"],
          [t("Sessions"), "2,107"],
        ].map(([label, value]) => (
          <div key={label} className="border-r border-white/10 py-3 last:border-r-0">
            <p className="font-display text-2xl leading-none">{value}</p>
            <p className="mt-1 text-[10px] text-white/35">{label}</p>
          </div>
        ))}
      </div>
      <div className="mt-4 space-y-2">
        {[
          ["09:12", t("Session revoked"), t("Maya Chen")],
          ["09:08", t("Member invited"), t("Theo Park")],
          ["08:54", t("Role changed"), t("Ines Duarte")],
          ["08:31", t("Account suspended"), "spam-042"],
        ].map(([time, action, who]) => (
          <div key={time} className="flex items-center gap-3 border-b border-white/10 pb-2">
            <span className="text-[10px] text-white/35">{time}</span>
            <span className="text-[11px] text-white/75">{action}</span>
            <span className="ml-auto text-[10px] text-white/35">{who}</span>
          </div>
        ))}
      </div>
      <button className="mt-4 flex items-center gap-2 border border-white/20 px-3 py-2 text-[11px] text-white/65 transition-colors hover:border-[#ff5a3c] hover:text-white">
        {t("Open audit log")} <ArrowUpRight className="h-3 w-3" />
      </button>
    </div>
  );
}

function FeaturesSection() {
  const { t } = useI18n();
  const [active, setActive] = useState(0);
  const features = [
    {
      index: "01",
      title: t("Direct messages"),
      text: t("One-to-one conversations with presence, read state, replies, and a clear history."),
      icon: MessageSquare,
    },
    {
      index: "02",
      title: t("Group chats"),
      text: t("Invite a team, assign roles, pin the important note, and keep mentions precise."),
      icon: Users,
    },
    {
      index: "03",
      title: t("Shared files"),
      text: t("Images, video, audio, and documents stay with the conversation they belong to."),
      icon: FileUp,
    },
    {
      index: "04",
      title: t("Search"),
      text: t("Search people and message history in one pass. Jump back to the exact exchange."),
      icon: Search,
    },
    {
      index: "05",
      title: t("Admin tools"),
      text: t("Review sessions, manage accounts, and inspect a clear audit history."),
      icon: ShieldCheck,
    },
  ];

  return (
    <section id="features" className="border-t border-line">
      <div className="mx-auto w-full max-w-[1240px] px-5 py-16 md:px-8 md:py-24">
        <div className="grid gap-10 lg:grid-cols-[0.8fr_1.2fr] lg:gap-16">
          <div data-reveal className="reveal lg:sticky lg:top-28 lg:self-start">
            <h2 className="max-w-md text-balance font-display text-[40px] leading-[0.98] tracking-[-0.03em] sm:text-5xl">
              {t("Everything you need to talk.")}
            </h2>
            <p className="mt-5 max-w-md text-pretty text-[14px] leading-relaxed text-muted">
              {t("Direct messages, group chats, shared files, search, and admin tools live in one simple place. No feed competing with the conversation.")}
            </p>
          </div>

          <div data-reveal className="reveal grid gap-6 md:grid-cols-[1fr_0.9fr] lg:gap-8">
            <div className="border-t border-line-strong">
              {features.map((item, index) => {
                const ItemIcon = item.icon;
                const open = index === active;
                return (
                  <button
                    key={item.index}
                    type="button"
                    onClick={() => setActive(index)}
                    aria-expanded={open}
                    className={`group block w-full border-b border-line px-1 py-4 text-left transition-colors ${
                      open ? "text-ink" : "text-muted hover:text-ink"
                    }`}
                  >
                    <span className="flex items-center gap-3">
                      <ItemIcon className={`h-4 w-4 ${open ? "text-brand" : "text-faint"}`} />
                      <span className="font-display text-2xl leading-none tracking-[-0.01em]">
                        {item.title}
                      </span>
                      <ArrowRight
                        className={`ml-auto h-4 w-4 transition-transform ${
                          open ? "translate-x-0 text-brand" : "-translate-x-1 text-faint group-hover:translate-x-0"
                        }`}
                      />
                    </span>
                    <span
                      className={`grid transition-[grid-template-rows,opacity] duration-300 ${
                        open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
                      }`}
                    >
                      <span className="overflow-hidden">
                        <span className="block max-w-sm pt-2 pl-7 text-[12.5px] leading-relaxed text-muted">
                          {item.text}
                        </span>
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
            <Specimen active={active} />
          </div>
        </div>
      </div>
    </section>
  );
}

function MethodSection() {
  const { t } = useI18n();
  return (
    <section id="how-it-works" className="border-t border-line bg-sidebar/40">
      <div className="mx-auto w-full max-w-[1240px] px-5 py-16 md:px-8 md:py-24">
        <div data-reveal className="reveal flex flex-col justify-between gap-4 border-b border-line-strong pb-5 sm:flex-row sm:items-end">
          <h2 className="font-display text-[40px] leading-[0.98] tracking-[-0.03em] sm:text-5xl">
            {t("Start talking in three steps.")}
          </h2>
          <p className="max-w-sm text-[13px] leading-relaxed text-muted">
            {t("No setup maze. Create an account, find your people, and start the conversation.")}
          </p>
        </div>

        <div className="grid md:grid-cols-3">
          {[
            {
              title: t("Create your account"),
              text: t("Sign up and land in a workspace that is ready to use."),
              icon: Inbox,
            },
            {
              title: t("Find your people"),
              text: t("Start a direct message or a group chat, then invite the people you want to talk to."),
              icon: Users,
            },
            {
              title: t("Start talking"),
              text: t("Share messages and files. Search brings everything back when you need it."),
              icon: CheckCheck,
            },
          ].map((step, index) => {
            const Icon = step.icon;
            return (
              <div
                key={step.title}
                data-reveal
                className={`reveal border-b border-line py-7 md:border-b-0 md:py-9 ${
                  index > 0 ? "md:border-l md:pl-8" : ""
                } ${index < 2 ? "md:pr-8" : ""}`}
                style={{ transitionDelay: `${index * 80}ms` }}
              >
                <div className="flex items-center justify-between">
                  <span className="flex h-8 w-8 items-center justify-center border border-line-strong text-[12px] font-semibold text-brand">
                    {index + 1}
                  </span>
                  <Icon className="h-5 w-5 text-faint" />
                </div>
                <h3 className="mt-6 font-display text-3xl tracking-[-0.02em]">{step.title}</h3>
                <p className="mt-2 max-w-sm text-[13px] leading-relaxed text-muted">{step.text}</p>
              </div>
            );
          })}
        </div>

      </div>
    </section>
  );
}

function SessionLedger() {
  const { t } = useI18n();
  const [revoked, setRevoked] = useState<string[]>([]);
  const sessions = [
    { id: "mac", name: "MacBook Pro / Chrome", place: "Jakarta, ID", current: true },
    { id: "phone", name: "iPhone 15 / Safari", place: "Jakarta, ID", current: false },
    { id: "pc", name: "Windows / Firefox", place: "Singapore, SG", current: false },
  ];

  return (
    <div className="paper-panel" aria-live="polite">
      <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
        <div className="flex items-center gap-2">
          <Lock className="h-3.5 w-3.5 text-brand" />
          <span className="text-[13px] font-semibold text-ink">{t("Active sessions")}</span>
        </div>
        <span className="text-[11px] text-success">{t("{count} active", { count: sessions.length - revoked.length })}</span>
      </div>
      <div>
        {sessions.map((session) => {
          const isRevoked = revoked.includes(session.id);
          return (
            <div
              key={session.id}
              className="flex items-center gap-3 border-b border-line px-4 py-3 last:border-b-0"
            >
              <span
                className={`h-1.5 w-1.5 shrink-0 ${isRevoked ? "bg-faint" : "bg-success"}`}
              />
              <div className="min-w-0 flex-1">
                <p
                  className={`truncate text-[12px] font-medium ${
                    isRevoked ? "text-faint line-through" : "text-ink"
                  }`}
                >
                  {session.name}
                </p>
                <p className="text-[10px] text-faint">{session.place}</p>
              </div>
              {session.current ? (
                <span className="text-[10px] text-faint">{t("This device")}</span>
              ) : isRevoked ? (
                <button
                  type="button"
                  onClick={() => setRevoked((items) => items.filter((id) => id !== session.id))}
                  className="border border-line px-2 py-1 text-[10px] text-muted transition-colors hover:border-ink hover:text-ink"
                >
                  {t("Restore")}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setRevoked((items) => [...items, session.id])}
                  className="border border-line px-2 py-1 text-[10px] text-muted transition-colors hover:border-danger hover:text-danger"
                >
                  {t("Revoke")}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function SecuritySection() {
  const { t } = useI18n();
  return (
    <section id="security" className="border-t border-line">
      <div className="mx-auto grid w-full max-w-[1240px] gap-10 px-5 py-16 md:px-8 md:py-24 lg:grid-cols-[1fr_0.85fr] lg:items-center lg:gap-20">
        <div data-reveal className="reveal">
          <h2 className="max-w-lg text-balance font-display text-[40px] leading-[0.98] tracking-[-0.03em] sm:text-5xl">
            {t("Your conversations stay yours.")}
          </h2>
          <p className="mt-5 max-w-xl text-[14px] leading-relaxed text-muted">
            {t("Control online status, last seen, and read receipts. Review every active session and revoke anything you do not recognize. Access tokens stay short-lived and refresh tokens are stored hashed on the server.")}
          </p>
          <ul className="mt-8 border-t border-line-strong">
            {[
              t("Argon2id password hashing and rotated refresh tokens"),
              t("Session list with one-click revoke and sign out everywhere"),
              t("Role-based admin tools with a full audit trail"),
              t("Block users and manage who can reach you"),
            ].map((item) => (
              <li key={item} className="flex items-start gap-3 border-b border-line py-3">
                <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center border border-success/40 text-success">
                  <Check className="h-2.5 w-2.5" />
                </span>
                <span className="text-[12.5px] leading-relaxed text-muted">{item}</span>
              </li>
            ))}
          </ul>
        </div>
        <div data-reveal className="reveal" style={{ transitionDelay: "100ms" }}>
          <SessionLedger />
          <p className="mt-3 flex items-center gap-2 text-[11px] text-faint">
            <ShieldCheck className="h-3 w-3" />
            {t("Try revoking a session.")}
          </p>
        </div>
      </div>
    </section>
  );
}

function FinalSection() {
  const { t } = useI18n();
  return (
    <section id="start" className="border-t border-line bg-[#1a1713] text-[#f8f3e8]">
      <div className="mx-auto w-full max-w-[1240px] px-5 py-16 md:px-8 md:py-24">
        <div data-reveal className="reveal grid gap-10 lg:grid-cols-[1.2fr_0.8fr] lg:items-end">
          <div>
            <h2 className="max-w-3xl text-balance font-display text-[54px] leading-[0.9] tracking-[-0.04em] sm:text-[72px] lg:text-[88px]">
              {t("Ready when you are.")}
            </h2>
            <p className="mt-6 max-w-lg text-[14px] leading-relaxed text-white/60">
              {t("Create a free account, send your first message, and invite the people you want to talk to.")}
            </p>
          </div>
          <div className="lg:justify-self-end">
            <div className="flex flex-col gap-2 sm:flex-row lg:flex-col">
              <Link
                to="/register"
                className="press inline-flex h-12 items-center justify-center gap-2 border border-[#f8f3e8] bg-[#f8f3e8] px-6 text-[13px] font-semibold text-[#1a1713] transition-colors hover:border-[#ff5a3c] hover:bg-[#ff5a3c] hover:text-white"
              >
                {t("Create your account")} <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                to="/login"
                className="press inline-flex h-12 items-center justify-center border border-white/25 px-6 text-[13px] font-medium text-white/80 transition-colors hover:border-white hover:text-white"
              >
                {t("I already have an account")}
              </Link>
            </div>
            <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-[11px] text-white/40">
              <span className="flex items-center gap-1.5">
                <Check className="h-3 w-3 text-[#ff5a3c]" /> {t("Free to start")}
              </span>
              <span className="flex items-center gap-1.5">
                <Check className="h-3 w-3 text-[#ff5a3c]" /> {t("No credit card")}
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

export function LandingPage() {
  const { t } = useI18n();
  useReveal();

  return (
    <div className="min-h-dvh bg-canvas text-ink">
      <TopNav />

      <main>
        <section className="relative overflow-hidden">
          <div className="relative mx-auto w-full max-w-[1240px] px-5 pb-14 pt-10 md:px-8 md:pb-20 md:pt-14">
            <div className="grid gap-10 lg:grid-cols-[1.12fr_0.88fr] lg:items-center lg:gap-14">
              <div>
                <h1 className="max-w-3xl animate-fade-up text-balance font-display text-[56px] leading-[0.9] tracking-[-0.045em] sm:text-[76px] lg:text-[92px]">
                  {t("A calmer place")}
                  <br />
                  {t("to talk.")}
                </h1>
                <p
                  className="mt-6 max-w-xl animate-fade-up text-pretty text-[15px] leading-relaxed text-muted sm:text-base"
                  style={{ animationDelay: "60ms" }}
                >
                  {t("Direct messages, group chats, shared files, and search, all in one place. Built to keep conversations moving without getting in the way.")}
                </p>
                <div
                  className="mt-8 flex animate-fade-up flex-col gap-2.5 sm:flex-row"
                  style={{ animationDelay: "110ms" }}
                >
                  <Link
                    to="/register"
                    className="press inline-flex h-12 items-center justify-center gap-2 border border-brand bg-brand px-6 text-[13px] font-semibold text-white shadow-[4px_4px_0_color-mix(in_srgb,var(--ink)_16%,transparent)] transition-all hover:-translate-x-px hover:-translate-y-px hover:bg-brand-2 hover:shadow-[5px_5px_0_color-mix(in_srgb,var(--ink)_20%,transparent)] active:translate-x-0 active:translate-y-0 active:shadow-none"
                  >
                    {t("Start messaging")} <ArrowRight className="h-4 w-4" />
                  </Link>
                  <Link
                    to="/login"
                    className="press inline-flex h-12 items-center justify-center border border-line-strong px-6 text-[13px] font-medium text-ink transition-colors hover:border-ink hover:bg-surface"
                  >
                    Sign in
                  </Link>
                </div>
                <div
                  className="mt-5 flex animate-fade-up flex-wrap items-center gap-x-5 gap-y-2 text-[11px] text-faint"
                  style={{ animationDelay: "150ms" }}
                >
                  <span className="flex items-center gap-1.5">
                    <Check className="h-3 w-3 text-success" /> {t("Free to start")}
                  </span>
                  <span className="flex items-center gap-1.5">
                    <Check className="h-3 w-3 text-success" /> {t("No credit card")}
                  </span>
                  <span className="flex items-center gap-1.5">
                    <Check className="h-3 w-3 text-success" /> {t("Your data stays yours")}
                  </span>
                </div>
              </div>

              <div className="relative animate-fade-up" style={{ animationDelay: "180ms" }}>
                <ChatPreview />
                <p className="mt-3 text-[11px] text-faint">
                  {t("Type a message and press Enter to try it.")}
                </p>
              </div>
            </div>

            <div
              className="mt-14 grid animate-fade-up divide-y divide-line border-y border-line sm:grid-cols-2 sm:divide-x sm:divide-y-0 lg:grid-cols-4"
              style={{ animationDelay: "240ms" }}
            >
              {[
                [MessageSquare, t("Direct"), t("Presence, replies, read state")],
                [Users, t("Groups"), t("Roles, mentions, pinned notes")],
                [FileUp, t("Files"), t("Previews, downloads, shared media")],
                [Search, t("Search"), t("People and message history")],
              ].map(([Icon, title, text]) => {
                const Mark = Icon as typeof MessageSquare;
                return (
                  <div key={title as string} className="px-4 py-4 first:pl-0 sm:px-5 lg:py-5">
                    <div className="flex items-center gap-2.5">
                      <Mark className="h-4 w-4 text-brand" />
                      <span className="font-display text-2xl tracking-[-0.01em]">{title as string}</span>
                    </div>
                    <p className="mt-1.5 text-[11.5px] leading-relaxed text-muted">{text as string}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        <FeaturesSection />
        <MethodSection />
        <SecuritySection />
        <FinalSection />
      </main>

      <footer className="border-t border-line bg-canvas">
        <div className="mx-auto w-full max-w-[1240px] px-5 py-10 md:px-8">
          <div className="grid gap-8 border-b border-line pb-8 sm:grid-cols-2 lg:grid-cols-[1.5fr_1fr_1fr_1fr]">
            <div>
              <div className="flex items-center gap-3">
                <Wordmark />
              </div>
              <p className="mt-3 max-w-xs text-[12px] leading-relaxed text-muted">
                {t("Real conversation, without the noise. Built for teams, friends, and communities.")}
              </p>
            </div>
            <div>
              <p className="text-[12px] font-semibold text-ink">{t("Product")}</p>
              <div className="mt-3 space-y-2 text-[12px] text-muted">
                <a href="#features" className="block transition-colors hover:text-ink">{t("Features")}</a>
                <a href="#how-it-works" className="block transition-colors hover:text-ink">{t("How it works")}</a>
                <a href="#security" className="block transition-colors hover:text-ink">{t("Security")}</a>
              </div>
            </div>
            <div>
              <p className="text-[12px] font-semibold text-ink">{t("Account")}</p>
              <div className="mt-3 space-y-2 text-[12px] text-muted">
                <Link to="/login" className="block transition-colors hover:text-ink">{t("Sign in")}</Link>
                <Link to="/register" className="block transition-colors hover:text-ink">{t("Get started")}</Link>
                <Link to="/forgot-password" className="block transition-colors hover:text-ink">
                  {t("Reset password")}
                </Link>
              </div>
            </div>
            <div>
              <p className="text-[12px] font-semibold text-ink">{t("Status")}</p>
              <div className="mt-3 space-y-2 text-[12px] text-muted">
                <span className="flex items-center gap-2">
                  <span className="h-1.5 w-1.5 bg-success" />
                  {t("All systems operational")}
                </span>
                <span className="block">{t("Realtime updates")}</span>
                <span className="block">{t("Files up to 25 MB")}</span>
              </div>
            </div>
          </div>
          <div className="flex flex-col justify-between gap-3 pt-5 text-[11px] text-faint sm:flex-row">
            <span>© 2026 WinChat</span>
            <span className="flex gap-4">
              <a href="#features" className="transition-colors hover:text-ink">{t("Features")}</a>
              <Link to="/login" className="transition-colors hover:text-ink">{t("Sign in")}</Link>
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
}
