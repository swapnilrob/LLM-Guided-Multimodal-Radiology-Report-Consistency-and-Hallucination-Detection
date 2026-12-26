import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import ReportComparison from './ReportComparison';
import ClaimRow from './ClaimRow';

const ORIGINAL = 'Findings: A left effusion. No pneumothorax. Heart normal.\n\nImpression: Effusion.';
const CORRECTED = 'Findings: A right effusion. Heart normal.\n\nImpression: Effusion.';

test('changes can be accepted or rejected one by one (F27)', async () => {
  const onDecide = jest.fn().mockResolvedValue(undefined);
  render(
    <ReportComparison originalReport={ORIGINAL} correctedReport={CORRECTED} canDecide onDecide={onDecide} />
  );

  expect(screen.getByText('2 changes')).toBeTruthy();
  fireEvent.click(screen.getByText('Review Changes One by One'));
  expect(screen.getByText('Review Changes (2/2 accepted)')).toBeTruthy();

  // keep the laterality fix, reject removing "No pneumothorax."
  fireEvent.click(screen.getByLabelText('Reject change 2'));
  expect(screen.getByText('Review Changes (1/2 accepted)')).toBeTruthy();
  fireEvent.click(screen.getByText('Save Reviewed Report'));

  await waitFor(() => expect(onDecide).toHaveBeenCalled());
  expect(onDecide.mock.calls[0][0]).toEqual({
    action: 'overruled',
    finalReportText: 'Findings: A right effusion. No pneumothorax. Heart normal.\n\nImpression: Effusion.',
    note: 'Accepted 1 of 2 AI changes.',
  });
});

test('accepting every change saves the AI draft as accepted', async () => {
  const onDecide = jest.fn().mockResolvedValue(undefined);
  render(<ReportComparison originalReport={ORIGINAL} correctedReport={CORRECTED} canDecide onDecide={onDecide} />);
  fireEvent.click(screen.getByText('Review Changes One by One'));
  fireEvent.click(screen.getByText('Save Reviewed Report'));
  await waitFor(() => expect(onDecide).toHaveBeenCalledWith({ action: 'accepted', finalReportText: undefined, note: undefined }));
});

test('buttons are disabled without decision rights', () => {
  render(<ReportComparison originalReport={ORIGINAL} correctedReport={CORRECTED} canDecide={false} />);
  expect(screen.getByRole('button', { name: 'Accept Suggestion' }).disabled).toBe(true);
});

test('a low-confidence claim is marked (F09)', () => {
  const claim = {
    _id: 'c1',
    text: 'No pleural effusion.',
    verdict: 'hallucinated',
    riskScore: 60,
    confidence: 0.6,
    confidenceInterval: { low: 0.23, high: 0.88 },
    confidenceSamples: 5,
  };
  render(<ClaimRow claim={claim} index={0} isSelected={false} onSelect={() => {}} canGiveFeedback={false} />);
  expect(screen.getByLabelText('Low confidence')).toBeTruthy();
  fireEvent.click(screen.getByText('No pleural effusion.'));
  expect(screen.getByText(/Confidence 60% \(95% CI 23%–88%\)/)).toBeTruthy();
  expect(screen.getByText(/Low-confidence verdict/)).toBeTruthy();
});
