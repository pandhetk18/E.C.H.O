import { useMemo, useState } from "react";
import { Check, Loader2, Mail, MessageSquare, Play, Send, X } from "lucide-react";
import type { ActionItem, DispatchReceipt, MeetingRecord } from "../types";
import { parseJsonResponse } from "../lib/api";

interface TaskDispatchModalProps {
  open: boolean;
  meeting: MeetingRecord;
  receipts: DispatchReceipt[];
  onClose: () => void;
  onDispatched: (receipt: DispatchReceipt) => void;
  onPlayEvidence: (item: {
    speaker: string;
    timestampSeconds: number;
    timestampLabel: string;
    quote: string;
  }) => void;
}

export function TaskDispatchModal({
  open,
  meeting,
  receipts,
  onClose,
  onDispatched,
  onPlayEvidence,
}: TaskDispatchModalProps) {
  const [channel, setChannel] = useState<"email" | "whatsapp">("whatsapp");
  const [sendingOwner, setSendingOwner] = useState<string | null>(null);
  const [recipients, setRecipients] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  const groupedByOwner = useMemo(() => {
    const map = new Map<string, ActionItem[]>();
    for (const item of meeting.actionItems) {
      if (item.needsReview) continue;
      const key = item.owner || "Unassigned";
      const list = map.get(key) || [];
      list.push(item);
      map.set(key, list);
    }
    return Array.from(map.entries());
  }, [meeting.actionItems]);

  if (!open) return null;

  async function handleSendOwner(owner: string, tasks: ActionItem[]) {
    setError(null);
    setSendingOwner(owner);
    try {
      const defaultRecipient =
        channel === "whatsapp"
          ? `+91 98200 ${String(10000 + owner.length * 731).slice(0, 5)}`
          : `${owner.toLowerCase().replace(/\s+/g, ".")}@team.local`;
      const res = await fetch("/api/dispatch-tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channel,
          owner,
          recipient: recipients[owner] || defaultRecipient,
          meetingId: meeting.id,
          meetingTitle: meeting.title,
          tasks,
        }),
      });
      const data = await parseJsonResponse<{ receipt: DispatchReceipt }>(res);
      onDispatched(data.receipt);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to dispatch tasks.");
    } finally {
      setSendingOwner(null);
    }
  }

  async function handleSendAll() {
    for (const [owner, tasks] of groupedByOwner) {
      if (owner.toLowerCase() === "unassigned") continue;
      await handleSendOwner(owner, tasks);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1c1614]/65 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="max-h-[88vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-[#e7dccf] bg-[#fffcf7] p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-[#e7dccf] pb-4">
          <div>
            <div className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-[#a65d43]">
              Owner Task Dispatch (Email / WhatsApp Mock)
            </div>
            <h3 className="font-serif-editorial mt-1 text-2xl font-medium text-[#302a27]">
              Auto-send verified tasks with evidence clips
            </h3>
            <p className="mt-1 text-xs text-[#82766d]">
              Every dispatched message attaches the exact quote and playable timestamp clip from{" "}
              <strong className="text-[#302a27]">{meeting.title}</strong>.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[#e4d7cb] p-2 text-[#82766d] hover:bg-[#f5efe6]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex rounded-xl border border-[#e4d7cb] bg-[#f5efe6] p-1">
            <button
              type="button"
              onClick={() => setChannel("whatsapp")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                channel === "whatsapp"
                  ? "bg-[#342b28] text-white"
                  : "text-[#6e6259] hover:text-[#302a27]"
              }`}
            >
              <MessageSquare className="h-3.5 w-3.5" />
              WhatsApp Brief
            </button>
            <button
              type="button"
              onClick={() => setChannel("email")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                channel === "email"
                  ? "bg-[#342b28] text-white"
                  : "text-[#6e6259] hover:text-[#302a27]"
              }`}
            >
              <Mail className="h-3.5 w-3.5" />
              Email Digest
            </button>
          </div>

          <button
            type="button"
            onClick={handleSendAll}
            disabled={sendingOwner !== null || groupedByOwner.length === 0}
            className="editorial-btn primary text-xs"
          >
            <Send className="h-3.5 w-3.5" />
            Auto-send to all owners
          </button>
        </div>

        {error && (
          <div className="mt-3 rounded-xl border border-[#e6c4bd] bg-[#fdf1ef] p-3 text-xs text-[#9c4238]">
            {error}
          </div>
        )}

        <div className="mt-5 space-y-4">
          {groupedByOwner.length === 0 ? (
            <div className="rounded-xl border border-[#e7dccf] bg-[#f9f4ec] p-6 text-center text-xs text-[#82766d]">
              No verified action items are ready for dispatch yet.
            </div>
          ) : (
            groupedByOwner.map(([owner, tasks]) => {
              const latestReceipt = receipts.find(
                (r) => r.owner === owner && r.meetingId === meeting.id && r.channel === channel
              );
              const isUnassigned = owner.toLowerCase() === "unassigned";
              return (
                <div
                  key={owner}
                  className="rounded-xl border border-[#e7dccf] bg-[#fffefb] p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-[#302a27]">{owner}</span>
                        <span className="pill-tag neutral">
                          {tasks.length} {tasks.length === 1 ? "task" : "tasks"}
                        </span>
                        {latestReceipt && (
                          <span className="pill-tag sage">
                            <Check className="mr-1 h-3 w-3" /> Sent ({latestReceipt.channel})
                          </span>
                        )}
                      </div>
                      <input
                        type="text"
                        value={
                          recipients[owner] ??
                          (channel === "whatsapp"
                            ? `+91 98200 ${String(10000 + owner.length * 731).slice(0, 5)}`
                            : `${owner.toLowerCase().replace(/\s+/g, ".")}@team.local`)
                        }
                        onChange={(e) =>
                          setRecipients((prev) => ({ ...prev, [owner]: e.target.value }))
                        }
                        className="mt-2 w-64 rounded-lg border border-[#e5d8cc] bg-[#faf6f0] px-2.5 py-1 text-xs text-[#302a27]"
                        aria-label={`Recipient for ${owner}`}
                      />
                    </div>

                    <button
                      type="button"
                      disabled={isUnassigned || sendingOwner === owner}
                      onClick={() => handleSendOwner(owner, tasks)}
                      className="editorial-btn text-xs"
                    >
                      {sendingOwner === owner ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Send className="h-3.5 w-3.5" />
                      )}
                      {isUnassigned ? "Assign owner first" : `Send ${channel}`}
                    </button>
                  </div>

                  <div className="mt-3 space-y-2 border-t border-[#efe5da] pt-3">
                    {tasks.map((t) => (
                      <div
                        key={t.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#f9f4ec] px-3 py-2 text-xs"
                      >
                        <div>
                          <div className="font-semibold text-[#302a27]">{t.task}</div>
                          <div className="text-[11px] text-[#82766d]">
                            Due: <strong className="text-[#4a3e37]">{t.deadlineDate}</strong> · Clip{" "}
                            <span className="font-mono-tabular text-[#b85f43]">
                              {t.timestampLabel}
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            onPlayEvidence({
                              speaker: t.speaker,
                              timestampSeconds: t.timestampSeconds,
                              timestampLabel: t.timestampLabel,
                              quote: t.quote,
                            })
                          }
                          className="editorial-btn px-2.5 py-1 text-[11px]"
                        >
                          <Play className="h-3 w-3" />
                          Preview clip
                        </button>
                      </div>
                    ))}
                  </div>

                  {latestReceipt && (
                    <pre className="mt-3 whitespace-pre-wrap rounded-lg border border-[#dce6d7] bg-[#f2f7ef] p-3 font-mono-tabular text-[11px] text-[#3d5237]">
                      {latestReceipt.messagePreview}
                    </pre>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
