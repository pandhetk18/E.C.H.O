import "dotenv/config";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import multer from "multer";
import { GoogleGenAI } from "@google/genai";
import type {
  ActionItem,
  CrossMeetingContradiction,
  DecisionItem,
  DispatchReceipt,
  LanguageTag,
  MeetingRecord,
  OpenQuestion,
  ReviewItem,
  TranscriptSegment,
} from "./src/types.ts";

const PORT = Number(process.env.PORT) || 3000;
const UPLOAD_DIR = "/tmp/ps1-uploads";
const CHUNK_DIR = "/tmp/ps1-chunks";
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
fs.mkdirSync(CHUNK_DIR, { recursive: true });

// Module-scope Gemini SDK clients (server-side only)
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: { "User-Agent": "aistudio-build" },
  },
});

const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: "v1beta",
  httpOptions: {
    headers: { "User-Agent": "aistudio-build" },
  },
});

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase() || ".mp3";
    const safeBase = path
      .basename(file.originalname, ext)
      .replace(/[^a-zA-Z0-9_-]/g, "_")
      .slice(0, 40);
    cb(null, `${Date.now()}_${safeBase}_${crypto.randomUUID().slice(0, 8)}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 220 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const okExt = [".mp3", ".wav", ".m4a", ".ogg", ".webm"].includes(ext);
    const okMime =
      file.mimetype.startsWith("audio/") || file.mimetype === "application/octet-stream";
    if (okExt || okMime) cb(null, true);
    else cb(new Error("Only MP3, WAV, M4A, OGG, or WEBM audio files are supported."));
  },
});

const chunkUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
});

function formatTimestamp(seconds: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function getDayName(isoDate: string): string {
  const d = new Date(`${isoDate}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return "Unknown day";
  return d.toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
}

function formatReadableDate(isoOrText: string): string {
  if (!isoOrText) return "Not stated";
  if (/^\d{4}-\d{2}-\d{2}$/.test(isoOrText.trim())) {
    const d = new Date(`${isoOrText.trim()}T12:00:00Z`);
    if (!Number.isNaN(d.getTime())) {
      return d.toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      });
    }
  }
  return isoOrText;
}

function getMimeType(filePath: string, fallbackMime?: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".wav") return "audio/wav";
  if (ext === ".mp3") return "audio/mp3";
  if (ext === ".m4a") return "audio/mp4";
  if (ext === ".ogg") return "audio/ogg";
  if (ext === ".webm") return "audio/webm";
  return fallbackMime || "audio/mpeg";
}

function safeParseModelJson(rawText: string | undefined): any {
  const trimmed = (rawText || "").trim();
  if (!trimmed) return {};
  const unfenced = trimmed
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  return JSON.parse(unfenced);
}

function parseGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();
  if (!process.env.GEMINI_API_KEY) {
    return {
      status: 400,
      message:
        "GEMINI_API_KEY is not configured. Please add your Gemini API key in the Settings > Secrets panel.",
    };
  }
  if (lower.includes("api_key_invalid") || lower.includes("permission_denied") || lower.includes("403")) {
    return {
      status: 403,
      message:
        "Gemini API key was rejected or lacks permission. Please verify GEMINI_API_KEY in Settings > Secrets.",
    };
  }
  if (lower.includes("resource_exhausted") || lower.includes("429")) {
    return {
      status: 429,
      message:
        "Gemini API rate limit or quota exceeded (429). Please retry shortly or check your billing quota in Settings > Secrets.",
    };
  }
  if (lower.includes("not_found") || lower.includes("404")) {
    return {
      status: 404,
      message: `Gemini model or endpoint not found: ${raw}`,
    };
  }
  return { status: 500, message: raw || "Unexpected Gemini API error" };
}

async function withRetry<T>(fn: () => Promise<T>, retries = 2): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i <= retries; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
      const isTransient = msg.includes("503") || msg.includes("unavailable") || msg.includes("timeout");
      if (!isTransient || i === retries) throw err;
      await new Promise((r) => setTimeout(r, 800 * Math.pow(2, i)));
    }
  }
  throw lastErr;
}

