// Escape text before putting it into the printable HTML page
const esc = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const DECISION_LABELS = {
  accepted: 'AI suggestion accepted',
  overruled: 'Overruled — edited by clinician',
  marked_valid: 'Original report marked as a valid clinical finding',
};

const ANNOTATION_LABELS = {
  confirmed: 'Confirmed',
  dismissed: 'Dismissed',
  needs_review: 'Needs review',
};

/**
 * @param {object} analysis
 * @param {object} [options]
 * @param {object} [options.user]         signed-in user, printed as "Exported by"
 * @param {object[]} [options.annotations] clinician annotations (F41)
 * @param {object[]} [options.auditTrail] entries of the JSON export (F12)
 */
export function buildAnalysisHtml(analysis, { user = null, annotations = [], auditTrail = [] } = {}) {
  const claims = analysis.claims || [];
  const violations = analysis.consistencyViolations || [];
  const reportText = analysis.originalReportText || analysis.reportText || analysis.report || '';
  const correctedReport = analysis.correctedReportText || analysis.correctedReport || '';
  const decision = analysis.clinicianDecision || null;
  const score = analysis.reliabilityScore ?? 0;
  const date = analysis.createdAt
    ? new Date(analysis.createdAt).toLocaleString('en-US', {
        month: 'long',
        day: 'numeric',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : 'Unknown date';

  // Count verdicts
  const supported = claims.filter((c) => c.verdict === 'supported').length;
  const hallucinated = claims.filter((c) => c.verdict === 'hallucinated').length;
  const uncertain = claims.filter((c) => c.verdict === 'uncertain').length;

  // Score colour
  const scoreColor = score <= 35 ? '#D32F2F' : score <= 65 ? '#EF6C00' : '#388E3C';

  // Build claims HTML
  const claimsHtml = claims.length > 0
    ? claims.map((c, i) => {
        const id = `C-${String(i + 1).padStart(2, '0')}`;
        const verdictColor =
          c.verdict === 'hallucinated' ? '#D32F2F' :
          c.verdict === 'supported' ? '#388E3C' : '#FBC02D';
        const verdictLabel =
          c.verdict === 'hallucinated' ? 'HALLUCINATED' :
          c.verdict === 'supported' ? 'VERIFIED' : 'UNCERTAIN';

        // F09 — confidence from self-consistency sampling, when available
        const ci = c.confidenceInterval;
        const confidenceHtml = typeof c.confidence === 'number'
          ? `<br/><span style="font-weight:normal;font-size:10px;color:#616161;">conf. ${Math.round(c.confidence * 100)}%${
              ci && typeof ci.low === 'number' ? ` (${Math.round(ci.low * 100)}–${Math.round(ci.high * 100)}%)` : ''
            }</span>`
          : '';

        return `
          <tr>
            <td style="padding:8px;border-bottom:1px solid #E0E0E0;font-family:monospace;font-size:12px;color:#616161;">${id}</td>
            <td style="padding:8px;border-bottom:1px solid #E0E0E0;font-size:13px;">${esc(c.claimText || c.text || c.claim || 'N/A')}</td>
            <td style="padding:8px;border-bottom:1px solid #E0E0E0;text-align:center;font-weight:bold;font-size:12px;">${c.riskScore !== undefined && c.riskScore !== null ? esc(c.riskScore) + '%' : '—'}${confidenceHtml}</td>
            <td style="padding:8px;border-bottom:1px solid #E0E0E0;text-align:center;">
              <span style="background:${verdictColor};color:white;padding:2px 8px;border-radius:10px;font-size:10px;font-weight:600;">${verdictLabel}</span>
            </td>
          </tr>
          ${c.explanation ? `
          <tr>
            <td></td>
            <td colspan="3" style="padding:4px 8px 12px;font-size:12px;color:#616161;border-bottom:1px solid #E0E0E0;">
              <em>Explanation:</em> ${esc(c.explanation)}
            </td>
          </tr>` : ''}
          ${c.locationCheck?.status === 'incorrect' ? `
          <tr>
            <td></td>
            <td colspan="3" style="padding:4px 8px 12px;font-size:12px;color:#EF6C00;border-bottom:1px solid #E0E0E0;">
              <strong>Location error${c.locationCheck.observedRegion ? ` — seen in: ${esc(c.locationCheck.observedRegion)}` : ''}</strong>${c.locationCheck.explanation ? `: ${esc(c.locationCheck.explanation)}` : ''}
            </td>
          </tr>` : ''}
          ${annotations
            .filter((a) => String(a.claimId) === String(c._id))
            .map((a) => `
          <tr>
            <td></td>
            <td colspan="3" style="padding:4px 8px 12px;font-size:12px;color:#004D40;border-bottom:1px solid #E0E0E0;">
              <strong>${esc(a.clinician?.fullName || 'Clinician')} — ${esc(ANNOTATION_LABELS[a.status] || a.status)}</strong>${a.note ? `: ${esc(a.note)}` : ''}
            </td>
          </tr>`).join('')}
        `;
      }).join('')
    : '<tr><td colspan="4" style="padding:16px;text-align:center;color:#9E9E9E;">No claims extracted.</td></tr>';

  // Build violations HTML
  const violationsHtml = violations.length > 0
    ? violations.map((v, i) => `
        <div style="margin-bottom:12px;padding:10px;border:1px solid #E0E0E0;border-radius:4px;">
          <strong style="font-size:12px;color:#EF6C00;">Violation ${i + 1}</strong>
          <div style="display:flex;gap:12px;margin-top:8px;">
            <div style="flex:1;background:#FFF3E0;padding:8px;border-radius:4px;font-size:12px;">
              <strong>${v.source === 'pairwise' ? 'Statement A' : 'Findings'}:</strong> ${esc(v.findingsSentence || v.findingsText || v.findings || 'N/A')}
            </div>
            <div style="flex:1;background:#FBE9E7;padding:8px;border-radius:4px;font-size:12px;">
              <strong>${v.source === 'pairwise' ? 'Statement B' : 'Impression'}:</strong> ${esc(v.impressionSentence || v.impressionText || v.impression || 'N/A')}
            </div>
          </div>
          ${v.explanation ? `<p style="font-size:11px;color:#616161;margin-top:6px;">${esc(v.explanation)}</p>` : ''}
        </div>
      `).join('')
    : '<p style="color:#9E9E9E;font-size:13px;">No consistency violations detected.</p>';

  // Full HTML document
  return `
    <!DOCTYPE html>
    <html>
    <head>
      <title>Analysis Report — ${esc(date)}</title>
      <style>
        body { font-family: 'Segoe UI', Arial, sans-serif; color: #212121; margin: 40px; line-height: 1.5; }
        h1 { color: #004D40; font-size: 20px; margin-bottom: 4px; }
        h2 { color: #00695C; font-size: 15px; margin-top: 28px; margin-bottom: 8px; border-bottom: 2px solid #004D40; padding-bottom: 4px; }
        table { width: 100%; border-collapse: collapse; }
        th { background: #004D40; color: white; padding: 8px; font-size: 12px; text-align: left; }
        .disclaimer { margin-top: 32px; padding: 12px; background: #F5F5F5; border-radius: 4px; font-size: 11px; color: #9E9E9E; }
        @media print { body { margin: 20px; } }
      </style>
    </head>
    <body>
      <h1>Radiology Report Analysis</h1>
      <p style="font-size:13px;color:#616161;margin:0;">Analysis created: ${esc(date)}</p>
      <p style="font-size:13px;color:#616161;margin:0;">Exported: ${esc(new Date().toLocaleString('en-US'))}</p>
      <p style="font-size:13px;color:#616161;margin:0;">Analysis ID: ${esc(analysis._id || 'N/A')}</p>
      ${user ? `<p style="font-size:13px;color:#616161;margin:0;">Exported by: ${esc(user.fullName)} (User ID: ${esc(user._id)})</p>` : ''}

      ${analysis.imageUrl ? `
        <h2>Chest X-ray</h2>
        <img src="${esc(analysis.imageUrl)}" alt="Chest X-ray" style="display:block;max-width:100%;max-height:420px;" />
      ` : ''}

      <h2>Reliability Score</h2>
      <div style="display:flex;align-items:center;gap:12px;">
        <span style="font-size:36px;font-weight:bold;color:${scoreColor};">${score}</span>
        <span style="font-size:14px;color:#616161;">/ 100</span>
      </div>

      <h2>Summary</h2>
      <table>
        <tr><td style="padding:4px 0;font-size:13px;">Total Claims</td><td style="font-weight:bold;">${claims.length}</td></tr>
        <tr><td style="padding:4px 0;font-size:13px;color:#388E3C;">Supported</td><td style="font-weight:bold;color:#388E3C;">${supported}</td></tr>
        <tr><td style="padding:4px 0;font-size:13px;color:#D32F2F;">Hallucinated</td><td style="font-weight:bold;color:#D32F2F;">${hallucinated}</td></tr>
        <tr><td style="padding:4px 0;font-size:13px;color:#FBC02D;">Uncertain</td><td style="font-weight:bold;color:#FBC02D;">${uncertain}</td></tr>
        <tr><td style="padding:4px 0;font-size:13px;">Consistency Violations</td><td style="font-weight:bold;color:${violations.length > 0 ? '#EF6C00' : '#388E3C'};">${violations.length}</td></tr>
      </table>

      <h2>Original Report</h2>
      <div style="background:#F5F5F5;padding:12px;border-radius:4px;font-size:13px;white-space:pre-wrap;">${esc(reportText || 'N/A')}</div>

      <h2>Claim Verification</h2>
      <table>
        <thead>
          <tr>
            <th style="width:60px;">ID</th>
            <th>Claim</th>
            <th style="width:60px;text-align:center;">Risk</th>
            <th style="width:120px;text-align:center;">Status</th>
          </tr>
        </thead>
        <tbody>
          ${claimsHtml}
        </tbody>
      </table>

      <h2>Consistency Violations</h2>
      ${violationsHtml}

      ${correctedReport ? `
        <h2>AI Corrected Report</h2>
        <div style="background:#E0F2F1;padding:12px;border-radius:4px;border-left:4px solid #00838F;font-size:13px;white-space:pre-wrap;">${esc(correctedReport)}</div>
      ` : ''}

      ${decision ? `
        <h2>Final Report (Clinician Decision)</h2>
        <p style="font-size:12px;color:#616161;margin:0 0 6px;">
          ${esc(DECISION_LABELS[decision.action] || decision.action)}${decision.decidedBy?.fullName ? ` — ${esc(decision.decidedBy.fullName)}` : ''}${decision.decidedAt ? `, ${esc(new Date(decision.decidedAt).toLocaleString())}` : ''}
        </p>
        <div style="background:#FFFFFF;padding:12px;border-radius:4px;border:1px solid #E0E0E0;border-left:4px solid #388E3C;font-size:13px;white-space:pre-wrap;">${esc(decision.finalReportText)}</div>
        ${decision.note ? `<p style="font-size:12px;color:#616161;margin-top:6px;"><strong>Note:</strong> ${esc(decision.note)}</p>` : ''}
      ` : ''}

      ${auditTrail.length > 0 ? `
        <h2>Audit Trail</h2>
        <table>
          <thead><tr><th>Time</th><th>Action</th><th>User</th></tr></thead>
          <tbody>${auditTrail.map((t) => `
            <tr>
              <td style="padding:4px 8px;border-bottom:1px solid #E0E0E0;font-size:12px;">${esc(new Date(t.at).toLocaleString('en-US'))}</td>
              <td style="padding:4px 8px;border-bottom:1px solid #E0E0E0;font-size:12px;">${esc(String(t.action).replace(/_/g, ' '))}</td>
              <td style="padding:4px 8px;border-bottom:1px solid #E0E0E0;font-size:12px;">${esc(t.by?.name || 'System')}</td>
            </tr>`).join('')}
          </tbody>
        </table>
      ` : ''}

      <div class="disclaimer">
        <strong>Clinical Disclaimer:</strong> This analysis was generated by an AI research prototype and is not a substitute for professional clinical judgment.
        The system is designed to assist in identifying potential issues in radiology reports, not to provide medical diagnoses.
        All findings should be reviewed by a qualified radiologist before any clinical action is taken.
      </div>
    </body>
    </html>
  `;

}

/**
 * Opens the report in a new window and prints it.
 * loadTrail: async () => auditTrail (optional). The window is opened first,
 * because browsers block pop-ups that open after waiting for the server.
 */
export async function exportAnalysisPdf(analysis, { loadTrail, ...options } = {}) {
  const printWindow = window.open('', '_blank');
  if (!printWindow) {
    window.alert('Please allow pop-ups for this site to export the PDF.');
    return;
  }
  printWindow.document.write('<p style="font-family:sans-serif">Preparing the report...</p>');
  const auditTrail = loadTrail ? await loadTrail().catch(() => []) : [];

  printWindow.document.open();
  printWindow.document.write(buildAnalysisHtml(analysis, { ...options, auditTrail }));
  printWindow.document.close();

  // Print when everything, including the X-ray, has loaded
  let printed = false;
  const print = () => {
    if (printed) return;
    printed = true;
    printWindow.print();
  };
  if (printWindow.document.readyState === 'complete') print();
  else printWindow.onload = print;
}
