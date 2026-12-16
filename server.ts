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

const PORT = 3000;
const UPLOAD_DIR = "/tmp/ps1-uploads";
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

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
  limits: { fileSize: 220 * 1024 * 1024 }, // Support 30-90+ minute MP3/WAV recordings
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const okExt = [".mp3", ".wav", ".m4a", ".ogg", ".webm"].includes(ext);
    const okMime =
      file.mimetype.startsWith("audio/") || file.mimetype === "application/octet-stream";
    if (okExt || okMime) cb(null, true);
    else cb(new Error("Only MP3, WAV, M4A, OGG, or WEBM audio files are supported."));
  },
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

const EXTRACTION_SCHEMA = {
  type: "object",
  properties: {
    speakers: {
      type: "array",
      items: { type: "string" },
      description: "List of speaker names/labels detected in the meeting.",
    },
    languagesDetected: {
      type: "array",
      items: { type: "string", enum: ["English", "Hindi", "Hinglish"] },
    },
    estimatedDurationSeconds: { type: "number" },
    transcript: {
      type: "array",
      items: {
        type: "object",
        properties: {
          timestampSeconds: { type: "number" },
          speaker: { type: "string" },
          speakerRole: { type: "string" },
          language: { type: "string", enum: ["English", "Hindi", "Hinglish"] },
          text: { type: "string" },
        },
        required: ["timestampSeconds", "speaker", "language", "text"],
      },
    },
    decisions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          status: { type: "string", enum: ["final", "superseded"] },
          isReversal: { type: "boolean" },
          earlierProposal: { type: "string" },
          earlierQuote: { type: "string" },
          earlierSpeaker: { type: "string" },
          earlierTimestampSeconds: { type: "number" },
          quote: { type: "string" },
          speaker: { type: "string" },
          timestampSeconds: { type: "number" },
          relativeDatePhrase: { type: "string" },
          resolvedDate: { type: "string", description: "YYYY-MM-DD or empty if no date mentioned" },
          confidence: { type: "number", description: "0 to 100" },
          uncertaintyReason: { type: "string" },
        },
        required: ["title", "status", "isReversal", "quote", "speaker", "timestampSeconds", "confidence"],
      },
    },
    actionItems: {
      type: "array",
      items: {
        type: "object",
        properties: {
          task: { type: "string" },
          owner: { type: "string" },
          deadlinePhrase: { type: "string" },
          deadlineDate: { type: "string", description: "YYYY-MM-DD or 'Not stated'" },
          status: { type: "string", enum: ["Open", "In progress"] },
          quote: { type: "string" },
          speaker: { type: "string" },
          timestampSeconds: { type: "number" },
          confidence: { type: "number", description: "0 to 100" },
          uncertaintyReason: { type: "string" },
        },
        required: ["task", "owner", "deadlinePhrase", "deadlineDate", "quote", "speaker", "timestampSeconds", "confidence"],
      },
    },
    openQuestions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          question: { type: "string" },
          context: { type: "string" },
          quote: { type: "string" },
          speaker: { type: "string" },
          timestampSeconds: { type: "number" },
          confidence: { type: "number", description: "0 to 100" },
          uncertaintyReason: { type: "string" },
        },
        required: ["question", "quote", "speaker", "timestampSeconds", "confidence"],
      },
    },
    suppressedCount: {
      type: "number",
      description: "Number of candidate points omitted because there was no verifiable quote or timestamp.",
    },
  },
  required: ["speakers", "languagesDetected", "transcript", "decisions", "actionItems", "openQuestions"],
};

const CROSS_MEETING_SCHEMA = {
  type: "object",
  properties: {
    contradictions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          category: {
            type: "string",
            enum: ["ownership_change", "deadline_shift", "decision_reversal", "scope_conflict"],
          },
          severity: { type: "string", enum: ["high", "medium"] },
          summary: { type: "string" },
          detail: { type: "string" },
          meeting1Id: { type: "string" },
          meeting1Title: { type: "string" },
          meeting1Quote: { type: "string" },
          meeting1Speaker: { type: "string" },
          meeting1TimestampSeconds: { type: "number" },
          meeting2Id: { type: "string" },
          meeting2Title: { type: "string" },
          meeting2Quote: { type: "string" },
          meeting2Speaker: { type: "string" },
          meeting2TimestampSeconds: { type: "number" },
          confidence: { type: "number" },
        },
        required: [
          "category",
          "severity",
          "summary",
          "detail",
          "meeting1Id",
          "meeting1Title",
          "meeting1Quote",
          "meeting1Speaker",
          "meeting1TimestampSeconds",
          "meeting2Id",
          "meeting2Title",
          "meeting2Quote",
          "meeting2Speaker",
          "meeting2TimestampSeconds",
          "confidence",
        ],
      },
    },
  },
  required: ["contradictions"],
};

