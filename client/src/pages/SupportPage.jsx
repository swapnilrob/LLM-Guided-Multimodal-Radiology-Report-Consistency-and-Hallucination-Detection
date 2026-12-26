import { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, Loader2, Plus } from 'lucide-react';
import Layout from '../components/layout/Layout';
import SectionHeader from '../components/common/SectionHeader';
import ReportThread, { STATUS_LABEL, TYPE_LABEL } from '../components/common/ReportThread';
import ReportProblemModal from '../components/help/ReportProblemModal';
import { getMyBugReports, replyToBugReport } from '../api/bugReportApi';

/** F38 — the user's own bug reports with the replies of the admins. */
export default function SupportPage() {
  const [reports, setReports] = useState(null);
  const [error, setError] = useState('');
  const [openId, setOpenId] = useState(null);
  const [writing, setWriting] = useState(false);

  const load = () =>
    getMyBugReports()
      .then((data) => setReports(data.reports))
      .catch(() => setError('Your reports could not be loaded.'));
  useEffect(() => {
    load();
  }, []);

  const reply = async (id, text) => {
    const { report } = await replyToBugReport(id, text);
    setReports((prev) => prev.map((r) => (r._id === id ? report : r)));
  };

  return (
    <Layout>
      <div className="max-w-4xl mx-auto space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-text-dark">My Reports</h1>
            <p className="text-sm text-text-medium mt-0.5">Problems and feedback you sent, with the answers</p>
          </div>
          <button
            onClick={() => setWriting(true)}
            className="flex items-center gap-2 bg-chrome-section text-white px-4 py-2.5 rounded font-semibold text-sm uppercase tracking-wider hover:bg-chrome-section-alt"
          >
            <Plus className="w-4 h-4" />
            New Report
          </button>
        </div>
        {error && <p role="alert" className="text-sm text-status-hallucinated">{error}</p>}
        <div className="bg-panel rounded border border-border-light overflow-hidden">
          <SectionHeader title="SENT REPORTS" />
          {!reports && !error && (
            <div className="flex justify-center py-10"><Loader2 className="w-5 h-5 text-accent-teal animate-spin" /></div>
          )}
          {reports?.length === 0 && <p className="text-sm text-text-medium text-center py-10">You have not sent any reports.</p>}
          <div className="divide-y divide-border-light">
            {reports?.map((r) => (
              <div key={r._id}>
                <button
                  onClick={() => setOpenId(openId === r._id ? null : r._id)}
                  aria-expanded={openId === r._id}
                  className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-row-hover"
                >
                  {openId === r._id ? <ChevronDown className="w-4 h-4 text-text-light" /> : <ChevronRight className="w-4 h-4 text-text-light" />}
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm font-medium text-text-dark truncate">{r.title}</span>
                    <span className="block text-xs text-text-medium">
                      {TYPE_LABEL[r.type]} · {new Date(r.createdAt).toLocaleDateString()} · {r.replies.length} repl{r.replies.length === 1 ? 'y' : 'ies'}
                    </span>
                  </span>
                  <span className={`text-xs font-semibold ${r.status === 'resolved' ? 'text-status-verified' : 'text-text-medium'}`}>
                    {STATUS_LABEL[r.status]}
                  </span>
                </button>
                {openId === r._id && <ReportThread report={r} onReply={(text) => reply(r._id, text)} />}
              </div>
            ))}
          </div>
        </div>
      </div>
      {writing && (
        <ReportProblemModal
          onClose={() => {
            setWriting(false);
            load();
          }}
        />
      )}
    </Layout>
  );
}
