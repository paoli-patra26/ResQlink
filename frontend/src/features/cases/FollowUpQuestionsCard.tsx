import { useState, type FormEvent } from 'react';
import { CheckCircle2, HelpCircle, Info, Loader2 } from 'lucide-react';
import { cn } from '@/lib/cn';
import { env } from '@/config/env';
import { isRealId } from '@/services/source';
import { useIncidentQuestions, useSubmitIncidentAnswers } from '@/services/queries';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';

export function FollowUpQuestionsCard({ caseId, canAnswer }: { caseId?: string; canAnswer: boolean }) {
  const enabled = Boolean(caseId && canAnswer && !env.isMocked('incidents') && isRealId(caseId));
  const q = useIncidentQuestions(caseId, enabled);
  const submit = useSubmitIncidentAnswers(caseId ?? '');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<string | null>(null);

  if (!enabled) return null;

  if (q.isLoading) {
    return (
      <Card className="p-5">
        <div className="flex items-center gap-2 text-sm text-ink-muted" role="status">
          <Loader2 className="size-4 animate-spin" aria-hidden />
          Loading follow-up questions…
        </div>
      </Card>
    );
  }

  if (q.isError) {
    return (
      <Card className="border-ink/20 bg-surface p-5 text-sm">
        <p className="font-bold">Follow-up questions unavailable</p>
        <p className="mt-1 text-ink-muted">
          Could not load follow-up questions right now. Your report is saved and rescuers can still review it.
        </p>
        <Button type="button" variant="secondary" size="sm" className="mt-3" onClick={() => q.refetch()}>
          Try again
        </Button>
      </Card>
    );
  }

  const data = q.data;
  if (!data) return null;

  const questions = data.questions ?? [];
  const savedAnswers = data.answers ?? {};
  const records = data.answer_records ?? [];
  const selectedCount = Object.entries(drafts).filter(([, v]) => v !== '' && v !== undefined).length;

  async function onSubmit(ev: FormEvent) {
    ev.preventDefault();
    setFeedback(null);
    const payload: Record<string, string> = {};
    for (const [k, v] of Object.entries(drafts)) {
      if (v !== undefined && v !== '') payload[k] = v;
    }
    if (!Object.keys(payload).length) return;
    try {
      const res = await submit.mutateAsync({ answers: payload, expectedRevision: data?.answers_revision });
      setDrafts({});
      if (res.reevaluation?.mode === 'rules_only') {
        setFeedback(`Saved ${res.saved.length} answer(s) and updated triage (${res.reevaluation.severity}).`);
      } else if (res.saved.length) {
        setFeedback(`Saved ${res.saved.length} answer(s).`);
      } else if (res.not_changed.length) {
        setFeedback(res.not_changed[0].reason);
      }
    } catch {
      // handled by submit.error
    }
  }

  return (
    <Card className="p-5 md:p-6">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-extrabold">
            <HelpCircle className="size-4 text-terracotta" aria-hidden />
            Follow-up questions
          </h2>
          <p className="mt-1 text-xs text-ink-muted">
            Optional — answer only what you can safely observe. Unanswered questions are kept as unknown, never assumed “No”.
          </p>
        </div>
        {data.ai_status === 'pending' && (
          <span className="rounded-full bg-powder px-2.5 py-0.5 text-xs font-semibold text-info-ink">
            Initial AI analysis running
          </span>
        )}
      </div>

      {data.note && (
        <p className="mt-3 flex items-start gap-2 rounded-xl bg-powder/40 p-2.5 text-xs text-ink-muted">
          <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {data.note}
        </p>
      )}

      {feedback && (
        <p role="status" className="mt-3 flex items-center gap-1.5 rounded-xl bg-pistachio/50 px-3 py-2 text-xs font-bold text-ok-ink">
          <CheckCircle2 className="size-3.5 shrink-0" aria-hidden />
          {feedback}
        </p>
      )}

      {submit.isError && (
        <p role="alert" className="mt-3 rounded-xl border border-danger-ink/40 bg-rose/30 px-3 py-2 text-xs font-semibold text-danger-ink">
          {submit.error instanceof Error ? submit.error.message : 'Could not save answers. Please try again.'}
        </p>
      )}

      {questions.length > 0 ? (
        <form onSubmit={onSubmit} className="mt-4 space-y-4">
          {questions.map((item) => {
            const val = drafts[item.question_id] ?? '';
            return (
              <div key={item.question_id} className="rounded-xl border border-line bg-bg/50 p-3.5">
                <p className="text-sm font-bold">{item.question_text}</p>
                {item.why_this_information_is_needed && (
                  <p className="mt-0.5 text-xs text-ink-muted">{item.why_this_information_is_needed}</p>
                )}

                {item.answer_type === 'text' ? (
                  <textarea
                    rows={2}
                    maxLength={item.max_length ?? 500}
                    value={val}
                    onChange={(e) => setDrafts((d) => ({ ...d, [item.question_id]: e.target.value }))}
                    placeholder="Optional details…"
                    className="mt-2 w-full rounded-xl border border-ink/30 bg-surface px-3 py-2 text-sm"
                  />
                ) : (
                  <div className="mt-2.5 flex flex-wrap gap-2" role="group" aria-label={item.question_text}>
                    {(item.options ?? []).map((opt) => {
                      const active = val === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          aria-pressed={active}
                          onClick={() =>
                            setDrafts((d) => ({
                              ...d,
                              [item.question_id]: active ? '' : opt.value,
                            }))
                          }
                          className={cn(
                            'rounded-full border px-3 py-1 text-xs font-bold transition-colors',
                            active
                              ? 'border-ink bg-peach text-ink'
                              : 'border-ink/25 bg-surface text-ink-muted hover:border-ink/60 hover:text-ink',
                          )}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span className="text-xs text-ink-muted">
              {selectedCount > 0 ? `${selectedCount} answer(s) ready to submit` : 'Select any answer(s) above to submit'}
            </span>
            <Button type="submit" size="sm" loading={submit.isPending} disabled={selectedCount === 0}>
              Submit answers
            </Button>
          </div>
        </form>
      ) : (
        <p className="mt-4 text-sm font-semibold text-ok-ink">All current follow-up questions have been answered.</p>
      )}

      {records.length > 0 && (
        <div className="mt-4 border-t border-line pt-3">
          <p className="label-caps text-ink-muted">Saved answers ({Object.keys(savedAnswers).length})</p>
          <ul className="mt-2 space-y-1 text-xs text-ink-muted">
            {records.map((r) => (
              <li key={r.question_id} className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  <strong className="text-ink">{r.question_id.replace(/_/g, ' ')}:</strong> {r.answer.replace(/_/g, ' ')}
                </span>
                {r.answered_at && <span>{new Date(r.answered_at).toLocaleTimeString()}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}
