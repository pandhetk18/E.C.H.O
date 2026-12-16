import { useEffect, useMemo, useState } from "react";
import {
  CheckSquare,
  Eye,
  GitCompare,
  HelpCircle,
  LayoutGrid,
  MessageSquareText,
  Scale,
} from "lucide-react";
import {
  DEMO_CONTRADICTIONS,
  DEMO_MEETING_1,
  DEMO_MEETING_2,
} from "./data/demoMeetings";
import type {
  CrossMeetingContradiction,
  DispatchReceipt,
  MeetingRecord,
  ReviewItem,
  WorkspacePage,
} from "./types";
import {
  AudioEvidenceModal,
  type EvidencePlaybackTarget,
} from "./components/AudioEvidenceModal";
import { TaskDispatchModal } from "./components/TaskDispatchModal";
import { OverviewPage } from "./components/OverviewPage";
import {
  CrossMemoryView,
  DecisionsView,
  DispatchHistoryStrip,
  QuestionsView,
  ReviewQueueView,
  TasksView,
  TranscriptView,
} from "./components/WorkspaceViews";

const STORAGE_MEETINGS_KEY = "ps1_proof_or_silence_meetings_v1";
const STORAGE_CONTRADICTIONS_KEY = "ps1_proof_or_silence_contradictions_v1";
const STORAGE_RECEIPTS_KEY = "ps1_proof_or_silence_receipts_v1";

const PAGE_TITLES: Record<WorkspacePage, string> = {
  dashboard: "Overview",
  transcript: "Transcript",
  decisions: "Decisions",
  tasks: "Action items",
  questions: "Open questions",
  review: "Evidence review",
  memory: "Cross-meeting memory",
};