function buildExtractionSystemInstruction(meetingDate: string): string {
  const dayName = getDayName(meetingDate);
  return `You are Proof-or-Silence, a forensic meeting intelligence engine for English, Hindi, and Hinglish calls.

CRITICAL RULES (ZERO HALLUCINATION / PROOF-OR-SILENCE):
1. Return ONLY valid JSON (no markdown fences, no commentary).
2. Transcribe/segment accurately in the spoken language: English, Hindi, and Hinglish with speaker labels (e.g. "Riya Sharma", "Speaker 1").
3. EVERY decision, action item, and open question MUST cite an EXACT verbatim quote from the transcript AND its numeric timestampSeconds.
4. If an item does not have a verifiable verbatim quote and timestamp, DO NOT output it — increment suppressedCount instead.
5. REVERSAL DETECTION: When a later statement overrides an earlier decision, output ONLY the final decision with status: "final", isReversal: true, and populate earlierProposal, earlierQuote, earlierSpeaker, earlierTimestampSeconds.
6. RELATIVE DATE RESOLUTION: The meeting date is ${meetingDate} (${dayName}). Resolve ALL relative dates ("kal", "parso", "aaj", "Thursday tak", "next Friday", "agla Monday", "end of month", "the 22nd") into exact YYYY-MM-DD dates anchored to ${meetingDate}.
7. CONFIDENCE SCORING (0-100): Score < 75 when tentative, ambiguous, or missing explicit confirmation so it routes to human review.

EXACT JSON OUTPUT SHAPE:
{
  "speakers": ["Riya Sharma", "Arjun Mehta"],
  "languagesDetected": ["Hinglish", "English"],
  "estimatedDurationSeconds": 1800,
  "transcript": [
    { "timestampSeconds": 252, "speaker": "Riya Sharma", "speakerRole": "Speaker 1", "language": "Hinglish", "text": "verbatim line..." }
  ],
  "decisions": [
    {
      "title": "Launch moved to 22 December 2026",
      "status": "final",
      "isReversal": true,
      "earlierProposal": "Friday launch",
      "earlierQuote": "Let's aim for Friday...",
      "earlierSpeaker": "Riya Sharma",
      "earlierTimestampSeconds": 252,
      "quote": "Actually, let's move the launch to the 22nd.",
      "speaker": "Riya Sharma",
      "timestampSeconds": 1902,
      "relativeDatePhrase": "the 22nd",
      "resolvedDate": "2026-12-22",
      "confidence": 95,
      "uncertaintyReason": ""
    }
  ],
  "actionItems": [
    {
      "task": "Share onboarding screens",
      "owner": "Arjun Mehta",
      "deadlinePhrase": "Thursday tak",
      "deadlineDate": "2026-12-17",
      "status": "Open",
      "quote": "Revised screens Thursday tak share kar dunga.",
      "speaker": "Arjun Mehta",
      "timestampSeconds": 1450,
      "confidence": 92,
      "uncertaintyReason": ""
    }
  ],
  "openQuestions": [
    {
      "question": "Who owns event-tracking QA?",
      "context": "Needs QA before production",
      "quote": "Event tracking still needs QA.",
      "speaker": "Neha Kulkarni",
      "timestampSeconds": 686,
      "confidence": 88,
      "uncertaintyReason": ""
    }
  ],
  "suppressedCount": 0
}`;
}

function quoteExistsInTranscript(quote: string, transcript: TranscriptSegment[]): boolean {
  if (!quote || quote.trim().length < 4) return false;
  if (transcript.length === 0) return false;
  const norm = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
  const q = norm(quote);
  if (q.length < 4) return false;
  const full = norm(transcript.map((t) => t.text).join(" "));
  if (full.includes(q)) return true;
  const words = q.split(" ").filter((w) => w.length > 2);
  if (words.length === 0) return full.includes(q);
  const hits = words.filter((w) => full.includes(w)).length;
  return hits / words.length >= 0.45;
}

