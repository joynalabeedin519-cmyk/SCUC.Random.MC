import { useState, type FormEvent } from 'react';
import { X, ShieldAlert, Check, Mic } from 'lucide-react';
import { addDoc, collection, serverTimestamp, Timestamp } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { formatVoiceDuration } from '../lib/voiceP2P';
import {
  ID_PATTERN,
  REPORT_REASON_LABELS,
  REPORT_RETENTION_MS,
  VALIDATION_LIMITS,
  type ChatMessage,
  type Region,
  type ReportReason,
  type TranscriptMessage,
} from '../shared/types';
import type { SiteCopy } from '../shared/i18n';

interface ReportModalProps {
  open: boolean;
  onClose: () => void;
  roomId: string;
  reportedSessionHash: string;
  reporterSessionHash: string;
  region: Region;
  targetMessage?: ChatMessage | null;
  messages: ChatMessage[];
  copy: SiteCopy;
  onSubmitted: (messageId?: string) => void;
}

const REASONS: ReportReason[] = [
  'harassment',
  'spam',
  'inappropriate',
  'underage',
  'personal_info',
  'other',
];

export function ReportModal({
  open,
  onClose,
  roomId,
  reportedSessionHash,
  reporterSessionHash,
  region,
  targetMessage = null,
  messages,
  copy,
  onSubmitted,
}: ReportModalProps) {
  const [reason, setReason] = useState<ReportReason>('harassment');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  if (!open) return null;

  const isSingleMessage = Boolean(targetMessage);
  const recentCount = Math.min(messages.length, VALIDATION_LIMITS.transcriptMaxItems);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    const safeRoomId = ID_PATTERN.test(roomId) ? roomId.slice(0, VALIDATION_LIMITS.idMaxLength) : 'rm_unknown';
    const safeReported = ID_PATTERN.test(reportedSessionHash)
      ? reportedSessionHash.slice(0, VALIDATION_LIMITS.sessionHashMaxLength)
      : 'anon_target';
    const safeReporter = ID_PATTERN.test(reporterSessionHash)
      ? reporterSessionHash.slice(0, VALIDATION_LIMITS.sessionHashMaxLength)
      : 'anon_reporter';

    // Single-message report saves strictly that 1 message; full report attaches recent messages (NEVER audio)
    const formatReportText = (m: ChatMessage) =>
      m.kind === 'voice'
        ? `[Ephemeral voice note (${m.voiceDurationSec || 0}s) — not stored]`
        : m.text.slice(0, 400);

    const transcript: TranscriptMessage[] = targetMessage
      ? [
          {
            sender: 'stranger',
            text: formatReportText(targetMessage),
            timestamp: targetMessage.timestamp.slice(0, 40),
          },
        ]
      : messages.slice(-VALIDATION_LIMITS.transcriptMaxItems).map((m) => ({
          sender: m.sender === 'me' ? 'reporter' : m.sender === 'stranger' ? 'stranger' : 'system',
          text: formatReportText(m),
          timestamp: m.timestamp.slice(0, 40),
        }));

    setSubmitting(true);
    try {
      await addDoc(collection(db, 'reports'), {
        roomId: safeRoomId,
        reportedSessionHash: safeReported,
        reporterSessionHash: safeReporter,
        region,
        reason,
        note: note.trim().slice(0, VALIDATION_LIMITS.reportNoteMaxLength),
        transcript,
        status: 'pending',
        createdAt: serverTimestamp(),
        expiresAt: Timestamp.fromMillis(Date.now() + REPORT_RETENTION_MS),
      });
      setDone(true);
      onSubmitted(targetMessage?.id);
      setTimeout(() => {
        setDone(false);
        setNote('');
        onClose();
      }, 1100);
    } catch (err) {
      setError('Could not send the report right now. Please try again.');
      try {
        handleFirestoreError(err, OperationType.CREATE, 'reports');
      } catch {
        // Already logged structured error context
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="report-modal-title"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#11161E] text-slate-900 dark:text-slate-100 p-5 sm:p-6 shadow-2xl max-h-[92vh] overflow-y-auto chat-scroll"
      >
        <div className="flex items-start justify-between gap-4 mb-3">
          <div className="flex items-center gap-2.5">
            <ShieldAlert className="w-5 h-5 text-red-500 shrink-0" />
            <h2 id="report-modal-title" className="font-display text-lg font-semibold">
              {isSingleMessage ? copy.chat.reportTitle : copy.chat.report}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={copy.chat.cancel}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/5 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mb-4 leading-relaxed">
          {isSingleMessage
            ? copy.chat.reportSubtitle
            : `Submits up to ${recentCount} recent messages from this chat to the restricted Admin Center for review.`}
        </p>

        {done ? (
          <div className="py-8 flex flex-col items-center text-center gap-3">
            <div className="w-11 h-11 rounded-full bg-emerald-500/15 text-emerald-500 flex items-center justify-center">
              <Check className="w-5 h-5" />
            </div>
            <p className="text-sm font-medium">{copy.chat.reportSubmitted}</p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {isSingleMessage && targetMessage ? (
              <div className="rounded-xl border border-red-500/25 bg-red-500/5 px-3.5 py-3">
                <div className="text-[11px] font-semibold text-red-600 dark:text-red-400 mb-1">
                  {targetMessage.kind === 'voice'
                    ? 'Reported voice note (audio is never stored)'
                    : 'Reported message (1 message only)'}
                </div>
                {targetMessage.kind === 'voice' ? (
                  <div className="flex items-center gap-2 text-sm text-slate-800 dark:text-slate-100">
                    <Mic className="w-4 h-4 text-red-500 shrink-0" />
                    <span>
                      Ephemeral voice note ({formatVoiceDuration(targetMessage.voiceDurationSec || 1)}) — only this report record is submitted for admin review.
                    </span>
                  </div>
                ) : (
                  <p className="text-sm text-slate-800 dark:text-slate-100 break-words [overflow-wrap:anywhere] whitespace-pre-wrap leading-relaxed max-h-28 overflow-y-auto chat-scroll">
                    {targetMessage.text}
                  </p>
                )}
              </div>
            ) : (
              <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums rounded-lg bg-slate-100 dark:bg-white/5 px-3.5 py-2.5">
                Attached snapshot: {recentCount} recent messages
              </div>
            )}

            <div className="space-y-2">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                Reason
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {REASONS.map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setReason(key)}
                    className={`text-left px-3.5 py-2 rounded-lg border text-sm transition-colors ${
                      reason === key
                        ? 'border-red-500 bg-red-500/10 text-red-600 dark:text-red-400 font-medium'
                        : 'border-slate-200 dark:border-white/10 hover:border-slate-300 dark:hover:border-white/20 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {REPORT_REASON_LABELS[key]}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label
                htmlFor="report-note"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
              >
                Notes ({note.length}/{VALIDATION_LIMITS.reportNoteMaxLength})
              </label>
              <textarea
                id="report-note"
                rows={2}
                maxLength={VALIDATION_LIMITS.reportNoteMaxLength}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={copy.chat.reportNotePlaceholder}
                className="w-full rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0B0F15] px-3.5 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/60"
              />
            </div>

            {error && (
              <p className="text-xs text-red-500 font-medium">{error}</p>
            )}

            <div className="flex items-center justify-end gap-3 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-lg text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/5 transition-colors"
              >
                {copy.chat.cancel}
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-5 py-2 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-60 text-white text-sm font-semibold transition-colors whitespace-nowrap"
              >
                {submitting ? 'Sending...' : copy.chat.reportSubmit}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
