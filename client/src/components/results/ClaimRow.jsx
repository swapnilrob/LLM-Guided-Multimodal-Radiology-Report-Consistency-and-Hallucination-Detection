import { useState } from 'react';
import { ChevronDown, ChevronRight, MapPin, MapPinOff, ThumbsUp, ThumbsDown, Loader2, Stethoscope, HelpCircle, Gauge } from 'lucide-react';
import StatusBadge from '../common/StatusBadge';
import HelpTip from '../help/HelpTip';
import { submitFeedback } from '../../api/collaborationApi';

// F09 — below this self-agreement a verdict is shown as low-confidence
const LOW_CONFIDENCE = 0.7;

const pct = (x) => `${Math.round(x * 100)}%`;

const ANNOTATION_STATUS = {
  confirmed: { label: 'Confirmed', className: 'bg-status-verified text-white' },
  dismissed: { label: 'Dismissed', className: 'bg-text-medium text-white' },
  needs_review: { label: 'Needs review', className: 'bg-status-mismatch text-white' },
};

/**
 * Props added for M18 (clinician annotations):
 *   annotations    annotations for this claim (from GET /collaboration/annotations/:id)
 *   canAnnotate    true for clinicians/admins with write access
 *   onAnnotate     async (claimId, { status, note }) => void
 *   currentUserId  used to pre-fill the user's own annotation
 *   canGiveFeedback  false hides the Agree/Disagree buttons (view-only access)
 */