function sanitizeExtractionToMeeting(
  raw: any,
  opts: {
    title: string;
    meetingDate: string;
    audioUrl?: string;
    fileName?: string;
    fileSizeBytes?: number;
  }
): MeetingRecord {
  const transcript: TranscriptSegment[] = Array.isArray(raw.transcript)
    ? raw.transcript
        .filter((t: any) => t && typeof t.text === "string" && t.text.trim().length > 0)
        .map((t: any, idx: number) => {
          const ts = Math.max(0, Number(t.timestampSeconds) || 0);
          return {
            id: `seg-${idx + 1}`,
            timestampSeconds: ts,
            timestampLabel: formatTimestamp(ts),
            speaker: String(t.speaker || `Speaker ${(idx % 3) + 1}`).trim(),
            speakerRole: String(t.speakerRole || "Participant").trim(),
            language: (["English", "Hindi", "Hinglish"].includes(t.language)
              ? t.language
              : "Hinglish") as LanguageTag,
            text: String(t.text).trim(),
          };
        })
        .sort((a: TranscriptSegment, b: TranscriptSegment) => a.timestampSeconds - b.timestampSeconds)
    : [];

  let suppressedNoEvidenceCount = Number(raw.suppressedCount) || 0;
  const CONFIDENCE_THRESHOLD = 75;
  const reviewQueue: ReviewItem[] = [];

  const decisions: DecisionItem[] = [];
  if (Array.isArray(raw.decisions)) {
    for (let i = 0; i < raw.decisions.length; i++) {
      const d = raw.decisions[i];
      const quote = String(d?.quote || "").trim();
      const ts = Number(d?.timestampSeconds);
      if (!quote || !Number.isFinite(ts) || ts < 0 || !quoteExistsInTranscript(quote, transcript)) {
        suppressedNoEvidenceCount++;
        continue;
      }
      if (d.status === "superseded") {
        continue;
      }
      const conf = Math.min(100, Math.max(0, Math.round(Number(d.confidence) || 70)));
      const needsReview = conf < CONFIDENCE_THRESHOLD;
      const item: DecisionItem = {
        id: `dec-${decisions.length + 1}`,
        title: String(d.title || d.decision || "Untitled decision").trim(),
        status: "final",
        isReversal: Boolean(d.isReversal && d.earlierProposal),
        earlierProposal: d.earlierProposal ? String(d.earlierProposal).trim() : undefined,
        earlierQuote: d.earlierQuote ? String(d.earlierQuote).trim() : undefined,
        earlierSpeaker: d.earlierSpeaker ? String(d.earlierSpeaker).trim() : undefined,
        earlierTimestampSeconds:
          d.earlierTimestampSeconds !== undefined && Number.isFinite(Number(d.earlierTimestampSeconds))
            ? Number(d.earlierTimestampSeconds)
            : undefined,
        earlierTimestampLabel:
          d.earlierTimestampSeconds !== undefined && Number.isFinite(Number(d.earlierTimestampSeconds))
            ? formatTimestamp(Number(d.earlierTimestampSeconds))
            : undefined,
        quote,
        speaker: String(d.speaker || "Unknown speaker").trim(),
        timestampSeconds: ts,
        timestampLabel: formatTimestamp(ts),
        resolvedDate: d.resolvedDate ? formatReadableDate(String(d.resolvedDate)) : undefined,
        relativeDatePhrase: d.relativeDatePhrase ? String(d.relativeDatePhrase).trim() : undefined,
        confidence: conf,
        needsReview,
      };
      decisions.push(item);

      if (needsReview) {
        reviewQueue.push({
          id: `rev-dec-${item.id}`,
          itemType: "decision",
          title: item.title,
          reason:
            String(d.uncertaintyReason || "").trim() ||
            `Confidence is ${conf}% (below ${CONFIDENCE_THRESHOLD}% threshold) — verify speaker consensus before finalizing.`,
          quote: item.quote,
          speaker: item.speaker,
          timestampSeconds: item.timestampSeconds,
          timestampLabel: item.timestampLabel,
          confidence: conf,
          resolvedDate: item.resolvedDate,
          relativeDatePhrase: item.relativeDatePhrase,
          decisionRefId: item.id,
          resolution: "pending",
        });
      }
    }
  }

  const actionItems: ActionItem[] = [];
  if (Array.isArray(raw.actionItems)) {
    for (let i = 0; i < raw.actionItems.length; i++) {
      const a = raw.actionItems[i];
      const quote = String(a?.quote || "").trim();
      const ts = Number(a?.timestampSeconds);
      if (!quote || !Number.isFinite(ts) || ts < 0 || !quoteExistsInTranscript(quote, transcript)) {
        suppressedNoEvidenceCount++;
        continue;
      }
      const conf = Math.min(100, Math.max(0, Math.round(Number(a.confidence) || 70)));
      const owner = String(a.owner || a.assignee || "Unassigned").trim();
      const deadlineDate = formatReadableDate(String(a.deadlineDate || a.dueDate || "Not stated").trim());
      const needsReview = conf < CONFIDENCE_THRESHOLD || owner.toLowerCase() === "unassigned";
      const item: ActionItem = {
        id: `act-${actionItems.length + 1}`,
        task: String(a.task || a.title || "Untitled action").trim(),
        owner,
        deadlinePhrase: String(a.deadlinePhrase || a.dueDate || "Not stated").trim(),
        deadlineDate,
        status: a.status === "In progress" ? "In progress" : "Open",
        quote,
        speaker: String(a.speaker || owner).trim(),
        timestampSeconds: ts,
        timestampLabel: formatTimestamp(ts),
        confidence: conf,
        needsReview,
      };
      actionItems.push(item);

      if (needsReview) {
        reviewQueue.push({
          id: `rev-act-${item.id}`,
          itemType: "action",
          title: item.task,
          reason:
            String(a.uncertaintyReason || "").trim() ||
            (owner.toLowerCase() === "unassigned"
              ? "No explicit owner was named in the evidence quote — assign owner or keep unverified."
              : `Confidence is ${conf}% (below ${CONFIDENCE_THRESHOLD}% threshold).`),
          quote: item.quote,
          speaker: item.speaker,
          timestampSeconds: item.timestampSeconds,
          timestampLabel: item.timestampLabel,
          confidence: conf,
          metaPrimary: `Owner: ${item.owner}`,
          metaSecondary: `Due: ${item.deadlineDate}`,
          actionRefId: item.id,
          resolution: "pending",
        });
      }
    }
  }

  const openQuestions: OpenQuestion[] = [];
  if (Array.isArray(raw.openQuestions)) {
    for (let i = 0; i < raw.openQuestions.length; i++) {
      const q = raw.openQuestions[i];
      const quote = String(q?.quote || "").trim();
      const ts = Number(q?.timestampSeconds);
      if (!quote || !Number.isFinite(ts) || ts < 0 || !quoteExistsInTranscript(quote, transcript)) {
        suppressedNoEvidenceCount++;
        continue;
      }
      const conf = Math.min(100, Math.max(0, Math.round(Number(q.confidence) || 78)));
      const needsReview = conf < CONFIDENCE_THRESHOLD;
      const item: OpenQuestion = {
        id: `q-${openQuestions.length + 1}`,
        question: String(q.question || "Open question").trim(),
        context: String(q.context || "").trim(),
        status: "Unresolved",
        quote,
        speaker: String(q.speaker || "Unknown").trim(),
        timestampSeconds: ts,
        timestampLabel: formatTimestamp(ts),
        confidence: conf,
        needsReview,
      };
      openQuestions.push(item);
    }
  }

  const maxTs = transcript.reduce((m, t) => Math.max(m, t.timestampSeconds), 0);
  const estDuration = Math.max(maxTs, Number(raw.estimatedDurationSeconds) || 0);
  const mins = Math.max(1, Math.round(estDuration / 60));
  const uniqueSpeakers: string[] = Array.from(
    new Set(
      (Array.isArray(raw.speakers) && raw.speakers.length > 0
        ? raw.speakers.map((s: any) => String(s).trim())
        : transcript.map((t) => t.speaker)
      ).filter(Boolean)
    )
  );
  const languagesDetected: LanguageTag[] = Array.from(
    new Set(
      (Array.isArray(raw.languagesDetected) && raw.languagesDetected.length > 0
        ? raw.languagesDetected
        : transcript.map((t) => t.language)
      ).filter((l: string): l is LanguageTag => ["English", "Hindi", "Hinglish"].includes(l))
    )
  );

  return {
    id: `mtg-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`,
    title: opts.title,
    meetingDate: opts.meetingDate,
    durationLabel: `${mins} min`,
    durationSeconds: estDuration,
    speakers: uniqueSpeakers,
    languagesDetected: languagesDetected.length > 0 ? languagesDetected : ["Hinglish"],
    isDemo: false,
    audioUrl: opts.audioUrl,
    fileName: opts.fileName,
    fileSizeBytes: opts.fileSizeBytes,
    transcript,
    decisions,
    actionItems,
    openQuestions,
    reviewQueue,
    suppressedNoEvidenceCount,
    createdAt: new Date().toISOString(),
  };
}