function buildExtractionSystemInstruction(meetingDate: string): string {
  const dayName = getDayName(meetingDate);
  return `You are Proof-or-Silence, a forensic meeting intelligence engine for English, Hindi, and Hinglish calls.

CRITICAL RULES (ZERO HALLUCINATION / PROOF-OR-SILENCE):
1. Transcribe accurately in the spoken language: English, Hindi, and Romanized Hinglish (or Devanagari if spoken clearly in Hindi) with speaker labels (e.g., "Riya Sharma", "Arjun Mehta", or "Speaker 1", "Speaker 2"). Handle overlapping speakers faithfully.
2. EVERY decision, action item, and open question MUST cite an EXACT verbatim quote from the transcript AND its exact timestampSeconds.
3. If an item does not have a verifiable verbatim quote and timestamp, DO NOT output it in decisions, actionItems, or openQuestions — instead omit it and increment suppressedCount.
4. REVERSAL DETECTION:
   - Meetings often start with one proposal (e.g. "Let's launch Friday") and override it later (e.g. "Actually, let's move the launch to the 22nd").
   - Mark ONLY the final prevailing outcome as status: "final" with isReversal: true, and populate earlierProposal, earlierQuote, earlierSpeaker, earlierTimestampSeconds linking back to the overridden proposal!
   - Do NOT present the overridden earlier proposal as an active final decision.
5. RELATIVE DATE RESOLUTION:
   - The meeting date is ${meetingDate} (${dayName}).
   - Resolve ALL relative date expressions ("kal", "parso", "aaj", "Thursday tak", "next Friday", "agla Monday", "end of month", "the 22nd") into exact YYYY-MM-DD calendar dates anchored to ${meetingDate}.
   - Preserve the original spoken phrase in relativeDatePhrase / deadlinePhrase. If no deadline was stated, set deadlineDate to "Not stated" and deadlinePhrase to "Not stated".
6. CONFIDENCE SCORING (0-100):
   - Score 85-100 only when speaker agreement, owner, and commitment are unambiguous.
   - Score 45-74 when commitment is tentative, someone asks "Everyone okay?" without clear confirmation, speakers talk over each other, or owner is ambiguous. (Items < 75 automatically route to human review.)`;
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
  // Allow partial overlap (>= 50% of words in quote) for slight punctuation/transcription variance
  const words = q.split(" ").filter((w) => w.length > 2);
  if (words.length === 0) return full.includes(q);
  const hits = words.filter((w) => full.includes(w)).length;
  return hits / words.length >= 0.5;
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
            speakerRole: String(t.speakerRole || `Participant`).trim(),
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
        // Superseded decisions are only attached as reversal history on final decisions, never shown standalone.
        continue;
      }
      const conf = Math.min(100, Math.max(0, Math.round(Number(d.confidence) || 70)));
      const needsReview = conf < CONFIDENCE_THRESHOLD;
      const item: DecisionItem = {
        id: `dec-${decisions.length + 1}`,
        title: String(d.title || "Untitled decision").trim(),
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
      const owner = String(a.owner || "Unassigned").trim();
      const deadlineDate = formatReadableDate(String(a.deadlineDate || "Not stated").trim());
      const needsReview = conf < CONFIDENCE_THRESHOLD || owner.toLowerCase() === "unassigned";
      const item: ActionItem = {
        id: `act-${actionItems.length + 1}`,
        task: String(a.task || "Untitled action").trim(),
        owner,
        deadlinePhrase: String(a.deadlinePhrase || "Not stated").trim(),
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

function sliceWavChunks(filePath: string, chunkDurationSec = 600): Array<{ data: string; offsetSec: number; mimeType: string }> {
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
): Promise<{ rawTranscriptText: string; inlineAudioBase64?: string }> {
  const INLINE_LIMIT = 17 * 1024 * 1024; // 17 MB safe inline payload

  if (fileSizeBytes <= INLINE_LIMIT) {
    const base64 = fs.readFileSync(filePath).toString("base64");
    try {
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
              text: "Transcribe this entire meeting verbatim in English, Hindi, and Hinglish. Preserve speaker turns and approximate [HH:MM:SS] timestamps whenever detectable.",
            },
          ],
          store: false,
        })
      );
      return {
        rawTranscriptText: tx.output_text?.trim() || "",
        inlineAudioBase64: base64,
      };
    } catch (err) {
      // If gemini-3.5-transcribe fails on container codec, let gemini-4-hydrogen handle audio directly
      const parsed = parseGeminiError(err);
      if (parsed.status === 400 || parsed.status === 403 || parsed.status === 429) {
        throw err;
      }
      return { rawTranscriptText: "", inlineAudioBase64: base64 };
    }
  }

  // Large file (> 17 MB, e.g. 30–60+ min recording)
  // First try WAV deterministic chunking if WAV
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
                text: `Transcribe this meeting segment verbatim in English, Hindi, and Hinglish. Note: this segment starts at offset ${formatTimestamp(ch.offsetSec)} (${ch.offsetSec} seconds into the meeting). Add ${ch.offsetSec}s to segment timestamps.`,
              },
            ],
            store: false,
          })
        );
        partTexts.push(`[Segment starting at ${formatTimestamp(ch.offsetSec)}]\n${tx.output_text || ""}`);
      }
      return { rawTranscriptText: partTexts.join("\n\n") };
    }
  }

  // For large MP3/M4A (> 17 MB), slice into ~10MB chunks with estimated duration offsets, or upload via Files API
  const fullBuf = fs.readFileSync(filePath);
  const CHUNK_BYTES = 10 * 1024 * 1024;
  const totalChunks = Math.ceil(fullBuf.length / CHUNK_BYTES);
  // Rough MP3 bitrate estimate (~128kbps = 16KB/s) when duration metadata isn't parsed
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
    partTexts.push(`[Segment ${i + 1}/${totalChunks} near ${formatTimestamp(offsetSec)}]\n${tx.output_text || ""}`);
  }
  return { rawTranscriptText: partTexts.join("\n\n") };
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

  const prompt = `Compare the NEW meeting against the PRIOR meeting(s) and detect any concrete contradictions across meetings:
- Ownership changes (e.g., "In meeting 1 Riya owned the launch; in meeting 2 it is Arjun")
- Deadline shifts across meetings
- Decision reversals across meetings
- Scope conflicts

ONLY report contradictions supported by exact verbatim quotes and timestampSeconds from BOTH meetings. If there are no contradictions, return an empty array.

PRIOR MEETINGS:
${JSON.stringify(priorMeetings.map(summarizeMeeting), null, 2)}

CURRENT MEETING:
${JSON.stringify(summarizeMeeting(currentMeeting), null, 2)}`;

  const interaction = await withRetry(() =>
    ai.interactions.create({
      model: "gemini-4-hydrogen",
      input: prompt,
      system_instruction:
        "You are a strict cross-meeting audit engine. Flag contradictions only when backed by exact verbatim quotes and timestamps from both Meeting 1 and Meeting 2.",
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: CROSS_MEETING_SCHEMA,
      },
      store: false,
    })
  );

  const parsed = JSON.parse(interaction.output_text?.trim() || '{"contradictions":[]}');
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

  // Upload MP3/WAV -> Transcribe (English/Hindi/Hinglish) -> Extract with Proof-or-Silence + Reversals + Date Resolution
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
    const title = String(req.body.title || path.basename(req.file.originalname, path.extname(req.file.originalname)) || "Uploaded Meeting").trim();
    const meetingDate = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body.meetingDate || ""))
      ? String(req.body.meetingDate)
      : new Date().toISOString().slice(0, 10);

    let priorMeetings: MeetingRecord[] = [];
    if (req.body.existingMeetings) {
      try {
        const parsed = JSON.parse(String(req.body.existingMeetings));
        if (Array.isArray(parsed)) priorMeetings = parsed;
      } catch {
        // Ignore malformed optional comparison payload
      }
    }

    try {
      const { rawTranscriptText, inlineAudioBase64 } = await transcribeAudioFile(
        filePath,
        mimeType,
        req.file.size
      );

      const extractionPrompt = `Meeting Title: ${title}
Meeting Date: ${meetingDate} (${getDayName(meetingDate)})

${
  rawTranscriptText
    ? `Here is the verbatim transcription from the audio recording:\n---\n${rawTranscriptText}\n---\n\nAnalyze the audio and transcription to produce the speaker-labeled transcript segments, decisions (detecting any reversals where a later statement overrides an earlier one), action items (with owners and relative dates resolved against ${meetingDate}), and open questions.`
    : `Listen carefully to the attached audio recording and produce the speaker-labeled transcript segments in English/Hindi/Hinglish, decisions (detecting any reversals), action items (with owners and relative dates resolved against ${meetingDate}), and open questions.`
}`;

      const inputBlocks: any[] = [];
      if (inlineAudioBase64) {
        inputBlocks.push({
          type: "audio",
          mime_type: mimeType,
          data: inlineAudioBase64,
        });
      }
      inputBlocks.push({ type: "text", text: extractionPrompt });

      const interaction = await withRetry(() =>
        ai.interactions.create({
          model: "gemini-4-hydrogen",
          input: inputBlocks,
          system_instruction: buildExtractionSystemInstruction(meetingDate),
          response_format: {
            type: "text",
            mime_type: "application/json",
            schema: EXTRACTION_SCHEMA,
          },
          store: false,
        })
      );

      const extracted = JSON.parse(interaction.output_text?.trim() || "{}");
      const meeting = sanitizeExtractionToMeeting(extracted, {
        title,
        meetingDate,
        audioUrl: `/api/uploads/${req.file.filename}`,
        fileName: req.file.originalname,
        fileSizeBytes: req.file.size,
      });

      let contradictions: CrossMeetingContradiction[] = [];
      if (priorMeetings.length > 0) {
        contradictions = await runCrossMeetingAnalysis(meeting, priorMeetings);
      }

      return res.json({ meeting, contradictions });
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

    try {
      const interaction = await withRetry(() =>
        ai.interactions.create({
          model: "gemini-4-hydrogen",
          input: `Meeting Title: ${safeTitle}
Meeting Date: ${safeDate} (${getDayName(safeDate)})

Raw Transcript:
---
${rawTranscript.trim()}
---

Extract speaker-labeled transcript segments, decisions (with reversal detection), action items (resolving relative dates against ${safeDate}), and open questions. Every extracted item MUST include its verbatim quote and timestampSeconds.`,
          system_instruction: buildExtractionSystemInstruction(safeDate),
          response_format: {
            type: "text",
            mime_type: "application/json",
            schema: EXTRACTION_SCHEMA,
          },
          store: false,
        })
      );

      const extracted = JSON.parse(interaction.output_text?.trim() || "{}");
      const meeting = sanitizeExtractionToMeeting(extracted, {
        title: safeTitle,
        meetingDate: safeDate,
      });

      const priorMeetings: MeetingRecord[] = Array.isArray(existingMeetings) ? existingMeetings : [];
      let contradictions: CrossMeetingContradiction[] = [];
      if (priorMeetings.length > 0) {
        contradictions = await runCrossMeetingAnalysis(meeting, priorMeetings);
      }

      return res.json({ meeting, contradictions });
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
      return res.status(400).json({ error: "Provide at least two meetings to check cross-meeting memory." });
    }
    try {
      const contradictions = await runCrossMeetingAnalysis(currentMeeting, priorMeetings);
      return res.json({ contradictions });
    } catch (err) {
      const parsed = parseGeminiError(err);
      return res.status(parsed.status).json({ error: parsed.message });
    }
  });

  // Synthesize spoken audio evidence clip for demo/text-only meetings via Gemini TTS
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
      recipient: recipient || (safeChannel === "whatsapp" ? "+91 98••• ••210" : `${owner.toLowerCase().replace(/\s+/g, ".")}@team.local`),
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
    app.get("/{*path}", (_req, res) => {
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