export default function App() {
  const [page, setPage] = useState<WorkspacePage>("dashboard");

  const [meetings, setMeetings] = useState<MeetingRecord[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_MEETINGS_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // ignore storage errors
    }
    return [DEMO_MEETING_1, DEMO_MEETING_2];
  });

  const [activeMeetingId, setActiveMeetingId] = useState<string>(
    () => meetings[0]?.id || DEMO_MEETING_1.id
  );

  const [contradictions, setContradictions] = useState<CrossMeetingContradiction[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_CONTRADICTIONS_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore
    }
    return DEMO_CONTRADICTIONS;
  });

  const [receipts, setReceipts] = useState<DispatchReceipt[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_RECEIPTS_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore
    }
    return [];
  });

  const [playTarget, setPlayTarget] = useState<EvidencePlaybackTarget | null>(null);
  const [highlightTimestamp, setHighlightTimestamp] = useState<number | null>(null);
  const [dispatchOpen, setDispatchOpen] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_MEETINGS_KEY, JSON.stringify(meetings));
    } catch {
      // ignore quota errors
    }
  }, [meetings]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_CONTRADICTIONS_KEY, JSON.stringify(contradictions));
    } catch {
      // ignore
    }
  }, [contradictions]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_RECEIPTS_KEY, JSON.stringify(receipts));
    } catch {
      // ignore
    }
  }, [receipts]);

  const activeMeeting = useMemo(
    () => meetings.find((m) => m.id === activeMeetingId) || meetings[0] || DEMO_MEETING_1,
    [meetings, activeMeetingId]
  );

  function notify(msg: string) {
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((curr) => (curr === msg ? null : curr));
    }, 2800);
  }

  function handleNavigate(next: WorkspacePage) {
    setPage(next);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function handleMeetingAnalyzed(
    newMeeting: MeetingRecord,
    newContradictions: CrossMeetingContradiction[]
  ) {
    setMeetings((prev) => [newMeeting, ...prev]);
    setActiveMeetingId(newMeeting.id);
    if (newContradictions.length > 0) {
      setContradictions((prev) => [...newContradictions, ...prev]);
      notify(
        `Analyzed "${newMeeting.title}" — ${newContradictions.length} cross-meeting contradiction(s) flagged.`
      );
    } else {
      notify(`Analyzed "${newMeeting.title}" with full timestamped evidence.`);
    }
  }

  function handleMarkTaskDone(taskId: string) {
    setMeetings((prev) =>
      prev.map((m) =>
        m.id !== activeMeeting.id
          ? m
          : {
              ...m,
              actionItems: m.actionItems.map((a) =>
                a.id === taskId ? { ...a, status: "Done" } : a
              ),
            }
      )
    );
    notify("Action item marked done.");
  }

  function handleToggleQuestion(questionId: string) {
    setMeetings((prev) =>
      prev.map((m) =>
        m.id !== activeMeeting.id
          ? m
          : {
              ...m,
              openQuestions: m.openQuestions.map((q) =>
                q.id === questionId
                  ? { ...q, status: q.status === "Resolved" ? "Unresolved" : "Resolved" }
                  : q
              ),
            }
      )
    );
  }

  function handleConfirmReview(item: ReviewItem) {
    setMeetings((prev) =>
      prev.map((m) => {
        if (m.id !== activeMeeting.id) return m;

        let decisions = [...m.decisions];
        let actionItems = [...m.actionItems];
        let openQuestions = [...m.openQuestions];

        if (item.itemType === "decision") {
          if (item.decisionRefId && decisions.some((d) => d.id === item.decisionRefId)) {
            decisions = decisions.map((d) =>
              d.id === item.decisionRefId ? { ...d, needsReview: false } : d
            );
          } else {
            decisions.push({
              id: `dec-promoted-${Date.now()}`,
              title: item.title,
              status: "final",
              isReversal: false,
              quote: item.quote,
              speaker: item.speaker,
              timestampSeconds: item.timestampSeconds,
              timestampLabel: item.timestampLabel,
              resolvedDate: item.resolvedDate,
              relativeDatePhrase: item.relativeDatePhrase,
              confidence: item.confidence,
              needsReview: false,
            });
          }
        } else if (item.itemType === "action") {
          if (item.actionRefId && actionItems.some((a) => a.id === item.actionRefId)) {
            actionItems = actionItems.map((a) =>
              a.id === item.actionRefId ? { ...a, needsReview: false } : a
            );
          }
        } else if (item.itemType === "question") {
          if (item.questionRefId && openQuestions.some((q) => q.id === item.questionRefId)) {
            openQuestions = openQuestions.map((q) =>
              q.id === item.questionRefId ? { ...q, needsReview: false } : q
            );
          }
        }

        const reviewQueue = m.reviewQueue.map((r) =>
          r.id === item.id ? { ...r, resolution: "confirmed" as const } : r
        );

        return { ...m, decisions, actionItems, openQuestions, reviewQueue };
      })
    );
    notify("Verified and promoted to active workspace.");
  }

  function handleRejectReview(item: ReviewItem) {
    setMeetings((prev) =>
      prev.map((m) => {
        if (m.id !== activeMeeting.id) return m;
        return {
          ...m,
          decisions: m.decisions.filter((d) => d.id !== item.decisionRefId),
          actionItems: m.actionItems.filter((a) => a.id !== item.actionRefId),
          openQuestions: m.openQuestions.filter((q) => q.id !== item.questionRefId),
          suppressedNoEvidenceCount: m.suppressedNoEvidenceCount + 1,
          reviewQueue: m.reviewQueue.map((r) =>
            r.id === item.id ? { ...r, resolution: "rejected" as const } : r
          ),
        };
      })
    );
    notify("Item discarded under Proof-or-Silence.");
  }

  const pendingReviewCount = activeMeeting.reviewQueue.filter(
    (r) => r.resolution !== "confirmed" && r.resolution !== "rejected"
  ).length;

  const navItems: Array<{
    id: WorkspacePage;
    label: string;
    icon: typeof LayoutGrid;
    badge?: number;
  }> = [
    { id: "dashboard", label: "Overview", icon: LayoutGrid },
    { id: "transcript", label: "Transcript", icon: MessageSquareText },
    { id: "decisions", label: "Decisions", icon: Scale },
    { id: "tasks", label: "Action items", icon: CheckSquare },
    { id: "questions", label: "Open questions", icon: HelpCircle },
    {
      id: "review",
      label: "Evidence review",
      icon: Eye,
      badge: pendingReviewCount > 0 ? pendingReviewCount : undefined,
    },
    {
      id: "memory",
      label: "Cross-meeting",
      icon: GitCompare,
      badge: contradictions.length > 0 ? contradictions.length : undefined,
    },
  ];

  return (
    <div className="app-shell">
      {/* Espresso Editorial Sidebar */}
      <aside className="sidebar-editorial">
        <div className="flex items-center gap-3 px-1">
          <div className="brand-mark">P</div>
          <div className="sidebar-label-hide">
            <strong className="block text-[17px] font-bold tracking-tight text-white">
              PS-1
            </strong>
            <small className="block text-[9.5px] font-bold uppercase tracking-[0.16em] text-[#c9b8aa]">
              Proof or Silence
            </small>
          </div>
        </div>

        <div className="flex-1">
          <div className="sidebar-label-hide mb-2 px-2.5 text-[10px] font-bold uppercase tracking-[0.16em] text-[#c9b8aa]">
            Workspace
          </div>
          <nav className="flex flex-row gap-1 sm:flex-col">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = page === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavigate(item.id)}
                  className={`nav-btn ${isActive ? "active" : ""}`}
                >
                  <Icon className="h-4 w-4 flex-none" />
                  <span className="sidebar-label-hide flex-1 truncate">{item.label}</span>
                  {item.badge !== undefined && (
                    <span className="sidebar-label-hide tabular-nums rounded-full bg-[#c96f50] px-1.5 py-0.5 text-[10px] font-bold text-white">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="sidebar-label-hide mt-auto border-t border-[#66544a] px-2 pt-4 text-xs text-[#e9dcd1]">
          Evidence-first meeting brain
          <span className="mt-0.5 block text-[11px] text-[#d9a85a]">
            English · Hindi · Hinglish
          </span>
        </div>
      </aside>

      {/* Main Content */}
      <main className="min-w-0">
        <header className="topbar-editorial">
          <div className="flex items-center gap-2 text-xs text-[#82766d]">
            <span>Workspace</span>
            <span>/</span>
            <b className="font-bold text-[#302a27]">{PAGE_TITLES[page]}</b>
          </div>

          <div className="flex items-center gap-3">
            <select
              aria-label="Active meeting"
              value={activeMeeting.id}
              onChange={(e) => setActiveMeetingId(e.target.value)}
              className="max-w-[210px] truncate rounded-xl border border-[#e5d8cc] bg-[#fffcf7] px-3 py-1.5 text-xs font-semibold text-[#302a27]"
            >
              {meetings.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.title} ({m.meetingDate})
                </option>
              ))}
            </select>
            <div className="grid h-9 w-9 flex-none place-items-center rounded-full border border-[#eac8b4] bg-[#f4dccb] text-xs font-extrabold text-[#8e4938]">
              PS
            </div>
          </div>
        </header>

        <div className="mx-auto max-w-[1440px] px-4 py-8 sm:px-9 sm:pb-16">
          {page === "dashboard" && (
            <OverviewPage
              meetings={meetings}
              activeMeeting={activeMeeting}
              contradictions={contradictions}
              onSelectMeeting={(id) => {
                setActiveMeetingId(id);
                notify("Switched active meeting record.");
              }}
              onNavigate={handleNavigate}
              onMeetingAnalyzed={handleMeetingAnalyzed}
              onPlayEvidence={(target) => setPlayTarget(target)}
            />
          )}

          {page === "transcript" && (
            <TranscriptView
              meeting={activeMeeting}
              highlightTimestamp={highlightTimestamp}
              onPlayEvidence={(target) => setPlayTarget(target)}
            />
          )}

          {page === "decisions" && (
            <DecisionsView
              meeting={activeMeeting}
              onPlayEvidence={(target) => setPlayTarget(target)}
            />
          )}

          {page === "tasks" && (
            <>
              <TasksView
                meeting={activeMeeting}
                onMarkDone={handleMarkTaskDone}
                onPlayEvidence={(target) => setPlayTarget(target)}
                onOpenDispatch={() => setDispatchOpen(true)}
              />
              <DispatchHistoryStrip receipts={receipts} />
            </>
          )}

          {page === "questions" && (
            <QuestionsView
              meeting={activeMeeting}
              onToggleQuestion={handleToggleQuestion}
              onPlayEvidence={(target) => setPlayTarget(target)}
            />
          )}

          {page === "review" && (
            <ReviewQueueView
              meeting={activeMeeting}
              onConfirmReview={handleConfirmReview}
              onRejectReview={handleRejectReview}
              onPlayEvidence={(target) => setPlayTarget(target)}
            />
          )}

          {page === "memory" && (
            <CrossMemoryView
              meetings={meetings}
              contradictions={contradictions}
              onAddContradictions={(items) => {
                if (items.length === 0) {
                  notify("No contradictions detected between these two meetings.");
                  return;
                }
                setContradictions((prev) => [...items, ...prev]);
                notify(`Flagged ${items.length} cross-meeting contradiction(s).`);
              }}
              onPlayEvidence={(target) => setPlayTarget(target)}
            />
          )}
        </div>
      </main>

      <AudioEvidenceModal
        target={playTarget}
        onClose={() => setPlayTarget(null)}
        onJumpToTranscript={(sec) => {
          setHighlightTimestamp(sec);
          setPage("transcript");
        }}
      />

      <TaskDispatchModal
        open={dispatchOpen}
        meeting={activeMeeting}
        receipts={receipts}
        onClose={() => setDispatchOpen(false)}
        onDispatched={(receipt) => {
          setReceipts((prev) => [receipt, ...prev]);
          notify(`Sent ${receipt.channel} task brief to ${receipt.owner}.`);
        }}
        onPlayEvidence={(item) =>
          setPlayTarget({
            meetingTitle: activeMeeting.title,
            speaker: item.speaker,
            timestampSeconds: item.timestampSeconds,
            timestampLabel: item.timestampLabel,
            quote: item.quote,
            audioUrl: activeMeeting.audioUrl,
          })
        }
      />

      {toastMsg && (
        <div className="fixed bottom-6 right-6 z-50 rounded-xl bg-[#342b28] px-4 py-3 text-xs font-semibold text-white shadow-xl">
          {toastMsg}
        </div>
      )}
    </div>
  );
}
