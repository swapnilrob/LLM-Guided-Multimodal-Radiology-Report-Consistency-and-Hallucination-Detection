import { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  ArrowLeft, Loader2, AlertCircle, Download, Share2,
  CheckCircle2, XCircle, AlertTriangle, Users, Info, Layers,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { getAnalysisById, updateDecision, updateAnalysisTeam } from '../api/analysisApi';
import { getFeedbackForAnalysis, getAnnotations, createAnnotation } from '../api/collaborationApi';
import { getMyTeams } from '../api/teamApi';
import { exportAnalysisPdf } from '../utils/exportPdf';
import Layout from '../components/layout/Layout';
import SectionHeader from '../components/common/SectionHeader';
import ReliabilityGauge from '../components/common/ReliabilityGauge';
import StatusBadge from '../components/common/StatusBadge';
import ClaimRow from '../components/results/ClaimRow';
import ReportComparison from '../components/results/ReportComparison';
import ImageViewer from '../components/results/ImageViewer';
import ShareModal from '../components/results/ShareModal';
import CommentPanel from '../components/results/CommentPanel';

export default function ResultsPage() {
  const { id } = useParams();
  const { token, user, logout } = useAuth();
  const navigate = useNavigate();

  const [analysis, setAnalysis] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedClaim, setSelectedClaim] = useState(null);
  const [showShareModal, setShowShareModal] = useState(false);
  const [userFeedbacks, setUserFeedbacks] = useState({});
  const [access, setAccess] = useState(null);
  const [annotations, setAnnotations] = useState([]);
  const [myTeams, setMyTeams] = useState([]);
  const [teamSaving, setTeamSaving] = useState(false);
  const [teamError, setTeamError] = useState('');

  const userId = user?._id;
  const loadedFor = useRef(null);

  useEffect(() => {
    const fetchData = async () => {
      try {
        const data = await getAnalysisById(token, id);
        const accessInfo = data.access || { role: 'owner', canWrite: true, canDecide: true, canManage: true };
        setAnalysis(data.analysis || data);
        setAccess(accessInfo);

        // Load existing feedback (F44) and annotations (F41) — non-critical
        const [fbData, annData, teamData] = await Promise.all([
          getFeedbackForAnalysis(id).catch(() => null),
          getAnnotations(id).catch(() => null),
          accessInfo.canManage ? getMyTeams().catch(() => null) : Promise.resolve(null),
        ]);

        const fbMap = {};
        (fbData?.feedbacks || []).forEach((fb) => {
          if (String(fb.user?._id || fb.user) === String(userId)) {
            fbMap[fb.claimId] = fb.verdict;
          }
        });
        setUserFeedbacks(fbMap);
        setAnnotations(annData?.annotations || []);
        setMyTeams(teamData?.teams || []);
      } catch (err) {
        console.error('Failed to fetch analysis:', err);
        if (err.response?.status === 401) { logout({ skipServer: true }); return; }
        if (err.response?.status === 404) { setError('Analysis not found.'); }
        else { setError('Failed to load analysis. Please try again.'); }
      } finally {
        setLoading(false);
      }
    };

    // The token changes every 15 minutes (refresh); load once per analysis id
    if (!token || !id || loadedFor.current === id) return;
    loadedFor.current = id;
    setLoading(true);
    setError('');
    setAnalysis(null);
    fetchData();
  }, [token, id, userId, logout]);

  // H1 — Accept / Overrule & Edit / Mark as Valid
  const handleDecision = async (decision) => {
    const data = await updateDecision(id, decision);
    setAnalysis(data.analysis);
  };

  // M18 — save the current clinician's annotation for one claim
  const handleAnnotate = async (claimId, { status, note }) => {
    const data = await createAnnotation({ analysisId: id, claimId, status, note });
    setAnnotations((prev) => [
      data.annotation,
      ...prev.filter((a) => a._id !== data.annotation._id),
    ]);
  };

  // H7 — add the analysis to a team workspace, or remove it
  const handleTeamChange = async (teamId) => {
    setTeamSaving(true);
    setTeamError('');
    try {
      const data = await updateAnalysisTeam(id, teamId || null);
      setAnalysis((prev) => ({ ...prev, team: data.team }));
    } catch (err) {
      setTeamError(err.response?.data?.message || 'Could not change the team.');
    } finally {
      setTeamSaving(false);
    }
  };

  if (loading) {
    return (
      <Layout>
        <div className="flex flex-col items-center justify-center h-96">
          <Loader2 className="w-8 h-8 text-accent-teal animate-spin mb-3" />
          <p className="text-sm text-text-medium">Loading analysis results...</p>
        </div>
      </Layout>
    );
  }

  if (error || !analysis) {
    return (
      <Layout>
        <div className="flex flex-col items-center justify-center h-96">
          <AlertCircle className="w-8 h-8 text-status-hallucinated mb-3" />
          <p className="text-sm font-medium text-text-dark">{error || 'Something went wrong'}</p>
          <button onClick={() => navigate('/')} className="mt-4 text-sm text-accent-teal hover:underline">
            Back to Dashboard
          </button>
        </div>
      </Layout>
    );
  }

  const claims = analysis.claims || [];
  const consistencyViolations = analysis.consistencyViolations || [];
  const reportText = analysis.reportText || analysis.originalReportText || analysis.report || '';
  const correctedReport = analysis.correctedReportText || analysis.correctedReport || '';
  const reliabilityScore = analysis.reliabilityScore ?? 0;
  const imageUrl = analysis.imageUrl || analysis.image?.url || '';

  const isOwner = access?.role === 'owner';
  const canWrite = !!access?.canWrite;
  const canAnnotate = canWrite && ['clinician', 'admin'].includes(user?.role);
  const currentTeamId = analysis.team?._id || analysis.team || '';
  const annotationsFor = (claimId) => annotations.filter((a) => String(a.claimId) === String(claimId));

  const supportedCount = claims.filter((c) => c.verdict === 'supported').length;
  const hallucinatedCount = claims.filter((c) => c.verdict === 'hallucinated').length;
  const uncertainCount = claims.filter((c) => c.verdict === 'uncertain').length;

  return (
    <Layout>
      <div className="space-y-3">
        {/* Top Bar */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <button onClick={() => navigate('/')} className="p-1.5 text-text-medium hover:text-text-dark transition-colors">
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div>
              <h1 className="text-lg font-bold text-text-dark">Analysis Results</h1>
              <p className="text-xs text-text-medium">
                {analysis.createdAt
                  ? new Date(analysis.createdAt).toLocaleString('en-US', {
                      month: 'short', day: 'numeric', year: 'numeric',
                      hour: '2-digit', minute: '2-digit',
                    })
                  : ''}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {isOwner && analysis.batch && (
              <button
                onClick={() => navigate(`/batch/${analysis.batch._id || analysis.batch}`)}
                className="flex items-center gap-1.5 px-3 py-1.5 border border-border-light rounded text-xs font-medium text-text-medium hover:text-text-dark hover:border-accent-teal transition-colors"
              >
                <Layers className="w-3.5 h-3.5" />
                Batch
              </button>
            )}
            <button
              onClick={() => exportAnalysisPdf(analysis, { user, annotations })}
              className="flex items-center gap-1.5 px-3 py-1.5 border border-border-light rounded text-xs font-medium text-text-medium hover:text-text-dark hover:border-accent-teal transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              Export PDF
            </button>
            {access?.canManage && (
              <button
                onClick={() => setShowShareModal(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 border border-border-light rounded text-xs font-medium text-text-medium hover:text-text-dark hover:border-accent-teal transition-colors"
              >
                <Share2 className="w-3.5 h-3.5" />
                Share
              </button>
            )}
          </div>
        </div>

        {/* Who can see this analysis */}
        {!isOwner && access && (
          <div className="flex items-center gap-2 px-3 py-2 bg-row-selected border border-border-light rounded-sm text-xs text-text-dark">
            <Info className="w-3.5 h-3.5 text-accent-teal shrink-0" />
            {access.role === 'team'
              ? `Team analysis${analysis.team?.name ? ` (${analysis.team.name})` : ''} — owned by ${analysis.user?.fullName || 'another member'}. You can comment; only the owner can record the final decision.`
              : `Shared with you by ${analysis.user?.fullName || 'the owner'} — ${canWrite ? 'you can comment' : 'view only'}.`}
          </div>
        )}

        {/* Three-Panel Layout */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
          {/* PANEL 1 — INPUT & ANALYSIS */}
          <div className="lg:col-span-3 space-y-3">
            <div className="bg-panel rounded border border-border-light overflow-hidden">
              <SectionHeader number="1" title="INPUT & ANALYSIS" />
              <div className="p-3 space-y-4">
                <ImageViewer imageUrl={imageUrl} claims={claims} selectedClaim={selectedClaim} onClaimSelect={setSelectedClaim} />
                <div>
                  <p className="text-xs font-semibold text-text-medium uppercase tracking-wide mb-1.5">AI Generated Report</p>
                  <div className="bg-input-bg border border-border-light rounded-sm p-2.5 text-xs text-text-dark leading-relaxed max-h-40 overflow-y-auto whitespace-pre-wrap">
                    {reportText || 'No report text.'}
                  </div>
                </div>
                <div>
                  <p className="text-xs font-semibold text-text-dark uppercase tracking-wide mb-2 pt-2 border-t border-border-light">Analysis Summary</p>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-text-medium">Claims Extracted</span>
                      <span className="font-bold text-text-dark">{claims.length}</span>
                    </div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-text-medium flex items-center gap-1"><CheckCircle2 className="w-3 h-3 text-status-verified" />Supported</span>
                      <span className="font-bold text-status-verified">{supportedCount}</span>
                    </div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-text-medium flex items-center gap-1"><XCircle className="w-3 h-3 text-status-hallucinated" />Hallucinated</span>
                      <span className="font-bold text-status-hallucinated">{hallucinatedCount}</span>
                    </div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-text-medium flex items-center gap-1"><AlertTriangle className="w-3 h-3 text-status-uncertain" />Uncertain</span>
                      <span className="font-bold text-status-uncertain">{uncertainCount}</span>
                    </div>
                    <div className="flex items-center justify-between text-xs pt-1.5 border-t border-border-light">
                      <span className="text-text-medium">Consistency Violations</span>
                      <span className={`font-bold ${consistencyViolations.length > 0 ? 'text-status-mismatch' : 'text-status-verified'}`}>
                        {consistencyViolations.length}
                      </span>
                    </div>
                  </div>
                </div>
                <div className="pt-2 border-t border-border-light">
                  <ReliabilityGauge score={reliabilityScore} />
                </div>
                {/* H7 — team workspace */}
                {isOwner && (
                  <div className="pt-2 border-t border-border-light">
                    <label className="flex items-center gap-1.5 text-xs font-semibold text-text-medium uppercase tracking-wide mb-1.5">
                      <Users className="w-3 h-3" />
                      Team Workspace
                    </label>
                    <select
                      value={currentTeamId}
                      onChange={(e) => handleTeamChange(e.target.value)}
                      disabled={teamSaving}
                      className="w-full px-2 py-1.5 text-xs border border-border-light rounded-sm bg-input-bg text-text-dark focus:outline-none focus:border-border-focus disabled:opacity-50"
                    >
                      <option value="">Private (not shared with a team)</option>
                      {myTeams.map((t) => (
                        <option key={t._id} value={t._id}>{t.name}</option>
                      ))}
                    </select>
                    {teamError && <p className="text-xs text-status-hallucinated mt-1">{teamError}</p>}
                    {myTeams.length === 0 && (
                      <p className="text-[11px] text-text-light mt-1">Create or join a team on the Teams page to share analyses with it.</p>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* PANEL 2 — CLAIM VERIFICATION */}
          <div className="lg:col-span-6 space-y-3">
            <div className="bg-panel rounded border border-border-light overflow-hidden">
              <SectionHeader number="2" title="MULTIMODAL CLAIM VERIFICATION" />
              <div className="flex items-center gap-3 px-4 py-2 border-b border-border-light bg-input-bg">
                <div className="w-4" />
                <span className="font-mono text-xs text-text-medium w-10">ID</span>
                <span className="flex-1 text-xs font-semibold text-text-medium">Claim</span>
                <span className="text-xs font-semibold text-text-medium w-12 text-right">Risk</span>
                <span className="text-xs font-semibold text-text-medium w-48 text-right">Status</span>
              </div>
              {claims.length > 0 ? (
                <div>
                  {claims.map((claim, index) => (
                    <ClaimRow
                      key={claim._id || index}
                      claim={claim}
                      index={index}
                      isSelected={selectedClaim === index}
                      onSelect={setSelectedClaim}
                      analysisId={analysis._id}
                      userFeedback={userFeedbacks[claim._id] || null}
                      canGiveFeedback={canWrite}
                      annotations={annotationsFor(claim._id)}
                      canAnnotate={canAnnotate}
                      onAnnotate={handleAnnotate}
                      currentUserId={user?._id}
                    />
                  ))}
                </div>
              ) : (
                <div className="flex items-center justify-center py-8">
                  <p className="text-sm text-text-light">No claims extracted.</p>
                </div>
              )}
            </div>

            {consistencyViolations.length > 0 && (
              <div className="bg-panel rounded border border-border-light overflow-hidden">
                <div className="px-4 py-2.5 border-b border-border-light flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-text-dark">Consistency Violations</h3>
                  <StatusBadge status="mismatch" count={consistencyViolations.length} />
                </div>
                <div className="divide-y divide-border-light">
                  {consistencyViolations.map((violation, index) => (
                    <div key={index} className="p-4">
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div>
                          <p className="text-xs font-semibold text-text-medium uppercase tracking-wide mb-1">
                            {violation.source === 'pairwise' ? 'Statement A' : 'Findings Section'}
                          </p>
                          <div className="bg-red-50 border border-red-200 rounded-sm p-2.5 text-sm text-text-dark">
                            {violation.findingsText || violation.findingsSentence || violation.findings || 'N/A'}
                          </div>
                        </div>
                        <div>
                          <p className="text-xs font-semibold text-text-medium uppercase tracking-wide mb-1">
                            {violation.source === 'pairwise' ? 'Statement B' : 'Impression Section'}
                          </p>
                          <div className="bg-orange-50 border border-orange-200 rounded-sm p-2.5 text-sm text-text-dark">
                            {violation.impressionText || violation.impressionSentence || violation.impression || 'N/A'}
                          </div>
                        </div>
                      </div>
                      {violation.explanation && (
                        <p className="mt-2 text-xs text-text-medium leading-relaxed">{violation.explanation}</p>
                      )}
                      {violation.source === 'pairwise' && (
                        <p className="mt-1 text-[11px] text-text-light">
                          Found by pairwise claim comparison{violation.votes ? ` · ${violation.votes} vote${violation.votes === 1 ? '' : 's'}` : ''}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* PANEL 3 — CORRECTION & DECISION */}
          <div className="lg:col-span-3">
            <div className="bg-panel rounded border border-border-light overflow-hidden">
              <SectionHeader number="3" title="INTERACTIVE CORRECTION & DECISION" />
              <div className="p-3">
                <ReportComparison
                  originalReport={reportText}
                  correctedReport={correctedReport}
                  decision={analysis.clinicianDecision || null}
                  canDecide={!!access?.canDecide && analysis.status === 'complete'}
                  readOnlyReason={
                    analysis.status !== 'complete'
                      ? 'A decision can be recorded once the analysis is complete.'
                      : 'Only the owner of this analysis can record a decision.'
                  }
                  onDecide={handleDecision}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Comments Section — below the three-panel grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
          <div className="lg:col-span-6 lg:col-start-4">
            <CommentPanel analysisId={analysis._id} canPost={canWrite} />
          </div>
        </div>
      </div>

      {/* Share Modal */}
      {showShareModal && (
        <ShareModal analysisId={analysis._id} onClose={() => setShowShareModal(false)} />
      )}
    </Layout>
  );
}