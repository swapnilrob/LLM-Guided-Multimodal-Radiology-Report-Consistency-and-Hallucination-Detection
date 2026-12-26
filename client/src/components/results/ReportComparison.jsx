import { useMemo, useState } from 'react';
import { Loader2, CheckCircle2, AlertCircle, Lock, Check, X, ListChecks } from 'lucide-react';
import { buildChanges, countChanges, applyDecisions } from '../../utils/textDiff';

const ACTION_LABELS = {
  accepted: 'AI suggestion accepted',
  overruled: 'Overruled — clinician edit',
  marked_valid: 'Marked as valid clinical finding',
};

// Diff colours (F27): red = flagged / removed by the AI, green = corrected text
const REMOVED_CLASS = 'bg-red-100 text-status-hallucinated line-through decoration-status-hallucinated';
const ADDED_CLASS = 'bg-green-100 text-status-verified';

/**
 * One side of the comparison. side = 'original' shows removed text in red,
 * side = 'corrected' shows added text in green. Rejected changes (while
 * reviewing) are shown as the original text, without colour.
 */
function DiffText({ segments, side, decisions = {}, activeId = null }) {
  return (
    <>
      {segments.map((s, i) => {
        if (s.type === 'equal') return <span key={i}>{s.text}</span>;
        const rejected = decisions[s.id] === false;
        const ring = activeId === s.id ? ' ring-1 ring-accent-teal' : '';
        if (side === 'original') {
          if (!s.removed) return null;
          return (
            <span key={i} className={rejected ? '' : `${REMOVED_CLASS}${ring}`}>
              {s.removed}
            </span>
          );
        }
        if (rejected) return <span key={i}>{s.removed}</span>;
        if (!s.added) return null;
        return (
          <span key={i} className={`${ADDED_CLASS}${ring}`}>
            {s.added}
          </span>
        );
      })}
    </>
  );
}

/**
 * Panel 3 — Interactive Correction & Decision (H1 / F10, F27).
 *
 * Props:
 *   originalReport   string
 *   correctedReport  string | null   AI corrected draft
 *   decision         object | null   analysis.clinicianDecision
 *   canDecide        boolean         only the owner can record a decision
 *   readOnlyReason   string          shown when the buttons are disabled
 *   onDecide         async ({ action, finalReportText, note }) => void
 */
