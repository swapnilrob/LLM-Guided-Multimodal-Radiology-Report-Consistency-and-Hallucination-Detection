import { render, screen, fireEvent } from '@testing-library/react';
import BatchPage from './BatchPage';
import BatchResultsPage from './BatchResultsPage';
import { getBatchById, getMyBatches, createBatch } from '../api/batchApi';
import { getMyTeams } from '../api/teamApi';
import { getMyRetention } from '../api/retentionApi';

// react-router v7 cannot be loaded by the Jest version in react-scripts 5,
// so the few router functions these pages use are replaced here.
const mockNavigate = jest.fn();
jest.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
  useParams: () => ({ id: 'b1' }),
  Link: ({ to, children, ...rest }) => <a href={to} {...rest}>{children}</a>,
}), { virtual: true });
jest.mock('../components/layout/Layout', () => ({ children }) => <div>{children}</div>);
jest.mock('../api/batchApi', () => ({
  createBatch: jest.fn(),
  getMyBatches: jest.fn(),
  getBatchById: jest.fn(),
}));
jest.mock('../api/teamApi', () => ({ getMyTeams: jest.fn() }));
jest.mock('../api/retentionApi', () => ({ getMyRetention: jest.fn() }));
jest.mock('../utils/socket', () => ({ connectSocket: () => ({ on: jest.fn(), off: jest.fn() }) }));

// react-scripts resets mocks before every test, so implementations are set here
beforeEach(() => {
  getMyTeams.mockResolvedValue({ teams: [] });
  getMyRetention.mockResolvedValue({ effectiveRetentionDays: 30 });
});

test('batch results are listed in the order the server ranked them (F11)', async () => {
  getBatchById.mockResolvedValue({
    batch: {
      _id: 'b1',
      name: 'Ward B',
      createdAt: '2026-12-10T10:00:00Z',
      completedAt: null,
      progress: { total: 3, complete: 2, failed: 0, pending: 1 },
      items: [
        { _id: 'a2', status: 'complete', reliabilityScore: 30, hallucinationCount: 2, claimCount: 5, violationCount: 1, batchPosition: 2 },
        { _id: 'a1', status: 'complete', reliabilityScore: 88, hallucinationCount: 0, claimCount: 4, violationCount: 0, batchPosition: 1 },
        { _id: 'a3', status: 'checking_consistency', reliabilityScore: null, hallucinationCount: 0, claimCount: 0, violationCount: 0, batchPosition: 3 },
      ],
    },
  });
  render(<BatchResultsPage />);
  expect(await screen.findByText('Ward B')).toBeTruthy();
  expect(screen.getByText('2 of 3 processed · 2 complete')).toBeTruthy();
  const scores = screen.getAllByText(/^(30|88)$/).map((el) => el.textContent);
  expect(scores).toEqual(['30', '88']);
  expect(screen.getByText('Checking consistency')).toBeTruthy();
  fireEvent.click(screen.getByText('30'));
  expect(mockNavigate).toHaveBeenCalledWith('/results/a2');
});

test('batch form needs an image and a report for every pair', async () => {
  getMyBatches.mockResolvedValue({ batches: [] });
  render(<BatchPage />);
  expect(await screen.findByText('No batches yet.')).toBeTruthy();
  expect(screen.getByText(/deleted permanently after 30 days/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Run Batch' }).disabled).toBe(true);
  fireEvent.click(screen.getByText(/Add pair/));
  expect(screen.getByText(/Add pair \(3\/10\)/)).toBeTruthy();
  expect(createBatch).not.toHaveBeenCalled();
});
