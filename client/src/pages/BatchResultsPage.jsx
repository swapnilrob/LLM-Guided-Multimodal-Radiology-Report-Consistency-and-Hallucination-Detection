import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Loader2, AlertCircle, ChevronRight } from 'lucide-react';
import Layout from '../components/layout/Layout';
import SectionHeader from '../components/common/SectionHeader';
import StatusBadge from '../components/common/StatusBadge';
import { getBatchById } from '../api/batchApi';
import { connectSocket } from '../utils/socket';

const STATUS_LABELS = {
  processing: 'Queued',
  extracting_claims: 'Extracting claims',
  detecting_hallucinations: 'Detecting hallucinations',
  checking_consistency: 'Checking consistency',
  generating_correction: 'Generating correction',
  complete: 'Complete',
  failed: 'Failed',
};

const scoreClass = (score) =>
  score <= 35 ? 'text-status-hallucinated' : score <= 65 ? 'text-status-mismatch' : 'text-status-verified';

/**
 * F11 — batch results dashboard: every report of the batch, ranked by
 * reliability score (lowest first). Updates live over Socket.io, with a slow
 * poll as a fallback.
 */
export default function BatchResultsPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [batch, setBatch] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const loadingRef = useRef(false);

  const load = useCallback(async () => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    try {
      const data = await getBatchById(id);
      setBatch(data.batch);
      setError('');
    } catch (err) {
      setError(err.response?.status === 404 ? 'Batch not found.' : 'Could not load the batch.');
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }, [id]);

  const finished = batch && batch.progress.pending === 0;

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (finished) return undefined;
    const interval = setInterval(load, 20000);
    const socket = connectSocket();
    const onStatus = (event) => {
      if (event?.batchId === id) load();
    };
    socket.on('analysis_status', onStatus);
    return () => {
      clearInterval(interval);
      socket.off('analysis_status', onStatus);
    };
  }, [finished, load, id]);

  if (loading) {
    return (
      <Layout>
        <div className="flex justify-center items-center h-96">
          <Loader2 className="w-8 h-8 text-accent-teal animate-spin" />
        </div>
      </Layout>
    );
  }

  if (error || !batch) {
    return (
      <Layout>
        <div className="flex flex-col items-center justify-center h-96">
          <AlertCircle className="w-8 h-8 text-status-hallucinated mb-3" />
          <p className="text-sm font-medium text-text-dark">{error || 'Something went wrong'}</p>
          <button onClick={() => navigate('/batch')} className="mt-4 text-sm text-accent-teal hover:underline">
            Back to batches
          </button>
        </div>
      </Layout>
    );
  }

  const { progress } = batch;
  const done = progress.complete + progress.failed;
  const percent = progress.total ? Math.round((done / progress.total) * 100) : 0;

  return (
    <Layout>
      <div className="max-w-5xl mx-auto space-y-4">
        <div className="flex items-center gap-3">
          <button onClick={() => navigate('/batch')} className="p-1.5 text-text-medium hover:text-text-dark" aria-label="Back to batches">
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div>
            <h1 className="text-lg font-bold text-text-dark">{batch.name || 'Batch results'}</h1>
            <p className="text-xs text-text-medium">
              Started {new Date(batch.createdAt).toLocaleString()}
              {batch.completedAt ? ` · finished ${new Date(batch.completedAt).toLocaleString()}` : ''}
            </p>
          </div>
        </div>

        <div className="bg-panel rounded border border-border-light p-4">
          <div className="flex items-center justify-between text-xs text-text-medium mb-2">
            <span>
              {done} of {progress.total} processed · {progress.complete} complete
              {progress.failed ? ` · ${progress.failed} failed` : ''}
            </span>
            <span className="font-mono">{percent}%</span>
          </div>
          <div className="w-full h-2 bg-input-bg rounded-full overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-700 ${finished ? 'bg-status-verified' : 'bg-accent-teal'}`}
              style={{ width: `${percent}%` }}
            />
          </div>
          {!finished && (
            <p className="text-xs text-text-light mt-2 flex items-center gap-1.5">
              <Loader2 className="w-3 h-3 animate-spin" />
              Reports are analysed one after another; this page updates automatically.
            </p>
          )}
        </div>

        <div className="bg-panel rounded border border-border-light overflow-hidden">
          <SectionHeader number="" title="RESULTS — RANKED BY RELIABILITY SCORE (LOWEST FIRST)" />
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border-light bg-input-bg text-xs text-text-medium">
                  <th className="text-left font-semibold px-4 py-2">Rank</th>
                  <th className="text-left font-semibold px-4 py-2">Pair</th>
                  <th className="text-left font-semibold px-4 py-2">Reliability</th>
                  <th className="text-left font-semibold px-4 py-2">Hallucinations</th>
                  <th className="text-left font-semibold px-4 py-2">Violations</th>
                  <th className="text-left font-semibold px-4 py-2">Status</th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody>
                {batch.items.map((item, index) => {
                  const complete = item.status === 'complete';
                  return (
                    <tr
                      key={item._id}
                      onClick={() => navigate(complete ? `/results/${item._id}` : `/processing/${item._id}`)}
                      className="border-b border-border-light last:border-b-0 hover:bg-row-hover cursor-pointer"
                    >
                      <td className="px-4 py-3 font-mono text-xs text-text-medium">{complete ? index + 1 : '—'}</td>
                      <td className="px-4 py-3 font-mono text-xs text-text-medium">#{item.batchPosition}</td>
                      <td className="px-4 py-3">
                        {complete && typeof item.reliabilityScore === 'number' ? (
                          <span className={`font-bold ${scoreClass(item.reliabilityScore)}`}>{item.reliabilityScore}</span>
                        ) : (
                          <span className="text-text-light">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {complete ? (
                          <span className={item.hallucinationCount > 0 ? 'font-bold text-status-hallucinated' : 'text-status-verified'}>
                            {item.hallucinationCount}/{item.claimCount}
                          </span>
                        ) : '—'}
                      </td>
                      <td className="px-4 py-3">{complete ? item.violationCount : '—'}</td>
                      <td className="px-4 py-3">
                        {complete ? (
                          <StatusBadge status={item.hallucinationCount > 0 ? 'hallucinated' : item.violationCount > 0 ? 'mismatch' : 'verified'} count={item.hallucinationCount || item.violationCount} />
                        ) : item.status === 'failed' ? (
                          <span className="text-xs font-semibold text-status-hallucinated" title={item.errorMessage || ''}>Failed</span>
                        ) : (
                          <span className="text-xs text-text-medium">{STATUS_LABELS[item.status] || item.status}</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right"><ChevronRight className="w-4 h-4 text-text-light inline" /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {batch.items.length === 0 && <p className="p-4 text-sm text-text-light">All analyses of this batch were deleted.</p>}
        </div>
      </div>
    </Layout>
  );
}