function sliceWavChunks(
  filePath: string,
  chunkDurationSec = 480
): Array<{ data: string; offsetSec: number; mimeType: string }> {
  const buf = fs.readFileSync(filePath);
  if (buf.length < 44 || buf.toString("ascii", 0, 4) !== "RIFF") {
    return [];
  }
  const byteRate = buf.readUInt32LE(28) || 32000;
  const blockAlign = buf.readUInt16LE(32) || 2;
  const header = Buffer.from(buf.subarray(0, 44));
  const dataOffset = 44;
  const pcmLen = buf.length - dataOffset;
  let bytesPerChunk = Math.floor(byteRate * chunkDurationSec);
  bytesPerChunk = Math.min(bytesPerChunk, 12 * 1024 * 1024);
  bytesPerChunk -= bytesPerChunk % blockAlign;
  if (bytesPerChunk <= 0) bytesPerChunk = 10 * 1024 * 1024;

  const chunks: Array<{ data: string; offsetSec: number; mimeType: string }> = [];
  for (let offset = 0; offset < pcmLen; offset += bytesPerChunk) {
    const end = Math.min(pcmLen, offset + bytesPerChunk);
    const slice = buf.subarray(dataOffset + offset, dataOffset + end);
    const chunkHeader = Buffer.from(header);
    chunkHeader.writeUInt32LE(36 + slice.length, 4);
    chunkHeader.writeUInt32LE(slice.length, 40);
    const fullChunk = Buffer.concat([chunkHeader, slice]);
    chunks.push({
      data: fullChunk.toString("base64"),
      offsetSec: Math.round(offset / byteRate),
      mimeType: "audio/wav",
    });
  }
  return chunks;
}

