import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Loader2 } from 'lucide-react';
import Layout from '../components/layout/Layout';
import SectionHeader from '../components/common/SectionHeader';
import StatusBadge from '../components/common/StatusBadge';
import { getAnalysisById } from '../api/analysisApi';
import { useAuth } from '../context/AuthContext';
import { buildChanges } from '../utils/textDiff';

const count = (a, verdict) => a.claims.filter((c) => c.verdict === verdict).length;
const ROWS = [
  { label: 'Reliability score', value: (a) => a.reliabilityScore ?? null, better: 1 },
  { label: 'Claims', value: (a) => a.claims.length },
  { label: 'Verified', value: (a) => count(a, 'supported') },
  { label: 'Uncertain', value: (a) => count(a, 'uncertain'), better: -1 },
  { label: 'Hallucinated', value: (a) => count(a, 'hallucinated'), better: -1 },
  { label: 'Location errors', value: (a) => a.claims.filter((c) => c.locationCheck?.status === 'incorrect').length, better: -1 },
  { label: 'Consistency violations', value: (a) => a.consistencyViolations.length, better: -1 },
];
const badge = { supported: 'verified', hallucinated: 'hallucinated', uncertain: 'uncertain' };

/** F12 — two analyses side by side, the older one on the left. */
export default function ComparePage() {
  const { first, second } = useParams();
  const { token } = useAuth();
  const navigate = useNavigate();
  const [pair, setPair] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    Promise.all([getAnalysisById(token, first), getAnalysisById(token, second)])
      .then((data) => {
        if (!active) return;
        setPair(data.map((d) => d.analysis).sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt)));
      })
      .catch(() => active && setError('These analyses could not be loaded.'));
    return () => {
      active = false;
    };
    // The token is renewed every few minutes; that is no reason to load again
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [first, second]);

  const segments = useMemo(
    () => (pair ? buildChanges(pair[0].originalReportText || '', pair[1].originalReportText || '') : []),
    [pair]
  );

  return (
    <Layout>
      <div className="space-y-3">
        <div className="flex items-center gap-3">
          <button onClick={() => navigate('/history')} aria-label="Back to history" className="p-1.5 text-text-medium hover:text-text-dark">
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h1 className="text-lg font-bold text-text-dark">Compare Analyses</h1>
        </div>
        {error && <p role="alert" className="text-sm text-status-hallucinated">{error}</p>}
        {!pair && !error && <div className="flex justify-center py-20"><Loader2 className="w-6 h-6 text-accent-teal animate-spin" /></div>}
        {pair && (
          <>
            <div className="bg-panel rounded border border-border-light overflow-x-auto">
              <SectionHeader number="1" title="RESULTS" />
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border-light text-left text-xs text-text-medium">
                    <th className="px-4 py-2.5 font-semibold">Measure</th>
                    {pair.map((a, i) => (
                      <th key={a._id} className="px-4 py-2.5 font-semibold">
                        <Link to={`/results/${a._id}`} className="text-accent-teal hover:underline">{i === 0 ? 'Earlier' : 'Later'}: {new Date(a.createdAt).toLocaleString()}</Link>
                      </th>
                    ))}
                    <th className="px-4 py-2.5 font-semibold">Change</th>
                  </tr>
                </thead>
                <tbody>
                  {ROWS.map(({ label, value, better }) => {
                    const [a, b] = pair.map(value);
                    const change = a === null || b === null ? null : b - a;
                    const color = !change || !better ? 'text-text-medium' : change * better > 0 ? 'text-status-verified' : 'text-status-hallucinated';
                    return (
                      <tr key={label} className="border-b border-border-light last:border-b-0">
                        <td className="px-4 py-2 text-text-dark">{label}</td>
                        <td className="px-4 py-2 font-mono text-text-dark">{a ?? '—'}</td>
                        <td className="px-4 py-2 font-mono text-text-dark">{b ?? '—'}</td>
                        <td className={`px-4 py-2 font-mono font-bold ${color}`}>{change === null ? '—' : change > 0 ? `+${change}` : change}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {pair.map((a, side) => (
                <div key={a._id} className="bg-panel rounded border border-border-light overflow-hidden">
                  <SectionHeader number={side + 2} title={side === 0 ? 'EARLIER REPORT' : 'LATER REPORT'} />
                  <div className="p-4 space-y-4">
                    <p className="text-sm text-text-dark leading-relaxed whitespace-pre-wrap bg-input-bg border border-border-light rounded-sm p-3">
                      {segments.map((s, i) => {
                        if (s.type === 'equal') return <span key={i}>{s.text}</span>;
                        const part = side === 0 ? s.removed : s.added;
                        return part ? <mark key={i} className={side === 0 ? 'bg-red-100 text-status-hallucinated' : 'bg-green-100 text-status-verified'}>{part}</mark> : null;
                      })}
                    </p>
                    <ul className="divide-y divide-border-light border border-border-light rounded-sm">
                      {a.claims.map((c) => (
                        <li key={c._id} className="flex items-center gap-3 px-3 py-2">
                          <span className="flex-1 text-sm text-text-dark">{c.text}</span>
                          <StatusBadge status={badge[c.verdict]} />
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </Layout>
  );
}
