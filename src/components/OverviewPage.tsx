import { useRef, useState } from "react";
import { ArrowUpRight, FileAudio, Loader2, Sparkles, Upload } from "lucide-react";
import type { CrossMeetingContradiction, MeetingRecord, WorkspacePage } from "../types";
import { SAMPLE_HINGLISH_TRANSCRIPT } from "../data/demoMeetings";
import { parseJsonResponse } from "../lib/api";

interface OverviewPageProps {
  meetings: MeetingRecord[];
  activeMeeting: MeetingRecord;
  contradictions: CrossMeetingContradiction[];
  onSelectMeeting: (id: string) => void;
  onNavigate: (page: WorkspacePage) => void;
  onMeetingAnalyzed: (meeting: MeetingRecord, contradictions: CrossMeetingContradiction[]) => void;
  onPlayEvidence: (item: {
    meetingTitle: string;
    speaker: string;
    timestampSeconds: number;
    timestampLabel: string;
    quote: string;
    audioUrl?: string;
  }) => void;
}

export function OverviewPage({
  meetings,
  activeMeeting,
  contradictions,
  onSelectMeeting,
  onNavigate,
  onMeetingAnalyzed,
  onPlayEvidence,
}: OverviewPageProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [meetingTitle, setMeetingTitle] = useState("");
  const [meetingDate, setMeetingDate] = useState("2026-12-16");
  const [inputMode, setInputMode] = useState<"audio" | "transcript">("audio");
  const [rawTranscript, setRawTranscript] = useState(SAMPLE_HINGLISH_TRANSCRIPT);
  const [analyzing, setAnalyzing] = useState(false);
  const [progressStep, setProgressStep] = useState("");
  const [error, setError] = useState<string | null>(null);

  const verifiedDecisions = activeMeeting.decisions.filter(
    (d) => d.status === "final" && !d.needsReview
  );
  const verifiedActions = activeMeeting.actionItems.filter((a) => !a.needsReview);
  const pendingReviewCount = activeMeeting.reviewQueue.filter(
    (r) => r.resolution !== "confirmed" && r.resolution !== "rejected"
  ).length;

  const leadDecision = verifiedDecisions[0] || activeMeeting.decisions[0];
  const leadAction = verifiedActions[0] || activeMeeting.actionItems[0];

  function handleFilePicked(file: File | undefined) {
    if (!file) return;
    const ext = file.name.split(".").pop()?.toLowerCase() || "";
    if (!["mp3", "wav", "m4a", "ogg", "webm"].includes(ext)) {
      setError("Please select an MP3, WAV, M4A, OGG, or WEBM audio recording.");
      return;
    }
    setError(null);
    setSelectedFile(file);
    if (!meetingTitle.trim()) {
      setMeetingTitle(file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " "));
    }
  }

  async function handleAnalyzeAudio() {
    if (!selectedFile) return;
    setError(null);
    setAnalyzing(true);
    const resolvedTitle = meetingTitle.trim() || selectedFile.name;

    try {
      const CHUNK_THRESHOLD = 12 * 1024 * 1024; // Upload in 8MB chunks above 12MB to bypass proxy body limits
      let data: { meeting: MeetingRecord; contradictions: CrossMeetingContradiction[] };

      if (selectedFile.size > CHUNK_THRESHOLD) {
        const CHUNK_SIZE = 8 * 1024 * 1024;
        const totalChunks = Math.ceil(selectedFile.size / CHUNK_SIZE);
        const uploadId = `up_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

        for (let i = 0; i < totalChunks; i++) {
          setProgressStep(`Uploading audio chunk ${i + 1} of ${totalChunks}…`);
          const start = i * CHUNK_SIZE;
          const end = Math.min(selectedFile.size, start + CHUNK_SIZE);
          const chunkForm = new FormData();
          chunkForm.append("uploadId", uploadId);
          chunkForm.append("chunkIndex", String(i));
          chunkForm.append("chunk", selectedFile.slice(start, end), `chunk_${i}`);
          const chunkRes = await fetch("/api/meetings/upload-chunk", {
            method: "POST",
            body: chunkForm,
          });
          await parseJsonResponse(chunkRes);
        }

        setProgressStep("Transcribing audio & extracting verified decisions…");
        const finRes = await fetch("/api/meetings/analyze-chunked", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            uploadId,
            fileName: selectedFile.name,
            totalChunks,
            title: resolvedTitle,
            meetingDate,
            existingMeetings: meetings,
          }),
        });
        data = await parseJsonResponse(finRes);
      } else {
        setProgressStep("Uploading audio & transcribing English / Hindi / Hinglish…");
        const form = new FormData();
        form.append("audio", selectedFile);
        form.append("title", resolvedTitle);
        form.append("meetingDate", meetingDate);
        form.append("existingMeetings", JSON.stringify(meetings));

        const res = await fetch("/api/meetings/analyze-audio", {
          method: "POST",
          body: form,
        });
        data = await parseJsonResponse(res);
      }

      onMeetingAnalyzed(data.meeting, data.contradictions || []);
      setSelectedFile(null);
      setMeetingTitle("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to analyze meeting audio.");
    } finally {
      setAnalyzing(false);
      setProgressStep("");
    }
  }

  async function handleAnalyzeTranscript() {
    if (rawTranscript.trim().length < 20) {
      setError("Please paste at least a few lines of Hinglish, Hindi, or English transcript.");
      return;
    }
    setError(null);
    setAnalyzing(true);
    setProgressStep("Extracting verified outcomes, resolving relative dates & checking reversals…");
    try {
      const res = await fetch("/api/meetings/analyze-transcript", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: meetingTitle.trim() || "Q1 Pricing Sync (Hinglish)",
          meetingDate,
          rawTranscript,
          existingMeetings: meetings,
        }),
      });
      const data = await parseJsonResponse<{
        meeting: MeetingRecord;
        contradictions: CrossMeetingContradiction[];
      }>(res);
      onMeetingAnalyzed(data.meeting, data.contradictions || []);
      setMeetingTitle("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to analyze transcript.");
    } finally {
      setAnalyzing(false);
      setProgressStep("");
    }
  }

  const formattedDateDisplay = (() => {
    const d = new Date(`${activeMeeting.meetingDate}T12:00:00Z`);
    if (Number.isNaN(d.getTime())) return activeMeeting.meetingDate;
    return d
      .toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })
      .toUpperCase();
  })();

  return (
    <div className="page-enter">
      {/* Editorial Masthead */}
      <div className="mb-7 flex flex-col justify-between gap-4 md:flex-row md:items-end">
        <div>
          <div className="mb-3 text-[10px] font-extrabold uppercase tracking-[0.18em] text-[#a65d43]">
            Workspace / Intelligence Brief
          </div>
          <h1 className="font-serif-editorial text-4xl font-medium leading-[0.99] tracking-[-0.04em] text-[#302a27] sm:text-5xl lg:text-[56px]">
            Make every meeting
            <br />
            <em className="font-normal italic text-[#c96f50]">count.</em>
          </h1>
          <p className="mt-3 max-w-lg text-[13.5px] leading-relaxed text-[#81746b]">
            The decisions, owners and open loops — grounded in what was actually said.
          </p>
        </div>

        <div className="pb-1 text-[10px] font-extrabold uppercase tracking-[0.14em] text-[#8b7c70]">
          <span className="mr-2 inline-block h-2 w-2 rounded-full bg-[#71866a] shadow-[0_0_0_4px_rgba(113,134,106,0.16)]" />
          Active Meeting <span className="mx-1.5 text-[#d2b9a5]">·</span> {formattedDateDisplay}
        </div>
      </div>

      {/* Split Editorial Hero */}
      <div className="dashhero">
        <div className="hero-main">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-[10px] font-extrabold uppercase tracking-[0.16em] text-[#9e5c44]">
              <span className="grid h-6 w-6 place-items-center rounded-full bg-[#c96f50] text-xs text-white">
                ✳
              </span>
              Start With The Source
            </div>

            <div className="inline-flex rounded-lg border border-[#dcc8b6] bg-[#fffcf7]/80 p-0.5 text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => setInputMode("audio")}
                className={`rounded-md px-2.5 py-1 transition ${
                  inputMode === "audio"
                    ? "bg-[#3d302b] text-white"
                    : "text-[#78685e] hover:text-[#302a27]"
                }`}
              >
                Audio Upload (MP3/WAV)
              </button>
              <button
                type="button"
                onClick={() => setInputMode("transcript")}
                className={`rounded-md px-2.5 py-1 transition ${
                  inputMode === "transcript"
                    ? "bg-[#3d302b] text-white"
                    : "text-[#78685e] hover:text-[#302a27]"
                }`}
              >
                Test Hinglish Transcript
              </button>
            </div>
          </div>

          <div className="my-5">
            <h2 className="font-serif-editorial text-3xl font-medium leading-[1.03] tracking-[-0.03em] text-[#382d28] sm:text-[38px]">
              One conversation.
              <br />
              <span className="italic text-[#b85f43]">Nothing lost.</span>
            </h2>
            <p className="mt-2.5 max-w-md text-xs leading-relaxed text-[#78685e]">
              Upload a meeting recording (English, Hindi, or Hinglish) and turn the discussion into
              a traceable record of verified decisions, resolved dates, and next steps.
            </p>
          </div>

          {inputMode === "audio" ? (
            <>
              <div
                role="button"
                tabIndex={0}
                onClick={() => fileInputRef.current?.click()}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") fileInputRef.current?.click();
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOver(false);
                  handleFilePicked(e.dataTransfer.files?.[0]);
                }}
                className={`premium-upload ${dragOver ? "drag" : ""}`}
              >
                <div className="grid h-10 w-10 flex-none place-items-center rounded-xl bg-[#f6e6dc] text-[#b85f43]">
                  {selectedFile ? <FileAudio className="h-5 w-5" /> : <Upload className="h-5 w-5" />}
                </div>
                <div className="min-w-0 flex-1">
                  <strong className="block truncate text-[13px] font-bold text-[#3b302a]">
                    {selectedFile ? selectedFile.name : "Drop your meeting audio"}
                  </strong>
                  <small className="block text-[11px] text-[#8b7b70]">
                    {selectedFile
                      ? `${(selectedFile.size / 1024 / 1024).toFixed(2)} MB ready · Set meeting date below and extract`
                      : "or browse files · MP3 or WAV (30+ min recordings supported)"}
                  </small>
                </div>
                <ArrowUpRight className="h-5 w-5 flex-none text-[#b85f43]" />
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept=".mp3,.wav,.m4a,.ogg,.webm,audio/*"
                className="hidden"
                onChange={(e) => handleFilePicked(e.target.files?.[0])}
              />

              {selectedFile && (
                <div className="mt-3 grid gap-2.5 rounded-xl border border-[#dfc9b6] bg-[#fffcf7] p-3.5 sm:grid-cols-[1fr_150px_auto]">
                  <input
                    type="text"
                    value={meetingTitle}
                    onChange={(e) => setMeetingTitle(e.target.value)}
                    placeholder="Meeting title (e.g. Sprint Review)"
                    className="rounded-lg border border-[#e5d8cc] bg-[#faf6f0] px-3 py-2 text-xs text-[#302a27]"
                  />
                  <input
                    type="date"
                    value={meetingDate}
                    onChange={(e) => setMeetingDate(e.target.value)}
                    title="Meeting date (used to resolve 'kal', 'next Friday', 'end of month')"
                    className="rounded-lg border border-[#e5d8cc] bg-[#faf6f0] px-2.5 py-2 font-mono-tabular text-xs text-[#302a27]"
                  />
                  <button
                    type="button"
                    disabled={analyzing}
                    onClick={handleAnalyzeAudio}
                    className="editorial-btn primary justify-center text-xs"
                  >
                    {analyzing ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Processing…
                      </>
                    ) : (
                      <>
                        <Sparkles className="h-3.5 w-3.5" />
                        Transcribe & Extract
                      </>
                    )}
                  </button>
                </div>
              )}
            </>
          ) : (
            <div className="rounded-xl border border-[#dfc9b6] bg-[#fffcf7] p-3.5">
              <div className="mb-2.5 grid gap-2 sm:grid-cols-[1fr_150px]">
                <input
                  type="text"
                  value={meetingTitle}
                  onChange={(e) => setMeetingTitle(e.target.value)}
                  placeholder="Meeting title (e.g. Q1 Pricing Sync)"
                  className="rounded-lg border border-[#e5d8cc] bg-[#faf6f0] px-3 py-1.5 text-xs text-[#302a27]"
                />
                <input
                  type="date"
                  value={meetingDate}
                  onChange={(e) => setMeetingDate(e.target.value)}
                  className="rounded-lg border border-[#e5d8cc] bg-[#faf6f0] px-2.5 py-1.5 font-mono-tabular text-xs text-[#302a27]"
                />
              </div>
              <textarea
                rows={4}
                value={rawTranscript}
                onChange={(e) => setRawTranscript(e.target.value)}
                className="w-full rounded-lg border border-[#e5d8cc] bg-[#faf6f0] p-2.5 font-mono-tabular text-[11px] leading-relaxed text-[#302a27]"
                placeholder="Paste timestamped Hinglish / Hindi / English transcript…"
              />
              <div className="mt-2.5 flex items-center justify-between gap-2">
                <span className="text-[11px] text-[#82766d]">
                  Resolves “kal”, “next Friday”, “end of month” against {meetingDate}
                </span>
                <button
                  type="button"
                  disabled={analyzing}
                  onClick={handleAnalyzeTranscript}
                  className="editorial-btn primary text-xs"
                >
                  {analyzing ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Analyzing…
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-3.5 w-3.5" />
                      Run Gemini Extraction
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

          {analyzing && progressStep && (
            <div className="mt-3">
              <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-[#9e5c44]">
                <span>{progressStep}</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#e6d6c7]">
                <div className="h-full w-2/3 animate-pulse rounded-full bg-[#c96f50]" />
              </div>
            </div>
          )}

          {error && (
            <div className="mt-3 rounded-xl border border-[#e6c4bd] bg-[#fdf1ef] px-3.5 py-2.5 text-xs text-[#9c4238]">
              {error}
            </div>
          )}

          <div className="mt-4 flex flex-wrap gap-4 text-[10px] font-semibold text-[#8a796d]">
            <span>◷ 30+ min audio supported</span>
            <span>◉ English · Hindi · Hinglish</span>
            <span>⌁ Evidence-linked output</span>
          </div>
        </div>

        {/* Dark Proof Standard Panel */}
        <div className="hero-aside">
          <div className="flex justify-between text-[9px] font-extrabold uppercase tracking-[0.16em] text-[#d3a58d]">
            <span>The Proof Standard</span>
            <span className="text-[#a58b7d]">01 / 03</span>
          </div>
          <div className="font-serif-editorial my-5 text-[25px] leading-[1.12] tracking-[-0.02em] text-[#fff7ef]">
            “If it wasn&apos;t said,
            <br />
            it doesn&apos;t exist.”
          </div>
          <div className="mb-3 h-px bg-[#f4e6da]/20" />
          <div className="flex items-center gap-3 border-b border-[#f4e6da]/10 py-2.5">
            <span className="font-serif-editorial text-base text-[#d28b6d]">01</span>
            <div className="flex flex-col">
              <b className="text-[11px] font-bold text-[#f7ede4]">Every claim has a source</b>
              <small className="text-[10px] text-[#b9a69a]">Exact quote + clickable timestamp</small>
            </div>
            <span className="ml-auto text-sm text-[#d28b6d]">↗</span>
          </div>
          <div className="flex items-center gap-3 border-b border-[#f4e6da]/10 py-2.5">
            <span className="font-serif-editorial text-base text-[#d28b6d]">02</span>
            <div className="flex flex-col">
              <b className="text-[11px] font-bold text-[#f7ede4]">Changes stay visible</b>
              <small className="text-[10px] text-[#b9a69a]">
                Earlier and final decisions linked
              </small>
            </div>
            <span className="ml-auto text-sm text-[#d28b6d]">↗</span>
          </div>
          <div className="flex items-center gap-3 py-2.5">
            <span className="font-serif-editorial text-base text-[#d28b6d]">03</span>
            <div className="flex flex-col">
              <b className="text-[11px] font-bold text-[#f7ede4]">No evidence, no extraction</b>
              <small className="text-[10px] text-[#b9a69a]">
                Low-confidence items route to review
              </small>
            </div>
            <span className="ml-auto text-sm text-[#d28b6d]">↗</span>
          </div>
          <div className="pointer-events-none mt-4 text-right text-[8px] font-black leading-[1.2] tracking-[0.16em] text-[#d5a58d]/70">
            PROOF
            <br />
            OVER
            <br />
            ASSUMPTION
          </div>
        </div>
      </div>

      {/* 5-Column Metric Ribbon */}
      <div className="metric-ribbon">
        <div className="metric-intro">
          <span className="text-[9px] font-extrabold uppercase tracking-[0.14em] text-[#9a7967]">
            Your Signal
          </span>
          <b className="font-serif-editorial text-lg font-medium leading-tight text-[#44342d]">
            Meeting
            <br />
            at a glance
          </b>
        </div>

        <button
          type="button"
          onClick={() => onNavigate("decisions")}
          className="metric-cell text-left transition hover:bg-[#faf4ec]"
        >
          <span className="flex items-center gap-1.5 text-[9px] font-extrabold uppercase tracking-[0.08em] text-[#88796f]">
            <i className="inline-block h-1.5 w-1.5 rounded-full bg-[#c96f50]" />
            Verified Decisions
          </span>
          <strong className="font-serif-editorial tabular-nums text-3xl font-medium text-[#3b302a]">
            {verifiedDecisions.length}
          </strong>
          <small className="text-[10px] text-[#9a8c81]">Final outcomes only</small>
        </button>

        <button
          type="button"
          onClick={() => onNavigate("tasks")}
          className="metric-cell text-left transition hover:bg-[#faf4ec]"
        >
          <span className="flex items-center gap-1.5 text-[9px] font-extrabold uppercase tracking-[0.08em] text-[#88796f]">
            <i className="inline-block h-1.5 w-1.5 rounded-full bg-[#b98535]" />
            Action Items
          </span>
          <strong className="font-serif-editorial tabular-nums text-3xl font-medium text-[#3b302a]">
            {verifiedActions.length}
          </strong>
          <small className="text-[10px] text-[#9a8c81]">With owners & real dates</small>
        </button>

        <button
          type="button"
          onClick={() => onNavigate("questions")}
          className="metric-cell text-left transition hover:bg-[#faf4ec]"
        >
          <span className="flex items-center gap-1.5 text-[9px] font-extrabold uppercase tracking-[0.08em] text-[#88796f]">
            <i className="inline-block h-1.5 w-1.5 rounded-full bg-[#71866a]" />
            Open Questions
          </span>
          <strong className="font-serif-editorial tabular-nums text-3xl font-medium text-[#3b302a]">
            {activeMeeting.openQuestions.length}
          </strong>
          <small className="text-[10px] text-[#9a8c81]">Still unresolved</small>
        </button>

        <button
          type="button"
          onClick={() => onNavigate("review")}
          className="metric-cell text-left transition hover:bg-[#faf4ec]"
        >
          <span className="flex items-center gap-1.5 text-[9px] font-extrabold uppercase tracking-[0.08em] text-[#88796f]">
            <i className="inline-block h-1.5 w-1.5 rounded-full bg-[#91677f]" />
            Needs Review
          </span>
          <strong className="font-serif-editorial tabular-nums text-3xl font-medium text-[#3b302a]">
            {pendingReviewCount}
          </strong>
          <small className="text-[10px] text-[#9a8c81]">Human check required</small>
        </button>
      </div>

      {/* Lower Two-Column Activity & Proof Points */}
      <div className="grid gap-7 lg:grid-cols-[1.05fr_0.95fr]">
        {/* Left: Recent Activity + Meeting Switcher */}
        <div>
          <div className="mb-3.5 flex items-center justify-between border-b border-[#dfd2c5] pb-3">
            <span className="text-[9.5px] font-black uppercase tracking-[0.15em] text-[#9b7865]">
              01 — Recent Activity
            </span>
            <button
              type="button"
              onClick={() => onNavigate("transcript")}
              className="text-xs font-bold text-[#b66449] hover:underline"
            >
              Open transcript ↗
            </button>
          </div>

          <div className="grid grid-cols-[135px_1fr] gap-5 py-2 sm:grid-cols-[150px_1fr]">
            <div className="meeting-art">
              <div className="art-orbit" />
              <div className="art-orbit orbit-two" />
              <div className="z-10 grid h-16 w-16 place-items-center rounded-full bg-[#45342d] font-serif-editorial text-2xl text-[#fff5e9] shadow-lg">
                PS<span className="text-[#d78c6c]">•</span>
              </div>
              <div className="absolute bottom-3 left-3 text-[8px] font-black uppercase leading-tight tracking-[0.15em] text-[#62483a]">
                Meeting
                <br />
                Record / {String(meetings.findIndex((m) => m.id === activeMeeting.id) + 1).padStart(3, "0")}
              </div>
            </div>

            <div className="py-1">
              <span className="pill-tag sage">
                {activeMeeting.isDemo ? "DEMO MEETING" : "VERIFIED RECORD"}
              </span>
              <h3 className="font-serif-editorial mt-3 text-2xl font-medium leading-[1.06] tracking-[-0.02em] text-[#392e29]">
                {activeMeeting.title}
              </h3>
              <p className="mt-2 text-xs text-[#8a7c71]">
                {activeMeeting.meetingDate} <span className="px-1 text-[#c18a6e]">·</span>{" "}
                {activeMeeting.durationLabel} <span className="px-1 text-[#c18a6e]">·</span>{" "}
                {activeMeeting.speakers.length} speakers{" "}
                <span className="px-1 text-[#c18a6e]">·</span>{" "}
                {activeMeeting.languagesDetected.join(" / ")}
              </p>

              {/* Waveform */}
              <div className="my-4 flex h-7 items-center gap-[3px] overflow-hidden">
                {Array.from({ length: 42 }).map((_, i) => {
                  const heights = [35, 72, 48, 92, 60, 42, 85, 55, 100, 44, 68, 30];
                  const h = heights[i % heights.length];
                  return (
                    <span
                      key={i}
                      style={{ height: `${h}%` }}
                      className="w-[3px] flex-none rounded-full bg-[#c77b5c]/80"
                    />
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => onNavigate("decisions")}
                className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[#b25f45] hover:underline"
              >
                Explore extracted outcomes <span className="text-sm">→</span>
              </button>
            </div>
          </div>

          {/* Meeting Switcher / Cross-Meeting Trigger */}
          <div className="mt-4 divide-y divide-[#e6d9cc] border-t border-[#e6d9cc]">
            {meetings.map((m, idx) => {
              const isCurrent = m.id === activeMeeting.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onSelectMeeting(m.id)}
                  className={`flex w-full items-center gap-3 py-3 text-left transition ${
                    isCurrent ? "bg-[#f8f1e8]/70 px-2 rounded-lg" : "hover:bg-[#f8f1e8]/40 px-2"
                  }`}
                >
                  <div className="grid h-8 w-8 flex-none place-items-center rounded-full border border-[#dccbbc] text-xs font-bold text-[#b56d4f]">
                    M{idx + 1}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-bold text-[#463830]">{m.title}</div>
                    <div className="text-[11px] text-[#96877b]">
                      {m.meetingDate} · {m.durationLabel} · {m.decisions.length} decisions
                    </div>
                  </div>
                  <span className={`pill-tag ${isCurrent ? "terracotta" : "neutral"}`}>
                    {isCurrent ? "ACTIVE" : "SWITCH"}
                  </span>
                </button>
              );
            })}

            {contradictions.length > 0 && (
              <button
                type="button"
                onClick={() => onNavigate("memory")}
                className="flex w-full items-center justify-between gap-3 py-3 px-2 text-left hover:bg-[#f8f1e8]/60"
              >
                <div>
                  <div className="text-xs font-bold text-[#9c4238]">
                    Cross-meeting contradictions detected ({contradictions.length})
                  </div>
                  <div className="text-[11px] text-[#82766d]">
                    {contradictions[0].summary}
                  </div>
                </div>
                <span className="pill-tag terracotta">VIEW MEMORY ↗</span>
              </button>
            )}
          </div>
        </div>

        {/* Right: Proof Points */}
        <div>
          <div className="mb-3.5 flex items-center justify-between border-b border-[#dfd2c5] pb-3">
            <span className="text-[9.5px] font-black uppercase tracking-[0.15em] text-[#9b7865]">
              02 — Proof Points
            </span>
            <button
              type="button"
              onClick={() => onNavigate("decisions")}
              className="text-xs font-bold text-[#b66449] hover:underline"
            >
              View all ↗
            </button>
          </div>

          {leadDecision ? (
            <div className="highlight-lead">
              <div className="flex items-center justify-between text-[9px] font-black uppercase tracking-[0.12em] text-[#9c6047]">
                <span>
                  {leadDecision.isReversal ? "Final Decision (Reversal)" : "Final Decision"}
                  <b className="ml-2 font-mono-tabular text-[#a58a7a]">
                    {leadDecision.timestampLabel}
                  </b>
                </span>
                <span className="pill-tag neutral">{leadDecision.confidence}% confidence</span>
              </div>

              <h3 className="font-serif-editorial mt-3 text-[25px] font-medium leading-[1.04] tracking-[-0.02em] text-[#44332b]">
                {leadDecision.title}
              </h3>

              {leadDecision.earlierProposal && (
                <p className="mt-2 text-xs text-[#816f63]">
                  Overrode earlier proposal: {leadDecision.earlierProposal} (
                  {leadDecision.earlierTimestampLabel})
                </p>
              )}

              <div className="quote-rail my-3.5 text-xs leading-relaxed">
                “{leadDecision.quote}”
              </div>

              <button
                type="button"
                onClick={() =>
                  onPlayEvidence({
                    meetingTitle: activeMeeting.title,
                    speaker: leadDecision.speaker,
                    timestampSeconds: leadDecision.timestampSeconds,
                    timestampLabel: leadDecision.timestampLabel,
                    quote: leadDecision.quote,
                    audioUrl: activeMeeting.audioUrl,
                  })
                }
                className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[#b25f45] hover:underline"
              >
                Listen to evidence ↗
              </button>
            </div>
          ) : (
            <div className="highlight-lead text-xs text-[#816f63]">
              No verified final decisions extracted for this meeting.
            </div>
          )}

          {leadAction && (
            <div className="flex items-center gap-3 border-b border-[#e5d9cd] py-3.5">
              <div className="grid h-8 w-8 flex-none place-items-center rounded-lg bg-[#f6e7d9] text-xs font-bold text-[#b86c4d]">
                ↗
              </div>
              <div className="min-w-0 flex-1">
                <div className="font-mono-tabular text-[9px] font-extrabold uppercase tracking-[0.1em] text-[#a17b61]">
                  Action Item · {leadAction.timestampLabel}
                </div>
                <div className="truncate text-xs font-bold text-[#45362e]">{leadAction.task}</div>
                <div className="text-[11px] text-[#95867b]">
                  {leadAction.owner} · Due {leadAction.deadlineDate}
                </div>
              </div>
              <button
                type="button"
                title="Play action item evidence"
                onClick={() =>
                  onPlayEvidence({
                    meetingTitle: activeMeeting.title,
                    speaker: leadAction.speaker,
                    timestampSeconds: leadAction.timestampSeconds,
                    timestampLabel: leadAction.timestampLabel,
                    quote: leadAction.quote,
                    audioUrl: activeMeeting.audioUrl,
                  })
                }
                className="grid h-8 w-8 flex-none place-items-center rounded-full bg-[#e7efe2] text-xs text-[#617a59] transition hover:bg-[#71866a] hover:text-white"
              >
                ▶
              </button>
            </div>
          )}

          <div className="mt-3.5 flex items-center gap-3 rounded-[3px_12px_3px_12px] bg-[#e9efe4] p-3.5 text-[#607458]">
            <span className="text-lg">✳</span>
            <p className="m-0 text-[11px] leading-relaxed text-[#6d7d65]">
              <b className="text-[#526a4b]">Evidence integrity</b>
              <br />
              Every surfaced item is tied to a moment in the conversation.{" "}
              {activeMeeting.suppressedNoEvidenceCount > 0 && (
                <span>
                  ({activeMeeting.suppressedNoEvidenceCount} unsupported claims without quotes were
                  suppressed.)
                </span>
              )}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
