// F27 / M12 — word-level diff between the original report and the AI draft,
// grouped into "changes" that can be accepted or rejected one by one.

const MAX_CELLS = 4000000; // LCS table limit (~2000 × 2000 tokens)

// Words and the whitespace between them, so the text can be rebuilt exactly
export const tokenize = (text) => (text ? String(text).match(/\s+|[^\s]+/g) || [] : []);

const isBlank = (s) => /^\s*$/.test(s);

/**
 * Longest-common-subsequence diff on tokens.
 * @returns {Array<{ type: 'equal' | 'delete' | 'insert', text: string }>}
 */
export const diffTokens = (a, b) => {
  const n = a.length;
  const m = b.length;
  if (n * m > MAX_CELLS) {
    // Too long to diff word by word: show it as one replacement
    const ops = [];
    if (n) ops.push({ type: 'delete', text: a.join('') });
    if (m) ops.push({ type: 'insert', text: b.join('') });
    return ops;
  }

  // lengths[i][j] = LCS length of a[i:] and b[j:]
  const lengths = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      lengths[i][j] = a[i] === b[j] ? lengths[i + 1][j + 1] + 1 : Math.max(lengths[i + 1][j], lengths[i][j + 1]);
    }
  }

  const ops = [];
  const push = (type, text) => {
    const last = ops[ops.length - 1];
    if (last && last.type === type) last.text += text;
    else ops.push({ type, text });
  };
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      push('equal', a[i]);
      i += 1;
      j += 1;
    } else if (lengths[i + 1][j] >= lengths[i][j + 1]) {
      push('delete', a[i]);
      i += 1;
    } else {
      push('insert', b[j]);
      j += 1;
    }
  }
  while (i < n) push('delete', a[i++]);
  while (j < m) push('insert', b[j++]);
  return ops;
};

/**
 * Groups the diff into segments: unchanged text, and numbered changes
 * { type: 'change', id, removed, added }. Changes that only differ in
 * whitespace are treated as unchanged (the draft's spacing is kept).
 */
export const buildChanges = (original, corrected) => {
  const ops = diffTokens(tokenize(original), tokenize(corrected));
  const segments = [];
  let pending = null;
  let nextId = 0;

  const flush = () => {
    if (!pending) return;
    if (isBlank(pending.removed) && isBlank(pending.added)) {
      segments.push({ type: 'equal', text: pending.added });
    } else {
      segments.push({ type: 'change', id: nextId, removed: pending.removed, added: pending.added });
      nextId += 1;
    }
    pending = null;
  };

  ops.forEach((op) => {
    if (op.type === 'equal') {
      flush();
      const last = segments[segments.length - 1];
      if (last && last.type === 'equal') last.text += op.text;
      else segments.push({ type: 'equal', text: op.text });
    } else {
      pending = pending || { removed: '', added: '' };
      if (op.type === 'delete') pending.removed += op.text;
      else pending.added += op.text;
    }
  });
  flush();
  return segments;
};

export const countChanges = (segments) => segments.filter((s) => s.type === 'change').length;

/**
 * Rebuilds the report from the segments: an accepted change uses the AI text,
 * a rejected one keeps the original text.
 * @param {object} decisions  { [changeId]: boolean }  missing → accepted
 */
export const applyDecisions = (segments, decisions = {}) =>
  segments
    .map((s) => {
      if (s.type === 'equal') return s.text;
      return decisions[s.id] === false ? s.removed : s.added;
    })
    .join('')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
