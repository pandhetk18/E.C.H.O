import { useEffect, useRef, useState } from "react";
import { Play, Volume2, X, Loader2, ExternalLink } from "lucide-react";

export interface EvidencePlaybackTarget {
  meetingTitle: string;
  speaker: string;
  timestampSeconds: number;
  timestampLabel: string;
  quote: string;
  audioUrl?: string;
}

interface AudioEvidenceModalProps {
  target: EvidencePlaybackTarget | null;
  onClose: () => void;
  onJumpToTranscript?: (timestampSeconds: number) => void;
}

const ttsCache = new Map<string, string>();

export function AudioEvidenceModal({
  target,
  onClose,
  onJumpToTranscript,
}: AudioEvidenceModalProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [srcUrl, setSrcUrl] = useState<string>("");
  const [loadingTts, setLoadingTts] = useState(false);
  const [ttsError, setTtsError] = useState<string | null>(null);
  const [sourceMode, setSourceMode] = useState<"recording" | "tts" | null>(null);

  useEffect(() => {
    if (!target) {
      setSrcUrl("");
      setTtsError(null);
      setSourceMode(null);
      return;
    }

    let cancelled = false;

    async function prepareAudio() {
      if (!target) return;
      setTtsError(null);

      if (target.audioUrl) {
        setSourceMode("recording");
        setSrcUrl(target.audioUrl);
        return;
      }

      // No uploaded recording file on demo/text meetings: synthesize real spoken evidence via Gemini TTS
      const cacheKey = `${target.speaker}::${target.quote}`;
      const cached = ttsCache.get(cacheKey);
      if (cached) {
        setSourceMode("tts");
        setSrcUrl(cached);
        return;
      }

      setSourceMode("tts");
      setSrcUrl("");
      setLoadingTts(true);
      try {
        const res = await fetch("/api/tts-evidence", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text: target.quote,
            speaker: target.speaker,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || "Unable to synthesize spoken evidence.");
        }
        if (cancelled) return;
        const dataUri = `data:${data.mimeType || "audio/wav"};base64,${data.base64}`;
        ttsCache.set(cacheKey, dataUri);
        setSrcUrl(dataUri);
      } catch (err) {
        if (!cancelled) {
          setTtsError(err instanceof Error ? err.message : "Failed to load audio evidence.");
        }
      } finally {
        if (!cancelled) setLoadingTts(false);
      }
    }

    prepareAudio();
    return () => {
      cancelled = true;
    };
  }, [target]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el || !srcUrl || !target) return;

    const handleLoaded = () => {
      if (target.audioUrl && target.timestampSeconds > 0) {
        el.currentTime = target.timestampSeconds;
      }
      el.play().catch(() => {
        // Browser autoplay policy may require manual click
      });
    };

    if (el.readyState >= 1) {
      handleLoaded();
    } else {
      el.addEventListener("loadedmetadata", handleLoaded, { once: true });
    }
  }, [srcUrl, target]);

  if (!target) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1c1614]/65 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-2xl border border-[#e7dccf] bg-[#fffcf7] p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-[#a65d43]">
              Audio Evidence Verification
            </div>
            <h3 className="font-serif-editorial mt-1 text-2xl font-medium tracking-tight text-[#302a27]">
              {target.speaker}
            </h3>
            <p className="mt-0.5 text-xs text-[#82766d]">
              {target.meetingTitle} ·{" "}
              <span className="font-mono-tabular font-semibold text-[#b85f43]">
                {target.timestampLabel}
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close evidence player"
            className="rounded-lg border border-[#e4d7cb] p-2 text-[#82766d] transition hover:bg-[#f5efe6] hover:text-[#302a27]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="quote-rail my-4 rounded-r-xl bg-[#f8f2ea] py-3 pr-4 text-sm leading-relaxed">
          “{target.quote}”
        </div>

        <div className="rounded-xl border border-[#e7dccf] bg-[#f9f4ec] p-4">
          <div className="mb-2 flex items-center justify-between text-xs font-semibold text-[#5b4e46]">
            <span className="inline-flex items-center gap-1.5">
              <Volume2 className="h-3.5 w-3.5 text-[#c96f50]" />
              {sourceMode === "recording"
                ? `Uploaded recording seeked to ${target.timestampLabel}`
                : "Spoken evidence clip (Gemini voice synthesis)"}
            </span>
            {loadingTts && (
              <span className="inline-flex items-center gap-1.5 text-[#b85f43]">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Generating clip…
              </span>
            )}
          </div>

          {ttsError ? (
            <div className="rounded-lg border border-[#e6c4bd] bg-[#fdf1ef] p-3 text-xs text-[#9c4238]">
              {ttsError}
            </div>
          ) : (
            <audio
              ref={audioRef}
              controls
              src={srcUrl || undefined}
              className="w-full"
            />
          )}
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          {onJumpToTranscript ? (
            <button
              type="button"
              onClick={() => {
                onJumpToTranscript(target.timestampSeconds);
                onClose();
              }}
              className="editorial-btn text-xs"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Locate in transcript
            </button>
          ) : (
            <span />
          )}

          <div className="flex items-center gap-2">
            {srcUrl && (
              <button
                type="button"
                onClick={() => {
                  const el = audioRef.current;
                  if (el) {
                    if (target.audioUrl) el.currentTime = target.timestampSeconds;
                    el.play().catch(() => {});
                  }
                }}
                className="editorial-btn primary text-xs"
              >
                <Play className="h-3.5 w-3.5" />
                Replay moment
              </button>
            )}
            <button type="button" onClick={onClose} className="editorial-btn text-xs">
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