async function transcribeAudioFile(
  filePath: string,
  mimeType: string,
  fileSizeBytes: number
): Promise<string> {
  const INLINE_LIMIT = 17 * 1024 * 1024;

  if (fileSizeBytes <= INLINE_LIMIT) {
    const base64 = fs.readFileSync(filePath).toString("base64");
    const tx = await withRetry(() =>
      audioAi.interactions.create({
        model: "gemini-3.5-transcribe",
        input: [
          {
            type: "audio",
            mime_type: mimeType,
            data: base64,
          },
          {
            type: "text",
            text: "Transcribe this entire meeting verbatim in English, Hindi, and Hinglish. Label each speaker turn and include [HH:MM:SS] timestamps whenever detectable.",
          },
        ],
        store: false,
      })
    );
    return tx.output_text?.trim() || "";
  }

  if (mimeType === "audio/wav") {
    const chunks = sliceWavChunks(filePath, 480);
    if (chunks.length > 0) {
      const partTexts: string[] = [];
      for (let i = 0; i < chunks.length; i++) {
        const ch = chunks[i];
        const tx = await withRetry(() =>
          audioAi.interactions.create({
            model: "gemini-3.5-transcribe",
            input: [
              { type: "audio", mime_type: ch.mimeType, data: ch.data },
              {
                type: "text",
                text: `Transcribe this meeting segment verbatim in English, Hindi, and Hinglish. This segment starts at offset ${formatTimestamp(ch.offsetSec)} (${ch.offsetSec} seconds into the meeting).`,
              },
            ],
            store: false,
          })
        );
        partTexts.push(
          `[Segment starting at ${formatTimestamp(ch.offsetSec)}]\n${tx.output_text || ""}`
        );
      }
      return partTexts.join("\n\n").trim();
    }
  }

  const fullBuf = fs.readFileSync(filePath);
  const CHUNK_BYTES = 10 * 1024 * 1024;
  const totalChunks = Math.ceil(fullBuf.length / CHUNK_BYTES);
  const estTotalSec = Math.round(fullBuf.length / 16000);
  const partTexts: string[] = [];
  for (let i = 0; i < totalChunks; i++) {
    const start = i * CHUNK_BYTES;
    const end = Math.min(fullBuf.length, start + CHUNK_BYTES);
    const offsetSec = Math.round((start / fullBuf.length) * estTotalSec);
    const chunkB64 = fullBuf.subarray(start, end).toString("base64");
    const tx = await withRetry(() =>
      audioAi.interactions.create({
        model: "gemini-3.5-transcribe",
        input: [
          { type: "audio", mime_type: mimeType, data: chunkB64 },
          {
            type: "text",
            text: `Transcribe this meeting segment verbatim in English, Hindi, and Hinglish. Segment starts near ${formatTimestamp(offsetSec)} (${offsetSec}s).`,
          },
        ],
        store: false,
      })
    );
    partTexts.push(
      `[Segment ${i + 1}/${totalChunks} near ${formatTimestamp(offsetSec)}]\n${tx.output_text || ""}`
    );
  }
  return partTexts.join("\n\n").trim();
}

async function runCrossMeetingAnalysis(
  currentMeeting: MeetingRecord,
  priorMeetings: MeetingRecord[]
): Promise<CrossMeetingContradiction[]> {
  if (priorMeetings.length === 0) return [];

  const summarizeMeeting = (m: MeetingRecord) => ({
    id: m.id,
    title: m.title,
    meetingDate: m.meetingDate,
    decisions: m.decisions.map((d) => ({
      title: d.title,
      quote: d.quote,
      speaker: d.speaker,
      timestampSeconds: d.timestampSeconds,
      resolvedDate: d.resolvedDate,
    })),
    actionItems: m.actionItems.map((a) => ({
      task: a.task,
      owner: a.owner,
      deadlineDate: a.deadlineDate,
      quote: a.quote,
      speaker: a.speaker,
      timestampSeconds: a.timestampSeconds,
    })),
    transcript: m.transcript.map((t) => ({
      timestampSeconds: t.timestampSeconds,
      speaker: t.speaker,
      text: t.text,
    })),
  });

  const prompt = `Compare the CURRENT meeting against the PRIOR meeting(s) and detect any contradictions:
- ownership_change (e.g. "In meeting 1 Riya owned the launch; in meeting 2 it is Arjun")
- deadline_shift
- decision_reversal
- scope_conflict

ONLY report contradictions backed by exact verbatim quotes and timestampSeconds from BOTH meetings.
Return JSON: { "contradictions": [ { "category": "ownership_change|deadline_shift|decision_reversal|scope_conflict", "severity": "high|medium", "summary": "...", "detail": "...", "meeting1Id": "...", "meeting1Title": "...", "meeting1Quote": "...", "meeting1Speaker": "...", "meeting1TimestampSeconds": 0, "meeting2Id": "...", "meeting2Title": "...", "meeting2Quote": "...", "meeting2Speaker": "...", "meeting2TimestampSeconds": 0, "confidence": 95 } ] }

PRIOR MEETINGS:
${JSON.stringify(priorMeetings.map(summarizeMeeting))}

CURRENT MEETING:
${JSON.stringify(summarizeMeeting(currentMeeting))}`;

  const interaction = await withRetry(() =>
    ai.interactions.create({
      model: "gemini-3.5-flash-lite",
      input: prompt,
      system_instruction:
        "You are a strict cross-meeting audit engine. Return ONLY valid JSON. Flag contradictions only when backed by exact verbatim quotes and timestamps from both meetings.",
      response_format: { type: "text", mime_type: "application/json" },
      store: false,
    })
  );

  const parsed = safeParseModelJson(interaction.output_text);
  const list = Array.isArray(parsed.contradictions) ? parsed.contradictions : [];
  return list
    .filter(
      (c: any) =>
        c &&
        String(c.meeting1Quote || "").trim().length > 0 &&
        String(c.meeting2Quote || "").trim().length > 0 &&
        Number.isFinite(Number(c.meeting1TimestampSeconds)) &&
        Number.isFinite(Number(c.meeting2TimestampSeconds))
    )
    .map((c: any, idx: number) => ({
      id: `cm-${Date.now()}-${idx + 1}`,
      category: c.category || "decision_reversal",
      severity: c.severity === "medium" ? "medium" : "high",
      summary: String(c.summary || "").trim(),
      detail: String(c.detail || "").trim(),
      meeting1Id: String(c.meeting1Id),
      meeting1Title: String(c.meeting1Title),
      meeting1Quote: String(c.meeting1Quote).trim(),
      meeting1Speaker: String(c.meeting1Speaker).trim(),
      meeting1TimestampSeconds: Number(c.meeting1TimestampSeconds),
      meeting1TimestampLabel: formatTimestamp(Number(c.meeting1TimestampSeconds)),
      meeting2Id: String(c.meeting2Id || currentMeeting.id),
      meeting2Title: String(c.meeting2Title || currentMeeting.title),
      meeting2Quote: String(c.meeting2Quote).trim(),
      meeting2Speaker: String(c.meeting2Speaker).trim(),
      meeting2TimestampSeconds: Number(c.meeting2TimestampSeconds),
      meeting2TimestampLabel: formatTimestamp(Number(c.meeting2TimestampSeconds)),
      confidence: Math.min(100, Math.max(0, Math.round(Number(c.confidence) || 85))),
    }));
}

