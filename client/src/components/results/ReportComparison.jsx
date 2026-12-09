import { useState } from 'react';
import { Loader2, CheckCircle2, AlertCircle, Lock } from 'lucide-react';

const ACTION_LABELS = {
  accepted: 'AI suggestion accepted',
  overruled: 'Overruled — clinician edit',
  marked_valid: 'Marked as valid clinical finding',
};

/**
 * Panel 3 — Interactive Correction & Decision (H1 / F10).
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
  const [draft, setDraft] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(null); // action being saved
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');

  const enabled = canDecide && typeof onDecide === 'function';

  const submit = async (action, finalReportText) => {
    if (!enabled) return;
    setError('');
    setSaved('');
    setSaving(action);
    try {
      await onDecide({ action, finalReportText, note: note.trim() || undefined });
      setEditing(false);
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
    setDraft(
      decision?.action === 'overruled'
        ? decision.finalReportText
        : correctedReport || originalReport || ''
    );
    setEditing(true);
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

  return (
    <div className="space-y-4">
      {/* Original report */}
      <div>
        <p className="text-xs font-semibold text-text-medium uppercase tracking-wide mb-1.5">
          Original Report Text
        </p>
        <div className="bg-input-bg border border-border-light rounded-sm p-3 text-sm text-text-dark leading-relaxed whitespace-pre-wrap">
          {originalReport || 'No report text available.'}
        </div>
      </div>

      {/* Corrected report, or the editor while overruling */}
      <div>
        <p className="text-xs font-semibold text-text-medium uppercase tracking-wide mb-1.5">
          {editing ? 'Edit Final Report' : 'AI Corrected Draft'}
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
          <div className="bg-input-bg border border-border-light border-l-[3px] border-l-accent-teal rounded-sm p-3 text-sm text-text-dark leading-relaxed whitespace-pre-wrap">
            {correctedReport || 'No corrected report generated — no claims were flagged.'}
          </div>
        )}
      </div>

      {/* Final report after a decision */}
      {decision && !editing && (
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <p className="text-xs font-semibold text-text-medium uppercase tracking-wide">Final Report</p>
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase text-status-verified">
              <CheckCircle2 className="w-3 h-3" />
              {ACTION_LABELS[decision.action] || decision.action}
            </span>
          </div>
          <div className="bg-panel border border-border-light border-l-[3px] border-l-status-verified rounded-sm p-3 text-sm text-text-dark leading-relaxed whitespace-pre-wrap">
            {decision.finalReportText}
          </div>
          <p className="text-[11px] text-text-light mt-1">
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
            <p className="flex items-center gap-1.5 text-[11px] text-text-light">
              <Lock className="w-3 h-3" />
              {readOnlyReason}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
