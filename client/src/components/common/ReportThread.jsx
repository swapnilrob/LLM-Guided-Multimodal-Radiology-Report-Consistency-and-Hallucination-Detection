import { useState } from 'react';
import { Loader2 } from 'lucide-react';

export const SEVERITY_STYLE = {
  low: 'border border-border-light text-text-medium',
  medium: 'bg-status-uncertain text-text-dark',
  high: 'bg-status-mismatch text-white',
  critical: 'bg-status-hallucinated text-white',
};
export const STATUS_LABEL = { open: 'Open', in_progress: 'In progress', resolved: 'Resolved' };
export const TYPE_LABEL = { bug: 'Bug', feedback: 'Feedback', feature: 'Idea' };

/** Text, replies and reply box of one bug report (user page and admin inbox). */
export default function ReportThread({ report, onReply }) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  const send = async (e) => {
    e.preventDefault();
    if (!text.trim()) return;
    setSending(true);
    setError('');
    try {
      await onReply(text.trim());
      setText('');
    } catch (err) {
      setError(err.response?.data?.message || 'The reply could not be sent.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="px-4 py-3 bg-input-bg border-t border-border-light space-y-3">
      <p className="text-sm text-text-dark whitespace-pre-wrap break-words">{report.description}</p>
      {report.replies.map((r) => (
        <div key={r._id} className={`border-l-[3px] pl-3 ${r.fromAdmin ? 'border-l-accent-teal' : 'border-l-border-light'}`}>
          <p className="text-xs text-text-medium">
            <span className="font-semibold text-text-dark">{r.author?.fullName || 'Unknown'}</span>
            {r.fromAdmin && ' (admin)'} · {new Date(r.createdAt).toLocaleString()}
          </p>
          <p className="text-sm text-text-dark whitespace-pre-wrap break-words">{r.text}</p>
        </div>
      ))}
      <form onSubmit={send} className="flex gap-2">
        <input
          aria-label="Reply"
          value={text}
          maxLength={5000}
          onChange={(e) => setText(e.target.value)}
          placeholder="Write a reply..."
          className="flex-1 min-w-0 px-3 py-2 text-sm border border-border-light rounded bg-panel text-text-dark placeholder:text-text-light focus:outline-none focus:border-border-focus"
        />
        <button
          type="submit"
          disabled={sending || !text.trim()}
          className="px-4 py-2 text-xs font-semibold uppercase tracking-wider bg-chrome-section text-white rounded hover:bg-chrome-section-alt disabled:opacity-50 flex items-center gap-1.5"
        >
          {sending && <Loader2 className="w-3 h-3 animate-spin" />}
          Send
        </button>
      </form>
      {error && <p role="alert" className="text-xs text-status-hallucinated">{error}</p>}
    </div>
  );
}