export default function ClaimRow({
  claim,
  index,
  isSelected,
  onSelect,
  analysisId,
  userFeedback,
  annotations = [],
  canAnnotate = false,
  onAnnotate,
  currentUserId,
  canGiveFeedback = true,
}) {
  const [expanded, setExpanded] = useState(false);
  const [feedbackState, setFeedbackState] = useState(userFeedback || null); // 'thumbs_up' | 'thumbs_down' | null
  const [correctionText, setCorrectionText] = useState('');
  const [showCorrectionInput, setShowCorrectionInput] = useState(false);
  const [feedbackLoading, setFeedbackLoading] = useState(false);

  // M18 — clinician annotation form (pre-filled with the user's own annotation)
  const ownAnnotation = annotations.find(
    (a) => String(a.clinician?._id || a.clinician) === String(currentUserId)
  );
  const [annotationStatus, setAnnotationStatus] = useState(ownAnnotation?.status || 'confirmed');
  const [annotationNote, setAnnotationNote] = useState(ownAnnotation?.note || '');
  const [annotationSaving, setAnnotationSaving] = useState(false);
  const [annotationMessage, setAnnotationMessage] = useState('');

  const handleAnnotationSave = async () => {
    if (!onAnnotate || !claim._id) return;
    setAnnotationSaving(true);
    setAnnotationMessage('');
    try {
      await onAnnotate(claim._id, { status: annotationStatus, note: annotationNote.trim() || null });
      setAnnotationMessage('Annotation saved.');
    } catch (err) {
      setAnnotationMessage(err.response?.data?.message || 'Could not save the annotation.');
    } finally {
      setAnnotationSaving(false);
    }
  };

  const getStatus = () => {
    switch (claim.verdict) {
      case 'hallucinated': return 'hallucinated';
      case 'supported': return 'verified';
      case 'uncertain': return 'uncertain';
      default: return 'uncertain';
    }
  };

  const claimId = `C-${String(index + 1).padStart(2, '0')}`;

  // F09 — confidence from self-consistency sampling (null when not sampled)
  const hasConfidence = typeof claim.confidence === 'number';
  const lowConfidence = hasConfidence && claim.confidence < LOW_CONFIDENCE;
  const ci = claim.confidenceInterval;
  const confidenceText = hasConfidence
    ? `Confidence ${pct(claim.confidence)}${ci && typeof ci.low === 'number' ? ` (95% CI ${pct(ci.low)}–${pct(ci.high)})` : ''}`
    : 'Confidence not measured (only uncertain or borderline verdicts are re-checked)';

  const handleClick = () => {
    setExpanded(!expanded);
    if (onSelect) onSelect(index);
  };

  const getBorderColor = () => {
    switch (claim.verdict) {
      case 'hallucinated': return 'border-l-status-hallucinated';
      case 'supported': return 'border-l-status-verified';
      case 'uncertain': return 'border-l-status-uncertain';
      default: return 'border-l-border-light';
    }
  };

  const handleFeedback = async (verdict) => {
    if (!analysisId || !claim._id) return;
    setFeedbackLoading(true);
    try {
      await submitFeedback({
        analysisId,
        claimId: claim._id,
        verdict,
        correctionText: verdict === 'thumbs_down' ? correctionText : undefined,
      });
      setFeedbackState(verdict);
      if (verdict === 'thumbs_down') {
        setShowCorrectionInput(true);
      } else {
        setShowCorrectionInput(false);
      }
    } catch (err) {
      console.error('Feedback error:', err);
    } finally {
      setFeedbackLoading(false);
    }
  };

  const handleCorrectionSubmit = async () => {
    if (!correctionText.trim()) return;
    setFeedbackLoading(true);
    try {
      await submitFeedback({
        analysisId,
        claimId: claim._id,
        verdict: 'thumbs_down',
        correctionText,
      });
    } catch (err) {
      console.error('Correction error:', err);
    } finally {
      setFeedbackLoading(false);
    }
  };

  return (
    <div className={`${isSelected ? 'bg-row-selected' : ''}`}>
      {/* Main row */}
      <div
        onClick={handleClick}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            handleClick();
          }
        }}
        role="button"
        tabIndex={0}
        aria-expanded={expanded}
        className={`flex items-center gap-3 px-4 py-3 cursor-pointer transition-colors
                   border-b border-border-light
                   ${isSelected ? 'bg-row-selected' : 'hover:bg-row-hover'}
                   ${isSelected ? 'border-l-[3px] border-l-accent-teal' : ''}`}
      >
        <div className="text-text-light shrink-0">
          {expanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
        </div>

        <span className="font-mono text-xs text-text-medium w-10 shrink-0">{claimId}</span>

        <p className="flex-1 text-sm text-text-dark min-w-0">
          {claim.claimText || claim.text || claim.claim || 'No claim text'}
          {/* F04 — kept apart from the verdict */}
          {claim.locationCheck?.status === 'incorrect' && (
            <span className="inline-flex items-center gap-1 ml-2 px-1.5 text-xs font-semibold border border-status-mismatch text-status-mismatch rounded-sm whitespace-nowrap">
              <MapPinOff className="w-3 h-3" />Location error
            </span>
          )}
        </p>

        {claim.riskScore !== undefined && claim.riskScore !== null && (
          <span
            title={confidenceText}
            className={`inline-flex items-center justify-end gap-0.5 text-xs font-bold shrink-0 w-12 ${
              claim.riskScore >= 70
                ? 'text-status-hallucinated'
                : claim.riskScore >= 40
                ? 'text-status-mismatch'
                : 'text-status-verified'
            } ${lowConfidence ? 'underline decoration-dashed underline-offset-2' : ''}`}
          >
            {claim.riskScore}%
            {lowConfidence && <HelpCircle className="w-3 h-3 text-status-mismatch" aria-label="Low confidence" />}
          </span>
        )}

        <div className="shrink-0 sm:w-[13.5rem] flex justify-end">
          <StatusBadge status={getStatus()} />
        </div>
      </div>

      {/* Expanded detail panel */}
      {expanded && (
        <div className={`bg-input-bg border-b border-border-light border-l-[3px] ${getBorderColor()} px-4 py-3 ml-0`}>
          {claim.explanation && (
            <div className="mb-3">
              <p className="text-xs font-semibold text-text-medium uppercase tracking-wide mb-1">Explanation</p>
              <p className="text-sm text-text-dark leading-relaxed">{claim.explanation}</p>
            </div>
          )}

          {/* F09 — confidence and uncertainty */}
          <div
            className={`flex items-start gap-1.5 text-xs mb-2 ${
              lowConfidence ? 'p-2 border border-status-uncertain bg-yellow-50 rounded-sm text-text-dark' : 'text-text-medium'
            }`}
          >
            <Gauge className="w-3 h-3 mt-0.5 shrink-0" />
            <span>
              {confidenceText}
              {hasConfidence && claim.confidenceSamples ? ` · ${claim.confidenceSamples} samples` : ''}
              {lowConfidence && (
                <span className="block font-semibold mt-0.5">
                  Low-confidence verdict — the model disagreed with itself. Apply additional clinical judgment.
                </span>
              )}
            </span>
          </div>

          {claim.anatomicalRegion && (
            <div className="flex items-center gap-1.5 text-xs text-text-medium">
              <MapPin className="w-3 h-3" />
              <span>Region: {claim.anatomicalRegion}</span>
            </div>
          )}

          {/* F04 — location, reported separately from the finding */}
          {claim.locationCheck && (
            <div className={`mt-1 text-xs ${claim.locationCheck.status === 'incorrect' ? 'text-text-dark' : 'text-text-medium'}`}>
              <span className="font-semibold">
                Location: {{ correct: 'as described', incorrect: 'not as described', uncertain: 'cannot be confirmed' }[claim.locationCheck.status]}
              </span>
              <HelpTip term="location-error" />
              {claim.locationCheck.status === 'incorrect' && claim.locationCheck.observedRegion && ` Seen in: ${claim.locationCheck.observedRegion}.`}
              {claim.locationCheck.explanation && ` ${claim.locationCheck.explanation}`}
            </div>
          )}

          {typeof claim.boundingBox?.x === 'number' && (
            <div className="mt-2 text-xs text-text-light">
              Bounding box: x={claim.boundingBox.x}%, y={claim.boundingBox.y}%,
              w={claim.boundingBox.width}%, h={claim.boundingBox.height}%
            </div>
          )}

          {/* M18 — Clinician annotations */}
          {(annotations.length > 0 || canAnnotate) && (
            <div className="mt-3 pt-3 border-t border-border-light" onClick={(e) => e.stopPropagation()}>
              <p className="flex items-center gap-1.5 text-xs font-semibold text-text-medium uppercase tracking-wide mb-2">
                <Stethoscope className="w-3 h-3" />
                Clinician Annotations
              </p>

              {annotations.length > 0 && (
                <div className="space-y-1.5 mb-2">
                  {annotations.map((a) => {
                    const st = ANNOTATION_STATUS[a.status] || ANNOTATION_STATUS.needs_review;
                    return (
                      <div key={a._id} className="flex items-start gap-2 text-xs">
                        <span className={`px-2 py-0.5 rounded-full font-semibold uppercase text-[0.625rem] shrink-0 ${st.className}`}>
                          {st.label}
                        </span>
                        <span className="text-text-dark">
                          <span className="font-semibold">{a.clinician?.fullName || 'Clinician'}</span>
                          {a.note ? ` — ${a.note}` : ''}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}

              {canAnnotate && (
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={annotationStatus}
                    onChange={(e) => setAnnotationStatus(e.target.value)}
                    className="px-2 py-1.5 text-xs border border-border-light rounded bg-panel text-text-dark focus:outline-none focus:border-border-focus"
                  >
                    <option value="confirmed">Confirm AI verdict</option>
                    <option value="dismissed">Dismiss AI verdict</option>
                    <option value="needs_review">Needs review</option>
                  </select>
                  <input
                    type="text"
                    value={annotationNote}
                    onChange={(e) => setAnnotationNote(e.target.value)}
                    maxLength={2000}
                    placeholder="Clinical note (optional)"
                    className="flex-1 min-w-[140px] px-2 py-1.5 text-xs border border-border-light rounded bg-panel text-text-dark placeholder-text-light focus:outline-none focus:border-border-focus"
                  />
                  <button
                    onClick={handleAnnotationSave}
                    disabled={annotationSaving}
                    className="px-3 py-1.5 text-xs font-medium bg-chrome-section text-white rounded hover:bg-chrome-section-alt transition-colors disabled:opacity-50 flex items-center gap-1"
                  >
                    {annotationSaving && <Loader2 className="w-3 h-3 animate-spin" />}
                    {ownAnnotation ? 'Update' : 'Save'}
                  </button>
                  {annotationMessage && <span className="text-xs text-text-medium">{annotationMessage}</span>}
                </div>
              )}
            </div>
          )}

          {/* F44 — Feedback buttons */}
          {analysisId && claim._id && canGiveFeedback && (
            <div className="mt-3 pt-3 border-t border-border-light">
              <p className="text-xs font-semibold text-text-medium uppercase tracking-wide mb-2">
                Rate AI Verdict
              </p>
              <div className="flex items-center gap-2">
                <button
                  onClick={(e) => { e.stopPropagation(); handleFeedback('thumbs_up'); }}
                  disabled={feedbackLoading}
                  className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border transition-colors ${
                    feedbackState === 'thumbs_up'
                      ? 'bg-status-verified text-white border-status-verified'
                      : 'bg-panel text-text-medium border-border-light hover:border-status-verified hover:text-status-verified'
                  }`}
                >
                  {feedbackLoading && feedbackState !== 'thumbs_up' ? null : <ThumbsUp className="w-3 h-3" />}
                  Agree
                </button>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    if (feedbackState === 'thumbs_down') {
                      setShowCorrectionInput(!showCorrectionInput);
                    } else {
                      handleFeedback('thumbs_down');
                    }
                  }}
                  disabled={feedbackLoading}
                  className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border transition-colors ${
                    feedbackState === 'thumbs_down'
                      ? 'bg-status-hallucinated text-white border-status-hallucinated'
                      : 'bg-panel text-text-medium border-border-light hover:border-status-hallucinated hover:text-status-hallucinated'
                  }`}
                >
                  <ThumbsDown className="w-3 h-3" />
                  Disagree
                </button>
                {feedbackLoading && <Loader2 className="w-3.5 h-3.5 text-text-light animate-spin" />}
              </div>

              {/* Correction text input — shows when thumbs_down */}
              {showCorrectionInput && feedbackState === 'thumbs_down' && (
                <div className="mt-2">
                  <textarea
                    value={correctionText}
                    onChange={(e) => setCorrectionText(e.target.value)}
                    placeholder="Provide your correction or reasoning..."
                    rows={2}
                    className="w-full px-3 py-2 text-xs border border-border-light rounded bg-panel text-text-dark placeholder-text-light focus:outline-none focus:border-border-focus resize-none"
                    onClick={(e) => e.stopPropagation()}
                  />
                  <button
                    onClick={(e) => { e.stopPropagation(); handleCorrectionSubmit(); }}
                    disabled={!correctionText.trim() || feedbackLoading}
                    className="mt-1 px-3 py-1.5 text-xs font-medium bg-chrome-section text-white rounded hover:bg-chrome-section-alt transition-colors disabled:opacity-50"
                  >
                    Submit Correction
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}