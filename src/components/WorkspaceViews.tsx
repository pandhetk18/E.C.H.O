import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowLeftRight,
  Check,
  Download,
  GitCompare,
  Loader2,
  Play,
  RotateCcw,
  Send,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import type {
  CrossMeetingContradiction,
  DispatchReceipt,
  MeetingRecord,
  ReviewItem,
} from "../types";
import { parseJsonResponse } from "../lib/api";

type PlayFn = (item: {
  meetingTitle: string;
  speaker: string;
  timestampSeconds: number;
  timestampLabel: string;
  quote: string;
  audioUrl?: string;
}) => void;

/* -------------------------------------------------------------------------- */
/* 1. TRANSCRIPT VIEW                                                         */
/* -------------------------------------------------------------------------- */
export function TranscriptView({
  meeting,
  highlightTimestamp,
  onPlayEvidence,
}: {
  meeting: MeetingRecord;
  highlightTimestamp: number | null;
  onPlayEvidence: PlayFn;
}) {
  const [search, setSearch] = useState("");
  const [speakerFilter, setSpeakerFilter] = useState("");
  const [langFilter, setLangFilter] = useState("");

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return meeting.transcript.filter((seg) => {
      const matchText =
        !q ||
        seg.text.toLowerCase().includes(q) ||
        seg.speaker.toLowerCase().includes(q);
      const matchSpeaker = !speakerFilter || seg.speaker === speakerFilter;
      const matchLang = !langFilter || seg.language === langFilter;
      return matchText && matchSpeaker && matchLang;
    });
  }, [meeting.transcript, search, speakerFilter, langFilter]);

  return (
    <div className="page-enter">
      <div className="mb-1 text-[10px] font-extrabold uppercase tracking-[0.16em] text-[#a65d43]">
        Source of Truth
      </div>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-serif-editorial text-3xl font-medium tracking-tight text-[#302a27]">
            Meeting transcript
          </h1>
          <p className="mt-1 text-xs text-[#82766d]">
            Speaker-labelled transcript in English, Hindi, and Hinglish with timestamp-linked
            evidence.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="pill-tag sage">
            {meeting.speakers.length} speakers · {meeting.languagesDetected.join(" / ")}
          </span>
        </div>
      </div>

      <div className="mb-4 rounded-xl border border-[#ebddbf] bg-[#f8eedb] px-4 py-3 text-xs text-[#7d5c2d]">
        Click <strong>Play</strong> on any line to listen to that exact moment.{" "}
        {meeting.audioUrl
          ? "Playback seeks directly inside your uploaded MP3/WAV recording."
          : "Demo/text transcripts synthesize spoken audio clips on demand via Gemini TTS."}
      </div>

      <div className="mb-4 flex flex-wrap gap-2.5">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search transcript…"
          className="min-w-[220px] flex-1 rounded-xl border border-[#e5d8cc] bg-[#fffefb] px-3.5 py-2 text-xs text-[#302a27] sm:flex-none"
        />
        <select
          value={speakerFilter}
          onChange={(e) => setSpeakerFilter(e.target.value)}
          className="rounded-xl border border-[#e5d8cc] bg-[#fffefb] px-3 py-2 text-xs text-[#302a27]"
        >
          <option value="">All speakers</option>
          {meeting.speakers.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <select
          value={langFilter}
          onChange={(e) => setLangFilter(e.target.value)}
          className="rounded-xl border border-[#e5d8cc] bg-[#fffefb] px-3 py-2 text-xs text-[#302a27]"
        >
          <option value="">All languages</option>
          <option value="Hinglish">Hinglish</option>
          <option value="English">English</option>
          <option value="Hindi">Hindi</option>
        </select>
      </div>

      <div className="editorial-card overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-10 text-center text-xs text-[#82766d]">
            No transcript lines match your current search or filters.
          </div>
        ) : (
          filtered.map((seg) => {
            const isHighlighted =
              highlightTimestamp !== null &&
              Math.abs(seg.timestampSeconds - highlightTimestamp) <= 3;
            return (
              <div
                key={seg.id}
                className={`grid grid-cols-1 gap-3 border-b border-[#e9ded2] px-5 py-4 transition last:border-b-0 sm:grid-cols-[88px_145px_1fr] ${
                  isHighlighted ? "bg-[#f8e7dd]/65" : "hover:bg-[#fbf6ef]"
                }`}
              >
                <div className="flex items-center gap-2 sm:block">
                  <div className="font-mono-tabular text-xs font-bold text-[#b85f43]">
                    {seg.timestampLabel}
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onPlayEvidence({
                        meetingTitle: meeting.title,
                        speaker: seg.speaker,
                        timestampSeconds: seg.timestampSeconds,
                        timestampLabel: seg.timestampLabel,
                        quote: seg.text,
                        audioUrl: meeting.audioUrl,
                      })
                    }
                    className="mt-1.5 inline-flex items-center gap-1 rounded-lg border border-[#efd2c3] bg-[#f8e7dd] px-2.5 py-1 text-[11px] font-bold text-[#b85f43] transition hover:bg-[#c96f50] hover:text-white"
                  >
                    <Play className="h-3 w-3" />
                    Play
                  </button>
                </div>

                <div>
                  <div className="text-xs font-bold text-[#302a27]">{seg.speaker}</div>
                  <div className="text-[10.5px] text-[#82766d]">{seg.speakerRole}</div>
                  <span className="mt-1 inline-block text-[10px] font-semibold text-[#9e5c44]">
                    {seg.language}
                  </span>
                </div>

                <div className="text-[13.5px] leading-relaxed text-[#453a34]">{seg.text}</div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 2. DECISIONS VIEW (REVERSALS + PROOF-OR-SILENCE)                           */
/* -------------------------------------------------------------------------- */
export function DecisionsView({
  meeting,
  onPlayEvidence,
}: {
  meeting: MeetingRecord;
  onPlayEvidence: PlayFn;
}) {
  const verifiedDecisions = meeting.decisions.filter(
    (d) => d.status === "final" && !d.needsReview
  );
  const lowConfidenceHeld = meeting.decisions.filter((d) => d.needsReview);

  return (
    <div className="page-enter">
      <div className="mb-1 text-[10px] font-extrabold uppercase tracking-[0.16em] text-[#a65d43]">
        Decision Log
      </div>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-serif-editorial text-3xl font-medium tracking-tight text-[#302a27]">
            Decisions
          </h1>
          <p className="mt-1 text-xs text-[#82766d]">
            Only the latest supported outcome is shown as the final decision. Overridden proposals
            stay linked as evidence history.
          </p>
        </div>
        <span className="pill-tag sage">Evidence required · Zero hallucination</span>
      </div>

      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#ebddbf] bg-[#f8eedb] px-4 py-3 text-xs text-[#7d5c2d]">
        <span>
          <strong>Reversal detection active:</strong> when a later statement overrides an earlier
          decision, only the final decision is shown and both moments remain clickable.
        </span>
        {meeting.suppressedNoEvidenceCount > 0 && (
          <span className="font-semibold text-[#8f4937]">
            {meeting.suppressedNoEvidenceCount} unverified claims blocked (no quote/timestamp)
          </span>
        )}
      </div>

      {lowConfidenceHeld.length > 0 && (
        <div className="mb-4 rounded-xl border border-[#e7d6e0] bg-[#f1e6ed] px-4 py-3 text-xs text-[#6f4b61]">
          {lowConfidenceHeld.length} low-confidence decision(s) are held in{" "}
          <strong>Evidence review</strong> until confirmed by a human reviewer.
        </div>
      )}

      <div className="editorial-card overflow-hidden">
        {verifiedDecisions.length === 0 ? (
          <div className="p-10 text-center text-xs text-[#82766d]">
            No verified final decisions with evidence were found in this meeting.
          </div>
        ) : (
          verifiedDecisions.map((dec) => (
            <div
              key={dec.id}
              className="border-b border-[#e9ded2] p-5 transition last:border-b-0 hover:bg-[#fbf6ef]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="pill-tag sage">
                    {dec.isReversal ? "Final decision (Reversed)" : "Verified decision"}
                  </span>
                  {dec.resolvedDate && (
                    <span className="pill-tag terracotta">
                      Resolved date: {dec.resolvedDate}
                    </span>
                  )}
                </div>
                <span className="pill-tag plum tabular-nums">
                  Confidence · {dec.confidence}%
                </span>
              </div>

              <h3 className="font-serif-editorial mt-3 text-xl font-medium text-[#302a27]">
                {dec.title}
              </h3>

              {dec.isReversal && dec.earlierProposal && (
                <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-[#e9ded2] bg-[#f9f3eb] px-3 py-2 text-xs text-[#6e6058]">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[#9c543b]">
                    <RotateCcw className="h-3.5 w-3.5" />
                    Superseded earlier proposal:
                  </span>
                  <span>
                    {dec.earlierProposal}
                    {dec.earlierTimestampLabel ? ` (${dec.earlierTimestampLabel})` : ""}
                  </span>
                </div>
              )}

              <div className="quote-rail my-3 text-[13.5px] leading-relaxed">
                “{dec.quote}”
              </div>

              <div className="flex flex-wrap items-center gap-3 text-xs text-[#82766d]">
                <span>
                  Speaker: <strong className="text-[#302a27]">{dec.speaker}</strong>
                </span>
                <span>·</span>
                <span className="font-mono-tabular font-semibold text-[#b85f43]">
                  {dec.timestampLabel}
                </span>
                {dec.relativeDatePhrase && (
                  <>
                    <span>·</span>
                    <span>
                      Phrase “{dec.relativeDatePhrase}” →{" "}
                      <strong className="text-[#302a27]">{dec.resolvedDate}</strong>
                    </span>
                  </>
                )}
              </div>

              <div className="mt-3.5 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    onPlayEvidence({
                      meetingTitle: meeting.title,
                      speaker: dec.speaker,
                      timestampSeconds: dec.timestampSeconds,
                      timestampLabel: dec.timestampLabel,
                      quote: dec.quote,
                      audioUrl: meeting.audioUrl,
                    })
                  }
                  className="editorial-btn text-xs"
                >
                  <Play className="h-3.5 w-3.5 text-[#b85f43]" />
                  {dec.isReversal ? "Play final evidence" : "Play evidence"}
                </button>

                {dec.isReversal &&
                  dec.earlierQuote &&
                  dec.earlierTimestampSeconds !== undefined && (
                    <button
                      type="button"
                      onClick={() =>
                        onPlayEvidence({
                          meetingTitle: meeting.title,
                          speaker: dec.earlierSpeaker || dec.speaker,
                          timestampSeconds: dec.earlierTimestampSeconds!,
                          timestampLabel: dec.earlierTimestampLabel || "00:00:00",
                          quote: dec.earlierQuote!,
                          audioUrl: meeting.audioUrl,
                        })
                      }
                      className="editorial-btn text-xs"
                    >
                      <RotateCcw className="h-3.5 w-3.5 text-[#82766d]" />
                      Play original proposal ({dec.earlierTimestampLabel})
                    </button>
                  )}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 3. ACTION ITEMS VIEW (DATE RESOLUTION + TASK DISPATCH)                     */
/* -------------------------------------------------------------------------- */
export function TasksView({
  meeting,
  onMarkDone,
  onPlayEvidence,
  onOpenDispatch,
}: {
  meeting: MeetingRecord;
  onMarkDone: (taskId: string) => void;
  onPlayEvidence: PlayFn;
  onOpenDispatch: () => void;
}) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");

  const visibleTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return meeting.actionItems.filter((item) => {
      if (item.needsReview) return false;
      const matchesQuery =
        !q ||
        item.task.toLowerCase().includes(q) ||
        item.owner.toLowerCase().includes(q) ||
        item.quote.toLowerCase().includes(q);
      const matchesStatus = !statusFilter || item.status === statusFilter;
      return matchesQuery && matchesStatus;
    });
  }, [meeting.actionItems, search, statusFilter]);

  function handleExportCsv() {
    const headers = ["Task", "Owner", "Spoken Deadline", "Resolved Date", "Status", "Timestamp", "Quote", "Confidence"];
    const rows = visibleTasks.map((t) => [
      t.task,
      t.owner,
      t.deadlinePhrase,
      t.deadlineDate,
      t.status,
      t.timestampLabel,
      t.quote,
      `${t.confidence}%`,
    ]);
    const csv = [headers, ...rows]
      .map((r) => r.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(","))
      .join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${meeting.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-tasks.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="page-enter">
      <div className="mb-1 text-[10px] font-extrabold uppercase tracking-[0.16em] text-[#a65d43]">
        Ownership & Follow-through
      </div>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-serif-editorial text-3xl font-medium tracking-tight text-[#302a27]">
            Action items
          </h1>
          <p className="mt-1 text-xs text-[#82766d]">
            Tasks with explicit owners, relative dates resolved against {meeting.meetingDate}, and
            verifiable audio proof.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={handleExportCsv} className="editorial-btn text-xs">
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
          <button type="button" onClick={onOpenDispatch} className="editorial-btn primary text-xs">
            <Send className="h-3.5 w-3.5" />
            Auto-send to owners
          </button>
        </div>
      </div>

      <div className="mb-4 flex flex-wrap gap-2.5">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search tasks or owners…"
          className="min-w-[220px] flex-1 rounded-xl border border-[#e5d8cc] bg-[#fffefb] px-3.5 py-2 text-xs text-[#302a27] sm:flex-none"
        />
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-xl border border-[#e5d8cc] bg-[#fffefb] px-3 py-2 text-xs text-[#302a27]"
        >
          <option value="">All statuses</option>
          <option value="Open">Open</option>
          <option value="In progress">In progress</option>
          <option value="Done">Done</option>
        </select>
      </div>

      <div className="editorial-card overflow-hidden">
        {visibleTasks.length === 0 ? (
          <div className="p-10 text-center text-xs text-[#82766d]">
            No verified action items match your filter.
          </div>
        ) : (
          visibleTasks.map((item) => (
            <div
              key={item.id}
              className="border-b border-[#e9ded2] p-5 transition last:border-b-0 hover:bg-[#fbf6ef]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span
                  className={`pill-tag ${
                    item.status === "Done"
                      ? "sage"
                      : item.status === "In progress"
                      ? "plum"
                      : "mustard"
                  }`}
                >
                  {item.status}
                </span>
                <span className="pill-tag neutral tabular-nums">
                  {item.confidence}% confidence
                </span>
              </div>

              <h3 className="mt-2.5 text-[15.5px] font-bold text-[#302a27]">{item.task}</h3>

              <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-[#82766d]">
                <span>
                  Owner: <strong className="text-[#302a27]">{item.owner}</strong>
                </span>
                <span>
                  Resolved due: <strong className="text-[#b85f43]">{item.deadlineDate}</strong>
                  {item.deadlinePhrase && item.deadlinePhrase !== item.deadlineDate && (
                    <span className="ml-1 text-[#82766d]">(from “{item.deadlinePhrase}”)</span>
                  )}
                </span>
                <span className="font-mono-tabular">
                  Source: <strong className="text-[#302a27]">{item.timestampLabel}</strong>
                </span>
              </div>

              <div className="quote-rail my-3 text-xs leading-relaxed">“{item.quote}”</div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    onPlayEvidence({
                      meetingTitle: meeting.title,
                      speaker: item.speaker,
                      timestampSeconds: item.timestampSeconds,
                      timestampLabel: item.timestampLabel,
                      quote: item.quote,
                      audioUrl: meeting.audioUrl,
                    })
                  }
                  className="editorial-btn text-xs"
                >
                  <Play className="h-3.5 w-3.5 text-[#b85f43]" />
                  Play evidence
                </button>
                {item.status !== "Done" && (
                  <button
                    type="button"
                    onClick={() => onMarkDone(item.id)}
                    className="editorial-btn text-xs"
                  >
                    <Check className="h-3.5 w-3.5 text-[#71866a]" />
                    Mark done
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 4. OPEN QUESTIONS VIEW                                                     */
/* -------------------------------------------------------------------------- */
export function QuestionsView({
  meeting,
  onToggleQuestion,
  onPlayEvidence,
}: {
  meeting: MeetingRecord;
  onToggleQuestion: (id: string) => void;
  onPlayEvidence: PlayFn;
}) {
  return (
    <div className="page-enter">
      <div className="mb-1 text-[10px] font-extrabold uppercase tracking-[0.16em] text-[#a65d43]">
        Unresolved Loops
      </div>
      <div className="mb-5">
        <h1 className="font-serif-editorial text-3xl font-medium tracking-tight text-[#302a27]">
          Open questions
        </h1>
        <p className="mt-1 text-xs text-[#82766d]">
          Topics raised in the conversation that were never conclusively answered — each backed by
          timestamped audio proof.
        </p>
      </div>

      <div className="editorial-card overflow-hidden">
        {meeting.openQuestions.length === 0 ? (
          <div className="p-10 text-center text-xs text-[#82766d]">
            No unresolved open questions in this meeting.
          </div>
        ) : (
          meeting.openQuestions.map((q) => (
            <div
              key={q.id}
              className="border-b border-[#e9ded2] p-5 transition last:border-b-0 hover:bg-[#fbf6ef]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className={`pill-tag ${q.status === "Resolved" ? "sage" : "mustard"}`}>
                  {q.status}
                </span>
                <span className="pill-tag neutral tabular-nums">{q.confidence}% confidence</span>
              </div>

              <h3 className="mt-2.5 text-[15.5px] font-bold text-[#302a27]">{q.question}</h3>
              {q.context && <p className="mt-1 text-xs text-[#82766d]">{q.context}</p>}

              <div className="quote-rail my-3 text-xs leading-relaxed">“{q.quote}”</div>

              <div className="text-xs text-[#82766d]">
                Raised by <strong className="text-[#302a27]">{q.speaker}</strong> ·{" "}
                <span className="font-mono-tabular text-[#b85f43]">{q.timestampLabel}</span>
              </div>

              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    onPlayEvidence({
                      meetingTitle: meeting.title,
                      speaker: q.speaker,
                      timestampSeconds: q.timestampSeconds,
                      timestampLabel: q.timestampLabel,
                      quote: q.quote,
                      audioUrl: meeting.audioUrl,
                    })
                  }
                  className="editorial-btn text-xs"
                >
                  <Play className="h-3.5 w-3.5 text-[#b85f43]" />
                  Play evidence
                </button>
                <button
                  type="button"
                  onClick={() => onToggleQuestion(q.id)}
                  className="editorial-btn text-xs"
                >
                  <Check className="h-3.5 w-3.5" />
                  {q.status === "Resolved" ? "Reopen question" : "Mark resolved"}
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 5. EVIDENCE REVIEW QUEUE (CONFIDENCE < 75%)                                */
/* -------------------------------------------------------------------------- */
export function ReviewQueueView({
  meeting,
  onConfirmReview,
  onRejectReview,
  onPlayEvidence,
}: {
  meeting: MeetingRecord;
  onConfirmReview: (item: ReviewItem) => void;
  onRejectReview: (item: ReviewItem) => void;
  onPlayEvidence: PlayFn;
}) {
  const pending = meeting.reviewQueue.filter(
    (r) => r.resolution !== "confirmed" && r.resolution !== "rejected"
  );
  const completed = meeting.reviewQueue.filter(
    (r) => r.resolution === "confirmed" || r.resolution === "rejected"
  );

  return (
    <div className="page-enter">
      <div className="mb-1 text-[10px] font-extrabold uppercase tracking-[0.16em] text-[#a65d43]">
        Human-in-the-loop Queue
      </div>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-serif-editorial text-3xl font-medium tracking-tight text-[#302a27]">
            Evidence review
          </h1>
          <p className="mt-1 text-xs text-[#82766d]">
            Low-confidence items (&lt; 75%) are held here until a human verifies the audio clip.
          </p>
        </div>
        <span className="pill-tag mustard tabular-nums">{pending.length} needs review</span>
      </div>

      <div className="mb-5 rounded-xl border border-[#ebddbf] bg-[#f8eedb] px-4 py-3 text-xs text-[#7d5c2d]">
        <strong>Proof-or-Silence rule:</strong> any extracted item lacking explicit consensus or
        high confidence is routed here instead of silently polluting verified decisions and tasks.
      </div>

      {pending.length === 0 ? (
        <div className="editorial-card p-10 text-center text-xs text-[#82766d]">
          All items in this meeting have been reviewed. No pending low-confidence claims remain.
        </div>
      ) : (
        <div className="space-y-4">
          {pending.map((item) => (
            <div
              key={item.id}
              className="rounded-2xl border border-[#e7d6e0] bg-[#f9f3f6] p-5 shadow-sm"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="pill-tag plum uppercase">{item.itemType}</span>
                  <strong className="text-sm font-bold text-[#302a27]">{item.title}</strong>
                </div>
                <span className="pill-tag mustard tabular-nums">
                  {item.confidence}% confidence
                </span>
              </div>

              <p className="mt-2 text-xs leading-relaxed text-[#6b5662]">{item.reason}</p>

              {(item.metaPrimary || item.metaSecondary) && (
                <div className="mt-2 flex flex-wrap gap-3 text-xs text-[#775f6d]">
                  {item.metaPrimary && <span>{item.metaPrimary}</span>}
                  {item.metaSecondary && <span>· {item.metaSecondary}</span>}
                </div>
              )}

              <div className="quote-rail my-3 bg-white/70 py-2 pr-3 text-xs">
                “{item.quote}”
              </div>

              <div className="text-xs text-[#82766d]">
                Source: <strong className="text-[#302a27]">{item.speaker}</strong> ·{" "}
                <span className="font-mono-tabular text-[#b85f43]">{item.timestampLabel}</span>
              </div>

              <div className="mt-4 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    onPlayEvidence({
                      meetingTitle: meeting.title,
                      speaker: item.speaker,
                      timestampSeconds: item.timestampSeconds,
                      timestampLabel: item.timestampLabel,
                      quote: item.quote,
                      audioUrl: meeting.audioUrl,
                    })
                  }
                  className="editorial-btn text-xs"
                >
                  <Play className="h-3.5 w-3.5 text-[#b85f43]" />
                  Listen to evidence
                </button>
                <button
                  type="button"
                  onClick={() => onConfirmReview(item)}
                  className="editorial-btn primary text-xs"
                >
                  <Check className="h-3.5 w-3.5" />
                  Confirm & promote
                </button>
                <button
                  type="button"
                  onClick={() => onRejectReview(item)}
                  className="editorial-btn text-xs text-[#9c4238]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Discard (No proof)
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {completed.length > 0 && (
        <div className="mt-6">
          <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-[#82766d]">
            Reviewed history ({completed.length})
          </h3>
          <div className="editorial-card divide-y divide-[#e9ded2]">
            {completed.map((item) => (
              <div key={item.id} className="flex items-center justify-between gap-3 px-4 py-3 text-xs">
                <div>
                  <span className="font-semibold text-[#302a27]">{item.title}</span>
                  <span className="ml-2 text-[#82766d]">({item.timestampLabel})</span>
                </div>
                <span
                  className={`pill-tag ${
                    item.resolution === "confirmed" ? "sage" : "terracotta"
                  }`}
                >
                  {item.resolution === "confirmed" ? "Promoted" : "Discarded"}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 6. CROSS-MEETING MEMORY & CONTRADICTION DETECTION                          */
/* -------------------------------------------------------------------------- */
export function CrossMemoryView({
  meetings,
  contradictions,
  onAddContradictions,
  onPlayEvidence,
}: {
  meetings: MeetingRecord[];
  contradictions: CrossMeetingContradiction[];
  onAddContradictions: (items: CrossMeetingContradiction[]) => void;
  onPlayEvidence: PlayFn;
}) {
  const [meetingAId, setMeetingAId] = useState(meetings[0]?.id || "");
  const [meetingBId, setMeetingBId] = useState(meetings[1]?.id || meetings[0]?.id || "");
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const meetingMap = useMemo(() => new Map(meetings.map((m) => [m.id, m])), [meetings]);

  async function handleRunComparison() {
    const mA = meetingMap.get(meetingAId);
    const mB = meetingMap.get(meetingBId);
    if (!mA || !mB || mA.id === mB.id) {
      setError("Select two different meetings to compare.");
      return;
    }
    setError(null);
    setChecking(true);
    try {
      const res = await fetch("/api/meetings/cross-check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currentMeeting: mB,
          priorMeetings: [mA],
        }),
      });
      const data = await parseJsonResponse<{ contradictions: CrossMeetingContradiction[] }>(res);
      onAddContradictions(data.contradictions || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to run cross-meeting comparison.");
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="page-enter">
      <div className="mb-1 text-[10px] font-extrabold uppercase tracking-[0.16em] text-[#a65d43]">
        Cross-Meeting Memory
      </div>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-serif-editorial text-3xl font-medium tracking-tight text-[#302a27]">
            Contradictions across calls
          </h1>
          <p className="mt-1 text-xs text-[#82766d]">
            Compares consecutive meetings to flag ownership changes, shifted deadlines, and
            contradicted commitments — proved from both calls.
          </p>
        </div>
        <span className="pill-tag terracotta">
          {contradictions.length} contradictions flagged
        </span>
      </div>

      {/* Live Gemini Cross-Check Toolbar */}
      <div className="editorial-card mb-6 p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[200px] flex-1">
            <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-[#82766d]">
              Earlier Meeting (Meeting 1)
            </label>
            <select
              value={meetingAId}
              onChange={(e) => setMeetingAId(e.target.value)}
              className="w-full rounded-xl border border-[#e5d8cc] bg-[#faf6f0] px-3 py-2 text-xs text-[#302a27]"
            >
              {meetings.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.title} ({m.meetingDate})
                </option>
              ))}
            </select>
          </div>

          <div className="hidden pb-2 text-[#a65d43] sm:block">
            <ArrowLeftRight className="h-4 w-4" />
          </div>

          <div className="min-w-[200px] flex-1">
            <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-[#82766d]">
              Later Meeting (Meeting 2)
            </label>
            <select
              value={meetingBId}
              onChange={(e) => setMeetingBId(e.target.value)}
              className="w-full rounded-xl border border-[#e5d8cc] bg-[#faf6f0] px-3 py-2 text-xs text-[#302a27]"
            >
              {meetings.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.title} ({m.meetingDate})
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            disabled={checking || meetings.length < 2}
            onClick={handleRunComparison}
            className="editorial-btn primary text-xs"
          >
            {checking ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Comparing…
              </>
            ) : (
              <>
                <GitCompare className="h-3.5 w-3.5" />
                Compare with Gemini
              </>
            )}
          </button>
        </div>

        {error && (
          <div className="mt-3 rounded-xl border border-[#e6c4bd] bg-[#fdf1ef] p-3 text-xs text-[#9c4238]">
            {error}
          </div>
        )}
      </div>

      {/* Flagged Contradictions */}
      <div className="space-y-4">
        {contradictions.length === 0 ? (
          <div className="editorial-card p-10 text-center text-xs text-[#82766d]">
            No contradictions detected between the selected meetings yet. Upload a second meeting or
            compare existing ones above.
          </div>
        ) : (
          contradictions.map((c) => {
            const m1 = meetingMap.get(c.meeting1Id);
            const m2 = meetingMap.get(c.meeting2Id);
            return (
              <div key={c.id} className="editorial-card p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="pill-tag terracotta">
                      <AlertTriangle className="mr-1 h-3 w-3" />
                      {c.category.replace(/_/g, " ")}
                    </span>
                    <span className="pill-tag mustard uppercase">{c.severity} impact</span>
                  </div>
                  <span className="pill-tag neutral tabular-nums">
                    {c.confidence}% confidence
                  </span>
                </div>

                <h3 className="font-serif-editorial mt-3 text-xl font-medium text-[#302a27]">
                  {c.summary}
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-[#6e6058]">{c.detail}</p>

                <div className="mt-4 grid gap-4 md:grid-cols-2">
                  {/* Meeting 1 Evidence */}
                  <div className="rounded-xl border border-[#e7dccf] bg-[#f9f4ec] p-4">
                    <div className="flex items-center justify-between text-[10px] font-extrabold uppercase tracking-wider text-[#82766d]">
                      <span>Meeting 1 · {c.meeting1Title}</span>
                      <span className="font-mono-tabular text-[#b85f43]">
                        {c.meeting1TimestampLabel}
                      </span>
                    </div>
                    <div className="quote-rail my-2.5 text-xs">“{c.meeting1Quote}”</div>
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold text-[#302a27]">
                        {c.meeting1Speaker}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          onPlayEvidence({
                            meetingTitle: c.meeting1Title,
                            speaker: c.meeting1Speaker,
                            timestampSeconds: c.meeting1TimestampSeconds,
                            timestampLabel: c.meeting1TimestampLabel,
                            quote: c.meeting1Quote,
                            audioUrl: m1?.audioUrl,
                          })
                        }
                        className="editorial-btn px-2.5 py-1 text-[11px]"
                      >
                        <Play className="h-3 w-3 text-[#b85f43]" />
                        Play M1 clip
                      </button>
                    </div>
                  </div>

                  {/* Meeting 2 Evidence */}
                  <div className="rounded-xl border border-[#efd2c3] bg-[#fdf4ee] p-4">
                    <div className="flex items-center justify-between text-[10px] font-extrabold uppercase tracking-wider text-[#a65d43]">
                      <span>Meeting 2 · {c.meeting2Title}</span>
                      <span className="font-mono-tabular text-[#b85f43]">
                        {c.meeting2TimestampLabel}
                      </span>
                    </div>
                    <div className="quote-rail my-2.5 text-xs">“{c.meeting2Quote}”</div>
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold text-[#302a27]">
                        {c.meeting2Speaker}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          onPlayEvidence({
                            meetingTitle: c.meeting2Title,
                            speaker: c.meeting2Speaker,
                            timestampSeconds: c.meeting2TimestampSeconds,
                            timestampLabel: c.meeting2TimestampLabel,
                            quote: c.meeting2Quote,
                            audioUrl: m2?.audioUrl,
                          })
                        }
                        className="editorial-btn px-2.5 py-1 text-[11px]"
                      >
                        <Play className="h-3 w-3 text-[#b85f43]" />
                        Play M2 clip
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Dispatch log summary if any */}
      <div className="mt-6 flex items-center gap-2.5 rounded-xl border border-[#e7dccf] bg-[#fffcf7] px-4 py-3 text-xs text-[#6e6058]">
        <ShieldAlert className="h-4 w-4 text-[#c96f50]" />
        <span>
          Every cross-meeting contradiction requires verbatim quotes and timestamps from both
          meetings.
        </span>
      </div>
    </div>
  );
}

export function DispatchHistoryStrip({ receipts }: { receipts: DispatchReceipt[] }) {
  if (receipts.length === 0) return null;
  return (
    <div className="mt-6 editorial-card p-5">
      <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#82766d]">
        Recent Owner Dispatches ({receipts.length})
      </h3>
      <div className="mt-3 divide-y divide-[#e9ded2]">
        {receipts.slice(0, 5).map((r) => (
          <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
            <div>
              <strong className="text-[#302a27]">{r.owner}</strong>{" "}
              <span className="text-[#82766d]">({r.recipient})</span> · {r.tasks.length} task(s)
            </div>
            <span className="pill-tag sage uppercase">{r.channel} sent</span>
          </div>
        ))}
      </div>
    </div>
  );
}
