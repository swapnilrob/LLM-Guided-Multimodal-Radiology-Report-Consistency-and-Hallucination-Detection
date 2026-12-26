/** Offers text as a file download. */
export const downloadFile = (name, content, type) => {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
};

export const downloadJson = (name, data) => downloadFile(name, JSON.stringify(data, null, 2), 'application/json');

// Quotes a CSV value. A leading = + - @ is escaped so that spreadsheet programs
// do not run user-supplied text as a formula.
export const csvCell = (value) => {
  const text = String(value ?? '');
  const safe = typeof value === 'string' && /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
};

/** rows: arrays of values; the first one is the header. */
export const downloadCsv = (name, rows) =>
  downloadFile(name, rows.map((row) => row.map(csvCell).join(',')).join('\n'), 'text/csv');
