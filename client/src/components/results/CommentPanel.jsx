import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Crop, Download, Loader2, MessageSquare, Reply, Send, Trash2, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { createComment, deleteComment, getComments, getParticipants } from '../../api/commentApi';
import { getSocket, joinAnalysisRoom } from '../../utils/socket';
import { renderCommentText } from '../../utils/commentText';
import { downloadFile } from '../../utils/download';

const claimLabel = (index) => `C-${String(index + 1).padStart(2, '0')}`;
const idOf = (value) => value?._id || value;

/**
 * Discussion about an analysis (F43).
 *
 * Props:
 *   canPost        false = read-only (view-only share)
 *   shareToken     token of the public "view & comment" link the user opened (H9)
 *   claims, violations   what a comment can be about
 *   region         area drawn on the X-ray for the next comment, or null
 *   onPickRegion   starts drawing; onClearRegion forgets the area
 *   onShowTarget   ({ claimIndex } | { region }) => void, when a target is clicked
 */
export default function CommentPanel({
  analysisId, canPost = true, shareToken = null, claims = [], violations = [],
  region = null, onPickRegion, onClearRegion, onShowTarget,
}) {
  const { user } = useAuth();
  const [comments, setComments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [people, setPeople] = useState([]);
  const [text, setText] = useState('');
  const [target, setTarget] = useState(''); // '' | 'claim:<id>' | 'violation:<id>'
  const [replyTo, setReplyTo] = useState(null);
  const [closed, setClosed] = useState({}); // threads that are folded away
  const [submitting, setSubmitting] = useState(false);
  const [postError, setPostError] = useState('');
  const list = useRef(null);
  const input = useRef(null);

  useEffect(() => {
    let active = true;
    getComments(analysisId, shareToken)
      .then((data) => active && setComments(data.comments || []))
      .catch(() => active && setComments([]))
      .finally(() => active && setLoading(false));
    if (canPost) {
      getParticipants(analysisId, shareToken).then((p) => active && setPeople(p)).catch(() => {});
    }

    // Live updates — the server only lets authorised sockets join this room
    const leaveRoom = joinAnalysisRoom(analysisId, shareToken);
    const socket = getSocket();
    const onNew = (comment) =>
      setComments((prev) => (prev.some((c) => c._id === comment._id) ? prev : [...prev, comment]));
    const onDelete = ({ commentId }) => setComments((prev) => prev.filter((c) => c._id !== commentId));
    socket.on('new_comment', onNew);
    socket.on('delete_comment', onDelete);

    return () => {
      active = false;
      leaveRoom();
      socket.off('new_comment', onNew);
      socket.off('delete_comment', onDelete);
    };
  }, [analysisId, shareToken, canPost]);

  // Scroll only the list, never the whole page
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [comments.length]);

  // @mention suggestions for the word that is being typed
  const typed = text.match(/@([\p{L}.' -]*)$/u);
  const suggestions = typed
    ? people.filter((p) => p._id !== user?._id && p.fullName.toLowerCase().startsWith(typed[1].toLowerCase()) && p.fullName !== typed[1].trim()).slice(0, 5)
    : [];
  const insertMention = (person) => {
    setText((prev) => prev.replace(/@[\p{L}.' -]*$/u, `@${person.fullName} `));
    input.current?.focus();
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!text.trim() || submitting || !canPost) return;
    setSubmitting(true);
    setPostError('');
    const [kind, id] = target.split(':');
    try {
      const data = await createComment(
        {
          analysisId,
          text: text.trim(),
          parentComment: replyTo?._id || null,
          claimId: !replyTo && kind === 'claim' ? id : null,
          violationId: !replyTo && kind === 'violation' ? id : null,
          region: replyTo ? null : region,
          mentions: people.filter((p) => text.includes(`@${p.fullName}`)).map((p) => p._id),
        },
        shareToken
      );
      // Show it at once (the socket event is ignored if it arrives later)
      setComments((prev) => (prev.some((c) => c._id === data.comment._id) ? prev : [...prev, data.comment]));
      setText('');
      setTarget('');
      setReplyTo(null);
      onClearRegion?.();
    } catch (err) {
      setPostError(err.response?.data?.message || 'Failed to post comment.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (commentId) => {
    setPostError('');
    try {
      await deleteComment(commentId);
      setComments((prev) => prev.filter((c) => c._id !== commentId && idOf(c.parentComment) !== commentId));
    } catch (err) {
      setPostError(err.response?.data?.message || 'The comment could not be deleted.');
    }
  };

  const targetsOf = (comment) => {
    const targets = [];
    const claimIndex = comment.claimId ? claims.findIndex((c) => c._id === comment.claimId) : -1;
    if (claimIndex >= 0) targets.push({ label: claimLabel(claimIndex), show: { claimIndex } });
    const violationIndex = comment.violationId ? violations.findIndex((v) => v._id === comment.violationId) : -1;
    if (violationIndex >= 0) targets.push({ label: `Violation ${violationIndex + 1}` });
    if (comment.region) targets.push({ label: 'Area on X-ray', show: { region: comment.region } });
    return targets;
  };

  const repliesOf = (id) => comments.filter((c) => idOf(c.parentComment) === id);
  const topLevel = comments.filter((c) => !c.parentComment);

  const exportThreads = () => {
    const lines = [];
    const add = (comment, depth) => {
      const about = targetsOf(comment).map((t) => t.label).join(', ');
      const pad = '    '.repeat(depth);
      lines.push(`${pad}${comment.author?.fullName || 'Unknown'} — ${new Date(comment.createdAt).toLocaleString()}${about ? ` [${about}]` : ''}`);
      lines.push(...comment.text.split('\n').map((line) => `${pad}${line}`), '');
      repliesOf(comment._id).forEach((r) => add(r, depth + 1));
    };
    topLevel.forEach((c) => add(c, 0));
    downloadFile(`comments-${analysisId}.txt`, lines.join('\n'), 'text/plain');
  };

  const renderComment = (comment, isReply = false) => {
    const replies = repliesOf(comment._id);
    const isOwn = idOf(comment.author) === user?._id;
    const folded = closed[comment._id];
    return (
      <div key={comment._id} className={isReply ? 'ml-6 border-l-2 border-border-light pl-3' : ''}>
        <div className="flex items-start gap-2 py-2">
          <div className="w-6 h-6 rounded-full bg-chrome-section flex items-center justify-center shrink-0 mt-0.5" aria-hidden="true">
            <span className="text-white text-xs font-bold">{(comment.author?.fullName || '?').charAt(0).toUpperCase()}</span>
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-xs font-semibold text-text-dark">{comment.author?.fullName || 'Unknown'}</span>
              <span className="text-xs text-text-light">
                {new Date(comment.createdAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
              </span>
              {targetsOf(comment).map((t) =>
                t.show ? (
                  <button key={t.label} type="button" onClick={() => onShowTarget?.(t.show)} className="px-1.5 text-xs font-mono border border-accent-teal text-accent-teal rounded-sm hover:bg-row-selected">
                    {t.label}
                  </button>
                ) : (
                  <span key={t.label} className="px-1.5 text-xs font-mono border border-border-light text-text-medium rounded-sm">{t.label}</span>
                )
              )}
            </div>
            <p className="text-sm text-text-dark mt-0.5 leading-relaxed whitespace-pre-wrap break-words">
              {renderCommentText(comment.text, comment.mentions)}
            </p>
            <div className="flex items-center gap-3 mt-1">
              {replies.length > 0 && (
                <button type="button" aria-expanded={!folded} onClick={() => setClosed((prev) => ({ ...prev, [comment._id]: !folded }))} className="flex items-center gap-0.5 text-xs text-text-medium hover:text-text-dark">
                  {folded ? <ChevronRight className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                  {replies.length} repl{replies.length === 1 ? 'y' : 'ies'}
                </button>
              )}
              {canPost && (
                <button type="button" onClick={() => { setReplyTo(comment); input.current?.focus(); }} className="flex items-center gap-1 text-xs text-text-medium hover:text-accent-teal">
                  <Reply className="w-3 h-3" />Reply
                </button>
              )}
              {isOwn && (
                <button type="button" onClick={() => handleDelete(comment._id)} className="flex items-center gap-1 text-xs text-text-medium hover:text-status-hallucinated">
                  <Trash2 className="w-3 h-3" />Delete
                </button>
              )}
            </div>
          </div>
        </div>
        {!folded && replies.map((r) => renderComment(r, true))}
      </div>
    );
  };

  return (
    <div className="bg-panel border border-border-light rounded overflow-hidden flex flex-col">
      <div className="flex items-center gap-2 px-3 py-2.5 border-b border-border-light bg-input-bg">
        <MessageSquare className="w-4 h-4 text-accent-teal" />
        <h2 className="text-xs font-semibold text-text-dark uppercase tracking-wide">Comments</h2>
        <span className="text-xs text-text-light">({comments.length})</span>
        {comments.length > 0 && (
          <button type="button" onClick={exportThreads} className="ml-auto flex items-center gap-1 text-xs text-accent-teal hover:underline">
            <Download className="w-3 h-3" />Export
          </button>
        )}
      </div>

      <div ref={list} className="overflow-y-auto px-3 py-2 space-y-1 max-h-[400px]" aria-live="polite">
        {loading ? (
          <div className="flex justify-center py-6"><Loader2 className="w-5 h-5 text-accent-teal animate-spin" /></div>
        ) : topLevel.length === 0 ? (
          <p className="text-xs text-text-medium text-center py-6">No comments yet. Start the discussion.</p>
        ) : (
          topLevel.map((c) => renderComment(c))
        )}
      </div>

      {canPost ? (
        <form onSubmit={handleSubmit} className="border-t border-border-light px-3 py-2.5 space-y-2">
          {postError && <p role="alert" className="text-xs text-status-hallucinated">{postError}</p>}
          {replyTo ? (
            <div className="flex items-center gap-2 text-xs text-text-medium">
              <Reply className="w-3 h-3 text-accent-teal" />
              Replying to {replyTo.author?.fullName || 'Unknown'}
              <button type="button" onClick={() => setReplyTo(null)} aria-label="Cancel reply" className="ml-auto"><X className="w-3 h-3" /></button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <select aria-label="What the comment is about" value={target} onChange={(e) => setTarget(e.target.value)}
                className="max-w-[60%] px-2 py-1 text-xs border border-border-light rounded bg-input-bg text-text-dark focus:outline-none focus:border-border-focus">
                <option value="">About the whole analysis</option>
                {claims.map((c, i) => <option key={c._id} value={`claim:${c._id}`}>{claimLabel(i)}: {(c.text || '').slice(0, 50)}</option>)}
                {violations.map((v, i) => <option key={v._id} value={`violation:${v._id}`}>Violation {i + 1}</option>)}
              </select>
              {onPickRegion && !region && (
                <button type="button" onClick={onPickRegion} className="flex items-center gap-1 text-xs text-accent-teal hover:underline">
                  <Crop className="w-3 h-3" />Mark an area on the X-ray
                </button>
              )}
              {region && (
                <span className="flex items-center gap-1 text-xs text-text-dark">
                  <Crop className="w-3 h-3 text-accent-teal" />Area marked
                  <button type="button" onClick={onClearRegion} aria-label="Remove the area"><X className="w-3 h-3" /></button>
                </span>
              )}
            </div>
          )}
          <div className="relative flex items-end gap-2">
            {suggestions.length > 0 && (
              <ul className="absolute bottom-full left-0 mb-1 w-56 bg-panel border border-border-light rounded z-10">
                {suggestions.map((p) => (
                  <li key={p._id}>
                    <button type="button" onClick={() => insertMention(p)} className="w-full px-3 py-1.5 text-left text-xs text-text-dark hover:bg-row-hover">@{p.fullName}</button>
                  </li>
                ))}
              </ul>
            )}
            <textarea
              ref={input} aria-label="Comment" rows={2} value={text} maxLength={5000}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) handleSubmit(e); }}
              placeholder="Write a comment... @name to mention, **bold**, *italic*"
              className="flex-1 min-w-0 px-3 py-1.5 text-sm border border-border-light rounded bg-input-bg text-text-dark placeholder:text-text-light focus:outline-none focus:border-border-focus resize-y"
            />
            <button type="submit" aria-label="Send comment" disabled={!text.trim() || submitting} className="p-2 bg-chrome-section text-white rounded hover:bg-chrome-section-alt disabled:opacity-50">
              {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            </button>
          </div>
        </form>
      ) : (
        <p className="px-3 py-2.5 border-t border-border-light text-xs text-text-medium">You have view-only access, so you cannot comment.</p>
      )}
    </div>
  );
}
