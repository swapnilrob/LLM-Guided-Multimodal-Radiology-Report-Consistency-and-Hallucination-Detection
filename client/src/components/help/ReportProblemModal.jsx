import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { CheckCircle2, Loader2 } from 'lucide-react';
import Modal from '../common/Modal';
import { createBugReport } from '../../api/bugReportApi';

const field =
  'w-full px-3 py-2 text-sm border border-border-light rounded bg-input-bg text-text-dark placeholder:text-text-light focus:outline-none focus:border-border-focus';
const label = 'block text-xs font-semibold text-text-medium uppercase tracking-wide mb-1';

/** F38 — feedback or bug report, from any page. */
export default function ReportProblemModal({ onClose }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [form, setForm] = useState({ type: 'bug', severity: 'medium', title: '', description: '' });
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const set = (key) => (e) => setForm((prev) => ({ ...prev, [key]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    setSending(true);
    setError('');
    try {
      await createBugReport({ ...form, page: pathname });
      setSent(true);
    } catch (err) {
      setError(err.response?.data?.message || 'The report could not be sent. Please try again.');
    } finally {
      setSending(false);
    }
  };

  if (sent) {
    return (
      <Modal title="Report sent" onClose={onClose}>
        <div className="p-6 text-center">
          <CheckCircle2 className="w-8 h-8 text-status-verified mx-auto mb-2" />
          <p className="text-sm text-text-dark">Thank you. You will get a notification when an admin replies.</p>
          <button
            onClick={() => {
              onClose();
              navigate('/support');
            }}
            className="mt-3 text-sm text-accent-teal hover:underline"
          >
            See my reports
          </button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title="Report a problem or send feedback" onClose={onClose}>
      <form onSubmit={submit} className="p-4 space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="report-type" className={label}>Type</label>
            <select id="report-type" value={form.type} onChange={set('type')} className={field}>
              <option value="bug">Something is broken</option>
              <option value="feedback">Feedback</option>
              <option value="feature">Idea</option>
            </select>
          </div>
          <div>
            <label htmlFor="report-severity" className={label}>How serious is it?</label>
            <select id="report-severity" value={form.severity} onChange={set('severity')} className={field}>
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
              <option value="critical">Critical — I cannot work</option>
            </select>
          </div>
        </div>
        <div>
          <label htmlFor="report-title" className={label}>Title</label>
          <input id="report-title" required maxLength={150} value={form.title} onChange={set('title')} className={field} />
        </div>
        <div>
          <label htmlFor="report-text" className={label}>What happened?</label>
          <textarea
            id="report-text" required rows={5} maxLength={5000} value={form.description} onChange={set('description')}
            placeholder="What did you do, what did you expect, and what happened instead?"
            className={`${field} resize-y`}
          />
          <p className="text-xs text-text-medium mt-1">Do not include patient names or other patient data.</p>
        </div>
        {error && <p role="alert" className="text-xs text-status-hallucinated">{error}</p>}
        <button
          type="submit"
          disabled={sending || !form.title.trim() || !form.description.trim()}
          className="w-full py-2.5 text-xs font-semibold uppercase tracking-wider bg-chrome-section text-white rounded hover:bg-chrome-section-alt disabled:opacity-50 flex items-center justify-center gap-2"
        >
          {sending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
          Send
        </button>
      </form>
    </Modal>
  );
}