async function analyzeTranscriptWithGemini(opts: {
  rawTranscriptText: string;
  title: string;
  meetingDate: string;
  audioUrl?: string;
  fileName?: string;
  fileSizeBytes?: number;
  priorMeetings: MeetingRecord[];
}): Promise<{ meeting: MeetingRecord; contradictions: CrossMeetingContradiction[] }> {
  const interaction = await withRetry(() =>
    ai.interactions.create({
      model: "gemini-3.5-flash-lite",
      input: `Meeting Title: ${opts.title}
Meeting Date: ${opts.meetingDate} (${getDayName(opts.meetingDate)})

Verbatim Transcript:
---
${opts.rawTranscriptText}
---

Extract speaker-labeled transcript segments (preserving English, Hindi, and Hinglish), final decisions (detecting reversals and linking earlier proposals), action items (resolving relative dates against ${opts.meetingDate}), and open questions. Every decision, action item, and open question MUST include quote, speaker, and timestampSeconds. Return strict JSON matching the schema in the system instruction.`,
      system_instruction: buildExtractionSystemInstruction(opts.meetingDate),
      response_format: { type: "text", mime_type: "application/json" },
      store: false,
    })
  );

  const extracted = safeParseModelJson(interaction.output_text);
  const meeting = sanitizeExtractionToMeeting(extracted, {
    title: opts.title,
    meetingDate: opts.meetingDate,
    audioUrl: opts.audioUrl,
    fileName: opts.fileName,
    fileSizeBytes: opts.fileSizeBytes,
  });

  // Fallback: if transcript segments came back empty despite rawTranscriptText, preserve the raw transcript as Segment 1
  if (meeting.transcript.length === 0 && opts.rawTranscriptText.trim().length > 0) {
    meeting.transcript = [
      {
        id: "seg-1",
        timestampSeconds: 0,
        timestampLabel: "00:00:00",
        speaker: "Speaker 1",
        speakerRole: "Participant",
        language: "Hinglish",
        text: opts.rawTranscriptText.trim(),
      },
    ];
    meeting.speakers = ["Speaker 1"];
  }

  let contradictions: CrossMeetingContradiction[] = [];
  if (opts.priorMeetings.length > 0) {
    contradictions = await runCrossMeetingAnalysis(meeting, opts.priorMeetings);
  }

  return { meeting, contradictions };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "25mb" }));

  // Serve uploaded audio files with range seeking support
  app.use("/api/uploads", express.static(UPLOAD_DIR));

  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    });
  });

  // Chunked upload endpoint for large >15MB MP3/WAV recordings (avoids proxy 32MB body limits)
  app.post("/api/meetings/upload-chunk", chunkUpload.single("chunk"), (req, res) => {
    const uploadId = String(req.body.uploadId || "").replace(/[^a-zA-Z0-9_-]/g, "");
    const chunkIndex = Number(req.body.chunkIndex);
    if (!uploadId || !Number.isInteger(chunkIndex) || chunkIndex < 0 || !req.file) {
      return res.status(400).json({ error: "Invalid upload chunk payload." });
    }
    const dir = path.join(CHUNK_DIR, uploadId);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `chunk_${String(chunkIndex).padStart(5, "0")}`), req.file.buffer);
    return res.json({ ok: true, chunkIndex });
  });

  // Finalize chunked upload & analyze
  app.post("/api/meetings/analyze-chunked", async (req, res) => {
    if (!process.env.GEMINI_API_KEY) {
      return res.status(400).json({
        error: "GEMINI_API_KEY is not configured. Please check Settings > Secrets.",
      });
    }
    const { uploadId, fileName, totalChunks, title, meetingDate, existingMeetings } = req.body || {};
    const safeId = String(uploadId || "").replace(/[^a-zA-Z0-9_-]/g, "");
    const count = Number(totalChunks);
    if (!safeId || !Number.isInteger(count) || count <= 0) {
      return res.status(400).json({ error: "Invalid chunk assembly request." });
    }

    const chunkDir = path.join(CHUNK_DIR, safeId);
    const ext = path.extname(String(fileName || ".mp3")).toLowerCase() || ".mp3";
    const finalName = `${Date.now()}_${safeId}${ext}`;
    const finalPath = path.join(UPLOAD_DIR, finalName);

    try {
      const writeStream = fs.createWriteStream(finalPath);
      for (let i = 0; i < count; i++) {
        const chunkPath = path.join(chunkDir, `chunk_${String(i).padStart(5, "0")}`);
        if (!fs.existsSync(chunkPath)) {
          writeStream.close();
          return res.status(400).json({ error: `Missing audio chunk ${i + 1} of ${count}.` });
        }
        writeStream.write(fs.readFileSync(chunkPath));
      }
      await new Promise<void>((resolve, reject) => {
        writeStream.on("finish", resolve);
        writeStream.on("error", reject);
        writeStream.end();
      });
      fs.rmSync(chunkDir, { recursive: true, force: true });

      const stat = fs.statSync(finalPath);
      const mimeType = getMimeType(finalPath);
      const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(String(meetingDate || ""))
        ? String(meetingDate)
        : new Date().toISOString().slice(0, 10);
      const safeTitle = String(title || fileName || "Uploaded Meeting").trim();
      const priorMeetings: MeetingRecord[] = Array.isArray(existingMeetings) ? existingMeetings : [];

      const rawTranscriptText = await transcribeAudioFile(finalPath, mimeType, stat.size);
      if (!rawTranscriptText) {
        return res.status(400).json({
          error:
            "No audible speech could be transcribed from this audio file. Please upload a recording with spoken dialogue.",
        });
      }

      const result = await analyzeTranscriptWithGemini({
        rawTranscriptText,
        title: safeTitle,
        meetingDate: safeDate,
        audioUrl: `/api/uploads/${finalName}`,
        fileName: String(fileName || finalName),
        fileSizeBytes: stat.size,
        priorMeetings,
      });

      return res.json(result);
    } catch (err) {
      const parsed = parseGeminiError(err);
      return res.status(parsed.status).json({ error: parsed.message });
    }
  });

  // Standard direct upload endpoint (<= 25MB MP3/WAV)
  app.post("/api/meetings/analyze-audio", upload.single("audio"), async (req, res) => {
    if (!process.env.GEMINI_API_KEY) {
      return res.status(400).json({
        error: "GEMINI_API_KEY is not configured. Please check Settings > Secrets.",
      });
    }
    if (!req.file) {
      return res.status(400).json({ error: "Please attach an MP3 or WAV meeting audio file." });
    }

    const filePath = req.file.path;
    const mimeType = getMimeType(filePath, req.file.mimetype);
    const title = String(
      req.body.title ||
        path.basename(req.file.originalname, path.extname(req.file.originalname)) ||
        "Uploaded Meeting"
    ).trim();
    const meetingDate = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body.meetingDate || ""))
      ? String(req.body.meetingDate)
      : new Date().toISOString().slice(0, 10);

    let priorMeetings: MeetingRecord[] = [];
    if (req.body.existingMeetings) {
      try {
        const parsed = JSON.parse(String(req.body.existingMeetings));
        if (Array.isArray(parsed)) priorMeetings = parsed;
      } catch {
        // Ignore optional comparison parse errors
      }
    }

    try {
      const rawTranscriptText = await transcribeAudioFile(filePath, mimeType, req.file.size);
      if (!rawTranscriptText) {
        return res.status(400).json({
          error:
            "No audible speech could be transcribed from this audio file. Please upload a recording with spoken English, Hindi, or Hinglish dialogue.",
        });
      }

      const result = await analyzeTranscriptWithGemini({
        rawTranscriptText,
        title,
        meetingDate,
        audioUrl: `/api/uploads/${req.file.filename}`,
        fileName: req.file.originalname,
        fileSizeBytes: req.file.size,
        priorMeetings,
      });

      return res.json(result);
    } catch (err) {
      const parsed = parseGeminiError(err);
      return res.status(parsed.status).json({ error: parsed.message });
    }
  });

  // Analyze pasted/raw Hinglish transcript text with Gemini
  app.post("/api/meetings/analyze-transcript", async (req, res) => {
    if (!process.env.GEMINI_API_KEY) {
      return res.status(400).json({
        error: "GEMINI_API_KEY is not configured. Please check Settings > Secrets.",
      });
    }

    const { title, meetingDate, rawTranscript, existingMeetings } = req.body || {};
    if (!rawTranscript || typeof rawTranscript !== "string" || rawTranscript.trim().length < 20) {
      return res.status(400).json({ error: "Please provide a meeting transcript to analyze." });
    }

    const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(String(meetingDate || ""))
      ? String(meetingDate)
      : new Date().toISOString().slice(0, 10);
    const safeTitle = String(title || "Meeting Analysis").trim();
    const priorMeetings: MeetingRecord[] = Array.isArray(existingMeetings) ? existingMeetings : [];

    try {
      const result = await analyzeTranscriptWithGemini({
        rawTranscriptText: rawTranscript.trim(),
        title: safeTitle,
        meetingDate: safeDate,
        priorMeetings,
      });
      return res.json(result);
    } catch (err) {
      const parsed = parseGeminiError(err);
      return res.status(parsed.status).json({ error: parsed.message });
    }
  });

  // Cross-meeting memory check
  app.post("/api/meetings/cross-check", async (req, res) => {
    if (!process.env.GEMINI_API_KEY) {
      return res.status(400).json({
        error: "GEMINI_API_KEY is not configured. Please check Settings > Secrets.",
      });
    }
    const { currentMeeting, priorMeetings } = req.body || {};
    if (!currentMeeting || !Array.isArray(priorMeetings) || priorMeetings.length === 0) {
      return res
        .status(400)
        .json({ error: "Provide at least two meetings to check cross-meeting memory." });
    }
    try {
      const contradictions = await runCrossMeetingAnalysis(currentMeeting, priorMeetings);
      return res.json({ contradictions });
    } catch (err) {
      const parsed = parseGeminiError(err);
      return res.status(parsed.status).json({ error: parsed.message });
    }
  });

  // Synthesize spoken audio evidence clip via Gemini TTS
  app.post("/api/tts-evidence", async (req, res) => {
    if (!process.env.GEMINI_API_KEY) {
      return res.status(400).json({
        error: "GEMINI_API_KEY is not configured. Please check Settings > Secrets.",
      });
    }
    const { text, speaker } = req.body || {};
    if (!text || typeof text !== "string") {
      return res.status(400).json({ error: "Quote text is required." });
    }
    const voiceMap: Record<string, string> = {
      "Riya Sharma": "Kore",
      "Arjun Mehta": "Puck",
      "Neha Kulkarni": "Zephyr",
      "Vikram Rao": "Fenrir",
    };
    const voice = voiceMap[String(speaker || "")] || "Kore";

    try {
      const interaction = await withRetry(() =>
        audioAi.interactions.create({
          model: "gemini-3.8-flash-lite-tts",
          input: [
            {
              type: "text",
              text: text.slice(0, 600),
              annotations: [
                {
                  type: "speech_metadata",
                  style: "Natural, conversational workplace meeting speaker",
                },
              ],
            },
          ],
          response_format: { type: "audio" },
          generation_config: {
            speech_config: [{ language: "en-IN", voice }],
          },
          store: false,
        })
      );

      const audioData = interaction.output_audio?.data;
      if (!audioData) {
        return res.status(502).json({ error: "No audio returned by TTS model." });
      }
      return res.json({
        mimeType: "audio/wav",
        base64: audioData,
      });
    } catch (err) {
      const parsed = parseGeminiError(err);
      return res.status(parsed.status).json({ error: parsed.message });
    }
  });

  // Auto-send owner tasks (Email / WhatsApp mock with evidence clip)
  app.post("/api/dispatch-tasks", (req, res) => {
    const { channel, owner, recipient, meetingId, meetingTitle, tasks } = req.body || {};
    if (!owner || !Array.isArray(tasks) || tasks.length === 0) {
      return res.status(400).json({ error: "Owner and at least one task are required." });
    }
    const safeChannel = channel === "whatsapp" ? "whatsapp" : "email";
    const lines = tasks.map(
      (t: any, idx: number) =>
        `${idx + 1}. ${t.task}\n   Deadline: ${t.deadlineDate}\n   Evidence [${t.timestampLabel}]: "${t.quote}"`
    );
    const messagePreview =
      safeChannel === "whatsapp"
        ? `*Proof-or-Silence Task Brief — ${meetingTitle}*\nHi ${owner}, here are your verified action items:\n\n${lines.join("\n\n")}\n\n_Tap any timestamp in your workspace to play the exact audio clip._`
        : `Subject: Verified Action Items — ${meetingTitle}\n\nHi ${owner},\n\nFollowing our ${meetingTitle} call, here are your evidence-verified action items:\n\n${lines.join("\n\n")}\n\nEach task includes its attached audio evidence timestamp.\n— Proof-or-Silence`;

    const receipt: DispatchReceipt = {
      id: `disp-${Date.now()}-${crypto.randomUUID().slice(0, 5)}`,
      channel: safeChannel,
      owner,
      recipient:
        recipient ||
        (safeChannel === "whatsapp"
          ? "+91 98••• ••210"
          : `${owner.toLowerCase().replace(/\s+/g, ".")}@team.local`),
      meetingId: String(meetingId || ""),
      meetingTitle: String(meetingTitle || "Meeting"),
      sentAt: new Date().toISOString(),
      messagePreview,
      tasks: tasks.map((t: any) => ({
        id: String(t.id),
        task: String(t.task),
        deadlineDate: String(t.deadlineDate),
        timestampLabel: String(t.timestampLabel),
        quote: String(t.quote),
      })),
    };
    return res.json({ receipt });
  });

  // Ensure unknown /api/* routes return JSON 404 (never HTML)
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "API endpoint not found." });
  });

  // Ensure ALL Express/Multer errors return JSON (never HTML <!DOCTYPE>)
  app.use(
    (
      err: any,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      const status = typeof err?.status === "number" ? err.status : 400;
      const message = err?.message || "Unexpected server error while processing request.";
      res.status(status).json({ error: message });
    }
  );

  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Proof-or-Silence server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