export default function ReportComparison({
  originalReport,
  correctedReport,
  decision = null,
  canDecide = false,
  readOnlyReason = 'Only the owner of this analysis can record a decision.',
  onDecide,
}) {
  const [editing, setEditing] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [changeDecisions, setChangeDecisions] = useState({}); // { [changeId]: false } = rejected
  const [activeChange, setActiveChange] = useState(null);
  const [draft, setDraft] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(null); // action being saved
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');

  const enabled = canDecide && typeof onDecide === 'function';

  const segments = useMemo(
    () => (correctedReport ? buildChanges(originalReport || '', correctedReport) : []),
    [originalReport, correctedReport]
  );
  const changeCount = countChanges(segments);
  const changes = segments.filter((s) => s.type === 'change');
  const acceptedCount = changes.filter((c) => changeDecisions[c.id] !== false).length;

  const submit = async (action, finalReportText, autoNote) => {
    if (!enabled) return;
    setError('');
    setSaved('');
    setSaving(action);
    try {
      await onDecide({ action, finalReportText, note: note.trim() || autoNote || undefined });
      setEditing(false);
      setReviewing(false);
      setNote('');
      setSaved('Decision saved.');
    } catch (err) {
      setError(err.response?.data?.message || 'Could not save the decision. Please try again.');
    } finally {
      setSaving(null);
    }
  };

  const startEditing = () => {
    setError('');
    setSaved('');
    setReviewing(false);
    setDraft(
      decision?.action === 'overruled'
        ? decision.finalReportText
        : correctedReport || originalReport || ''
    );
    setEditing(true);
  };

  const startReview = () => {
    setError('');
    setSaved('');
    setChangeDecisions({});
    setActiveChange(null);
    setReviewing(true);
  };

  const setChange = (id, accepted) =>
    setChangeDecisions((prev) => ({ ...prev, [id]: accepted }));

  // Saves the result of the change-by-change review
  const saveReview = () => {
    if (acceptedCount === changeCount) {
      submit('accepted');
    } else if (acceptedCount === 0) {
      submit('marked_valid', undefined, 'All AI changes were rejected one by one.');
    } else {
      submit(
        'overruled',
        applyDecisions(segments, changeDecisions),
        `Accepted ${acceptedCount} of ${changeCount} AI changes.`
      );
    }
  };

  const markValid = () => {
    if (
      window.confirm(
        'Mark the original report as a valid clinical finding? The AI flags will be overruled and the original report kept as the final report.'
      )
    ) {
      submit('marked_valid');
    }
  };

  const disabledClass = 'disabled:opacity-40 disabled:cursor-not-allowed';
  const boxClass = 'bg-input-bg border border-border-light rounded-sm p-3 text-sm text-text-dark leading-relaxed whitespace-pre-wrap';

  return (
    <div className="space-y-4">
      {/* Original report — text the AI removed or changed is marked red */}
      <div>
        <div className="flex items-center justify-between mb-1.5">
          <p className="text-xs font-semibold text-text-medium uppercase tracking-wide">Original Report Text</p>
          {changeCount > 0 && (
            <span className="text-[0.6875rem] text-text-light">
              <span className={`px-1 ${REMOVED_CLASS}`}>flagged</span>{' '}
              <span className={`px-1 ${ADDED_CLASS}`}>corrected</span>
            </span>
          )}
        </div>
        <div className={boxClass}>
          {!originalReport
            ? 'No report text available.'
            : changeCount > 0 && !editing
            ? <DiffText segments={segments} side="original" decisions={reviewing ? changeDecisions : {}} activeId={activeChange} />
            : originalReport}
        </div>
      </div>

      {/* Corrected report with the changes in green, or the editor while overruling */}
      <div>
        <p className="text-xs font-semibold text-text-medium uppercase tracking-wide mb-1.5">
          {editing ? 'Edit Final Report' : reviewing ? 'Reviewed Draft' : 'AI Corrected Draft'}
          {!editing && changeCount > 0 && (
            <span className="ml-2 font-normal normal-case text-text-light">
              {changeCount} change{changeCount === 1 ? '' : 's'}
            </span>
          )}
        </p>
        {editing ? (
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            rows={10}
            className="w-full bg-panel border border-border-focus border-l-[3px] border-l-accent-teal rounded-sm p-3 text-sm text-text-dark leading-relaxed
                       focus:outline-none focus:ring-1 focus:ring-border-focus resize-y"
          />
        ) : (
          <div className={`${boxClass} border-l-[3px] border-l-accent-teal`}>
            {correctedReport
              ? <DiffText segments={segments} side="corrected" decisions={reviewing ? changeDecisions : {}} activeId={activeChange} />
              : 'No corrected report generated — no claims were flagged.'}
          </div>
        )}
      </div>

      {/* F27 — accept or reject each change individually */}
      {reviewing && (
        <div className="border border-border-light rounded-sm">
          <div className="flex items-center justify-between px-3 py-2 border-b border-border-light bg-input-bg">
            <p className="text-xs font-semibold text-text-medium uppercase tracking-wide">
              Review Changes ({acceptedCount}/{changeCount} accepted)
            </p>
            <div className="flex gap-2 text-[0.6875rem]">
              <button onClick={() => setChangeDecisions({})} className="text-accent-teal hover:underline">Accept all</button>
              <button
                onClick={() => setChangeDecisions(Object.fromEntries(changes.map((c) => [c.id, false])))}
                className="text-status-hallucinated hover:underline"
              >
                Reject all
              </button>
            </div>
          </div>
          <ul className="divide-y divide-border-light max-h-72 overflow-y-auto">
            {changes.map((c, index) => {
              const accepted = changeDecisions[c.id] !== false;
              return (
                <li
                  key={c.id}
                  onMouseEnter={() => setActiveChange(c.id)}
                  onMouseLeave={() => setActiveChange(null)}
                  className={`px-3 py-2 text-xs ${activeChange === c.id ? 'bg-row-selected' : ''}`}
                >
                  <div className="flex items-start gap-2">
                    <span className="font-mono text-text-medium shrink-0">#{index + 1}</span>
                    <div className="flex-1 min-w-0 space-y-0.5 break-words">
                      {c.removed.trim() && <p><span className={`px-0.5 ${REMOVED_CLASS}`}>{c.removed.trim()}</span></p>}
                      {c.added.trim() && <p><span className={`px-0.5 ${ADDED_CLASS}`}>{c.added.trim()}</span></p>}
                    </div>
                    <div className="flex gap-1 shrink-0">
                      <button
                        onClick={() => setChange(c.id, true)}
                        aria-label={`Accept change ${index + 1}`}
                        className={`p-1 rounded border ${accepted ? 'bg-status-verified text-white border-status-verified' : 'border-border-light text-text-medium hover:border-status-verified'}`}
                      >
                        <Check className="w-3 h-3" />
                      </button>
                      <button
                        onClick={() => setChange(c.id, false)}
                        aria-label={`Reject change ${index + 1}`}
                        className={`p-1 rounded border ${!accepted ? 'bg-status-hallucinated text-white border-status-hallucinated' : 'border-border-light text-text-medium hover:border-status-hallucinated'}`}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* Final report after a decision */}
      {decision && !editing && !reviewing && (
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <p className="text-xs font-semibold text-text-medium uppercase tracking-wide">Final Report</p>
            <span className="inline-flex items-center gap-1 text-[0.6875rem] font-semibold uppercase text-status-verified">
              <CheckCircle2 className="w-3 h-3" />
              {ACTION_LABELS[decision.action] || decision.action}
            </span>
          </div>
          <div className="bg-panel border border-border-light border-l-[3px] border-l-status-verified rounded-sm p-3 text-sm text-text-dark leading-relaxed whitespace-pre-wrap">
            {decision.finalReportText}
          </div>
          <p className="text-[0.6875rem] text-text-light mt-1">
            {decision.decidedBy?.fullName ? `By ${decision.decidedBy.fullName} · ` : ''}
            {decision.decidedAt ? new Date(decision.decidedAt).toLocaleString() : ''}
          </p>
          {decision.note && (
            <p className="text-xs text-text-medium mt-1">
              <span className="font-semibold">Note:</span> {decision.note}
            </p>
          )}
        </div>
      )}

      {/* Optional note for the decision */}
      {enabled && (
        <div>
          <label className="block text-xs font-semibold text-text-medium uppercase tracking-wide mb-1.5">
            Decision Note (optional)
          </label>
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={2000}
            placeholder="e.g. Effusion not visible on this view"
            className="w-full bg-input-bg border border-border-light rounded-sm px-3 py-2 text-sm text-text-dark placeholder:text-text-light
                       focus:outline-none focus:border-border-focus"
          />
        </div>
      )}

      {error && (
        <div className="flex items-start gap-2 p-2.5 bg-red-50 border border-red-200 rounded-sm text-xs text-status-hallucinated">
          <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {saved && !error && (
        <div className="flex items-center gap-2 p-2.5 bg-green-50 border border-green-200 rounded-sm text-xs text-status-verified">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>{saved}</span>
        </div>
      )}

      {/* Action buttons */}
      {editing ? (
        <div className="space-y-2">
          <button
            onClick={() => submit('overruled', draft)}
            disabled={!draft.trim() || !!saving}
            className={`w-full py-2.5 bg-chrome-section text-white text-xs font-semibold uppercase tracking-wider rounded
                       border-2 border-chrome-section-alt hover:bg-chrome-section-alt transition-colors flex items-center justify-center gap-2 ${disabledClass}`}
          >
            {saving === 'overruled' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            Save Edited Report
          </button>
          <button
            onClick={() => setEditing(false)}
            disabled={!!saving}
            className={`w-full py-2.5 bg-panel text-text-medium text-xs font-semibold uppercase tracking-wider rounded
                       border-2 border-border-light hover:bg-row-hover transition-colors ${disabledClass}`}
          >
            Cancel
          </button>
        </div>
      ) : reviewing ? (
        <div className="space-y-2">
          <button
            onClick={saveReview}
            disabled={!!saving}
            className={`w-full py-2.5 bg-chrome-section text-white text-xs font-semibold uppercase tracking-wider rounded
                       border-2 border-chrome-section-alt hover:bg-chrome-section-alt transition-colors flex items-center justify-center gap-2 ${disabledClass}`}
          >
            {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            Save Reviewed Report
          </button>
          <button
            onClick={() => setReviewing(false)}
            disabled={!!saving}
            className={`w-full py-2.5 bg-panel text-text-medium text-xs font-semibold uppercase tracking-wider rounded
                       border-2 border-border-light hover:bg-row-hover transition-colors ${disabledClass}`}
          >
            Cancel
          </button>
        </div>
      ) : (
        <div className="space-y-2">
          <button
            onClick={() => submit('accepted')}
            disabled={!enabled || !correctedReport || !!saving}
            title={!correctedReport ? 'There is no AI corrected draft to accept' : undefined}
            className={`w-full py-2.5 bg-chrome-section text-white text-xs font-semibold uppercase tracking-wider rounded
                       border-2 border-chrome-section-alt hover:bg-chrome-section-alt transition-colors flex items-center justify-center gap-2 ${disabledClass}`}
          >
            {saving === 'accepted' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            Accept Suggestion
          </button>
          {changeCount > 1 && (
            <button
              onClick={startReview}
              disabled={!enabled || !!saving}
              className={`w-full py-2.5 bg-panel text-chrome-section text-xs font-semibold uppercase tracking-wider rounded
                         border-2 border-chrome-section-alt hover:bg-row-selected transition-colors flex items-center justify-center gap-2 ${disabledClass}`}
            >
              <ListChecks className="w-3.5 h-3.5" />
              Review Changes One by One
            </button>
          )}
          <button
            onClick={startEditing}
            disabled={!enabled || !!saving}
            className={`w-full py-2.5 bg-panel text-chrome-section text-xs font-semibold uppercase tracking-wider rounded
                       border-2 border-chrome-section-alt hover:bg-row-selected transition-colors ${disabledClass}`}
          >
            Overrule & Edit
          </button>
          <button
            onClick={markValid}
            disabled={!enabled || !!saving}
            className={`w-full py-2.5 bg-panel text-status-mismatch text-xs font-semibold uppercase tracking-wider rounded
                       border-2 border-status-mismatch hover:bg-orange-50 transition-colors flex items-center justify-center gap-2 ${disabledClass}`}
          >
            {saving === 'marked_valid' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            Mark as Valid Clinical Finding
          </button>
          {!enabled && (
            <p className="flex items-center gap-1.5 text-[0.6875rem] text-text-light">
              <Lock className="w-3 h-3" />
              {readOnlyReason}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
