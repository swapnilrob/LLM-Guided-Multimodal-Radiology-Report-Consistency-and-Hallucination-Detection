const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * F43 — comment text as React elements: **bold**, *italic*, `code` and @mentions.
 * React escapes everything else, so comments can never contain HTML.
 */
export const renderCommentText = (text, mentions = []) => {
  const names = mentions.map((m) => m.fullName).filter(Boolean).sort((a, b) => b.length - a.length);
  const pattern = new RegExp(
    `(\\*\\*[^*\\n]+\\*\\*|\\*[^*\\n]+\\*|\`[^\`\\n]+\`${names.length ? `|@(?:${names.map(escapeRegExp).join('|')})` : ''})`
  );
  return String(text || '')
    .split(pattern)
    .map((part, i) => {
      if (i % 2 === 0) return part;
      if (part.startsWith('**')) return <strong key={i}>{part.slice(2, -2)}</strong>;
      if (part.startsWith('*')) return <em key={i}>{part.slice(1, -1)}</em>;
      if (part.startsWith('`')) return <code key={i} className="font-mono text-xs bg-input-bg px-1 rounded">{part.slice(1, -1)}</code>;
      return <span key={i} className="font-semibold text-accent-teal">{part}</span>;
    });
};
