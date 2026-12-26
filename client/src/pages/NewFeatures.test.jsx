import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import GlossaryPage from './GlossaryPage';
import Onboarding from '../components/help/Onboarding';
import HelpTip from '../components/help/HelpTip';
import AnatomyMap from '../components/results/AnatomyMap';
import ClaimRow from '../components/results/ClaimRow';
import { GLOSSARY } from '../data/glossary';
import { matchRegions } from '../utils/regions';
import { renderCommentText } from '../utils/commentText';
import { checkImageFile } from '../utils/imageFile';
import { csvCell } from '../utils/download';
import { buildAnalysisHtml } from '../utils/exportPdf';
import { updatePreferences } from '../api/preferencesApi';

const mockUpdateUser = jest.fn();
jest.mock('../context/AuthContext', () => ({
  useAuth: () => ({ user: { _id: 'u1', onboardingCompleted: false }, updateUser: mockUpdateUser }),
}));
jest.mock('../api/preferencesApi', () => ({ updatePreferences: jest.fn() }));
jest.mock('../components/layout/Layout', () => ({ children }) => <div>{children}</div>);

beforeEach(() => {
  updatePreferences.mockResolvedValue({});
});

test('F25: the walkthrough has four steps and is remembered', () => {
  const onClose = jest.fn();
  render(<Onboarding onClose={onClose} />);
  for (let i = 0; i < 3; i += 1) fireEvent.click(screen.getByText('Next'));
  fireEvent.click(screen.getByText('Start'));
  expect(updatePreferences).toHaveBeenCalledWith({ onboardingCompleted: true });
  expect(mockUpdateUser).toHaveBeenCalledWith({ onboardingCompleted: true });
  expect(onClose).toHaveBeenCalled();
});

test('F25: it can be skipped with Escape', () => {
  const onClose = jest.fn();
  render(<Onboarding onClose={onClose} />);
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(onClose).toHaveBeenCalled();
});

test('F30: glossary search and help tips', () => {
  render(<MemoryRouter><GlossaryPage /><HelpTip term="risk-score" /></MemoryRouter>);
  expect(screen.getByText('AUROC')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Search the glossary'), { target: { value: 'collapsed' } });
  expect(screen.queryByText('AUROC')).toBeNull();
  expect(screen.getByText('Atelectasis')).toBeTruthy();
  fireEvent.click(screen.getByLabelText('What is Risk score?'));
  expect(within(screen.getByRole('tooltip')).getByText(GLOSSARY['risk-score'].term)).toBeTruthy();
});

test('regions of claims are found on the map', () => {
  expect(matchRegions('Left lower lobe')).toEqual(['left-lower']);
  expect(matchRegions('right apex')).toEqual(['right-upper']);
  expect(matchRegions('lungs')).toEqual(['right-upper', 'right-lower', 'left-upper', 'left-lower']);
  expect(matchRegions('left costophrenic angle')).toEqual(['left-pleura']);
  expect(matchRegions('cardiomediastinal silhouette')).toEqual(['heart', 'mediastinum']);
  expect(matchRegions('thoracic spine')).toEqual(['bones']);
  expect(matchRegions('abdomen')).toEqual([]);
  expect(matchRegions(null)).toEqual([]);
});

test('the map selects the worst claim first, then the next one', () => {
  const claims = [
    { verdict: 'supported', anatomicalRegion: 'heart' },
    { verdict: 'hallucinated', anatomicalRegion: 'heart' },
  ];
  const onClaimSelect = jest.fn();
  const { rerender } = render(<AnatomyMap claims={claims} selectedClaim={null} onClaimSelect={onClaimSelect} />);
  fireEvent.click(screen.getByLabelText('Heart: 2 claims, worst hallucinated'));
  expect(onClaimSelect).toHaveBeenLastCalledWith(1);
  rerender(<AnatomyMap claims={claims} selectedClaim={1} onClaimSelect={onClaimSelect} />);
  fireEvent.click(screen.getByLabelText('Heart: 2 claims, worst hallucinated'));
  expect(onClaimSelect).toHaveBeenLastCalledWith(0);
});

test('F04: a location error is shown next to the verdict', () => {
  const claim = { _id: 'c', text: 'Opacity', verdict: 'supported', riskScore: 5, locationCheck: { status: 'incorrect', observedRegion: 'left base' } };
  render(<MemoryRouter><ClaimRow claim={claim} index={0} /></MemoryRouter>);
  expect(screen.getByText('Location error')).toBeTruthy();
  expect(screen.getByText('VERIFIED')).toBeTruthy();
  const html = buildAnalysisHtml({ claims: [claim] }, { auditTrail: [{ action: 'analysis_created', at: '2026-12-26T10:00:00Z', by: { name: '<i>A</i>' } }] });
  expect(html).toContain('seen in: left base');
  expect(html).toContain('analysis created');
  expect(html).not.toContain('<i>A</i>');
});

test('F43: comment text is formatted, never inserted as HTML', () => {
  render(<p>{renderCommentText('**bold** *i* `code` @Ann Lee <img src=x> 2*3*4', [{ fullName: 'Ann Lee' }])}</p>);
  expect(screen.getByText('bold').tagName).toBe('STRONG');
  expect(screen.getByText('code').tagName).toBe('CODE');
  expect(screen.getByText('@Ann Lee').tagName).toBe('SPAN');
  expect(screen.queryByRole('img')).toBeNull();
  expect(screen.getByText(/<img src=x>/)).toBeTruthy();
});

test('F01: file rules', () => {
  const file = (name, type, size = 1) => ({ name, type, size });
  expect(checkImageFile(file('a.dcm', ''))).toBeNull();
  expect(checkImageFile(file('a.png', 'image/png'))).toBeNull();
  expect(checkImageFile(file('a.gif', 'image/gif'))).toMatch(/Only JPEG/);
  expect(checkImageFile(file('a.png', 'image/png', 11 * 1024 * 1024))).toMatch(/under 10 MB/);
});

test('CSV cells cannot start a formula', () => {
  expect(csvCell('=1+1')).toBe('"\'=1+1"');
  expect(csvCell(-5)).toBe('"-5"');
  expect(csvCell('a "b"')).toBe('"a ""b"""');
});
