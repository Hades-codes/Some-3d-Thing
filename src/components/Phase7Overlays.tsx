import { useState } from 'react';
import {
  AlertCircle,
  Check,
  HelpCircle,
  MessageSquarePlus,
  ShieldAlert,
  X,
} from 'lucide-react';
import { ONBOARDING_STEPS } from '../shared/phase7Safety.ts';

export function OnboardingTourModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [step, setStep] = useState(0);
  if (!open) return null;

  const current = ONBOARDING_STEPS[step];
  const isLast = step === ONBOARDING_STEPS.length - 1;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Onboarding tour"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
    >
      <div className="w-full max-w-md rounded-2xl border border-[#DCE1E8] bg-white p-6 shadow-xl">
        <div className="mb-3 flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#2563EB]">
            <HelpCircle className="h-4 w-4" />
            Quick Tour ({step + 1} / {ONBOARDING_STEPS.length})
          </span>
          <button
            type="button"
            aria-label="Close tour"
            onClick={onClose}
            className="rounded p-1 text-[#667085] hover:bg-[#F2F4F7]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <h3 className="font-display text-lg font-semibold text-[#111318]">{current.title}</h3>
        <p className="mt-2 text-sm leading-relaxed text-[#475467]">{current.body}</p>

        <div className="mt-6 flex items-center justify-between">
          <button
            type="button"
            onClick={onClose}
            className="text-xs font-medium text-[#667085] hover:text-[#111318]"
          >
            Skip tour
          </button>
          <div className="flex gap-2">
            {step > 0 && (
              <button
                type="button"
                onClick={() => setStep((s) => s - 1)}
                className="rounded-md border border-[#DCE1E8] px-3 py-1.5 text-xs font-medium text-[#344054]"
              >
                Back
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (isLast) {
                  try {
                    localStorage.setItem('forma3d_tour_done', '1');
                  } catch {
                    // Ignore storage restrictions in private/embedded contexts
                  }
                  onClose();
                } else {
                  setStep((s) => s + 1);
                }
              }}
              className="rounded-md bg-[#2563EB] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#1D4ED8]"
            >
              {isLast ? 'Start creating' : 'Next'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function TermsBannerNotice({
  accepted,
  onAccept,
}: {
  accepted: boolean;
  onAccept: (v: boolean) => void;
}) {
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#E4E7EC] bg-white px-4 py-2.5 text-xs text-[#475467]">
      <div className="flex items-start gap-2">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#B45309]" />
        <span>
          <strong className="text-[#111318]">Terms & Copyright/IP notice:</strong> Upload only images, code, and assets you own or have permission to transform. Outputs are moderated for safety.
        </span>
      </div>
      <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-[#111318] whitespace-nowrap">
        <input
          type="checkbox"
          checked={accepted}
          onChange={(e) => onAccept(e.target.checked)}
        />
        I agree
      </label>
    </div>
  );
}

export function FloatingFeedbackWidget() {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'feedback' | 'report'>('feedback');
  const [category, setCategory] = useState<'idea' | 'bug' | 'ux' | 'praise'>('idea');
  const [text, setText] = useState('');
  const [doneMsg, setDoneMsg] = useState<string | null>(null);
  const [isError, setIsError] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setDoneMsg(null);
    setIsError(false);
    const url = tab === 'feedback' ? '/api/safety/feedback' : '/api/safety/report';
    const body =
      tab === 'feedback'
        ? { category, message: text }
        : { targetType: 'portfolio', targetId: 'active_session', reason: text };
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as { message?: string };
      setIsError(!res.ok);
      setDoneMsg(data.message || (res.ok ? 'Submitted!' : `Error submitting (HTTP ${res.status}).`));
      if (res.ok) setText('');
    } catch {
      setIsError(true);
      setDoneMsg('Network error. Please try again.');
    }
  };

  return (
    <div className="fixed bottom-4 right-4 z-40">
      {open ? (
        <div className="w-72 rounded-xl border border-[#DCE1E8] bg-white p-3.5 shadow-lg">
          <div className="mb-2 flex items-center justify-between">
            <div className="flex gap-1 rounded bg-[#F2F4F7] p-0.5 text-[11px] font-medium">
              <button
                type="button"
                onClick={() => { setTab('feedback'); setDoneMsg(null); }}
                className={`rounded px-2 py-0.5 ${tab === 'feedback' ? 'bg-white text-[#111318] shadow-xs' : 'text-[#667085]'}`}
              >
                Feedback
              </button>
              <button
                type="button"
                onClick={() => { setTab('report'); setDoneMsg(null); }}
                className={`rounded px-2 py-0.5 ${tab === 'report' ? 'bg-white text-[#DC2626] shadow-xs' : 'text-[#667085]'}`}
              >
                Report
              </button>
            </div>
            <button
              type="button"
              aria-label="Close widget"
              onClick={() => setOpen(false)}
              className="rounded p-0.5 text-[#667085] hover:bg-[#F2F4F7]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-2">
            {tab === 'feedback' && (
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as typeof category)}
                className="w-full rounded border border-[#DCE1E8] bg-white px-2 py-1 text-xs"
              >
                <option value="idea">Feature idea</option>
                <option value="ux">Usability note</option>
                <option value="bug">Bug report</option>
                <option value="praise">Praise</option>
              </select>
            )}
            <textarea
              rows={2}
              required
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={tab === 'feedback' ? 'Share quick feedback...' : 'Report content or IP issue...'}
              className="w-full rounded border border-[#DCE1E8] px-2 py-1.5 text-xs"
            />
            <button
              type="submit"
              className={`w-full rounded-md py-1.5 text-xs font-semibold text-white ${
                tab === 'report' ? 'bg-[#DC2626] hover:bg-[#B91C1C]' : 'bg-[#111318] hover:bg-[#232732]'
              }`}
            >
              {tab === 'report' ? 'Send report' : 'Send feedback'}
            </button>
            {doneMsg && (
              <p
                role={isError ? 'alert' : 'status'}
                className={`inline-flex items-center gap-1 text-[11px] ${
                  isError ? 'text-[#B91C1C]' : 'text-[#15803D]'
                }`}
              >
                {isError ? <AlertCircle className="h-3 w-3 shrink-0" /> : <Check className="h-3 w-3 shrink-0" />}
                {doneMsg}
              </p>
            )}
          </form>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => { setTab('feedback'); setOpen(true); }}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE1E8] bg-white px-3 py-1.5 text-xs font-medium text-[#344054] shadow-xs transition-colors hover:border-[#98A2B3] hover:text-[#111318]"
        >
          <MessageSquarePlus className="h-3.5 w-3.5" />
          Feedback
        </button>
      )}
    </div>
  );
}
