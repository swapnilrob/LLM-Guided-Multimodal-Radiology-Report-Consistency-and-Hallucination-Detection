import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import AuditLogViewer from './admin/AuditLogViewer';
import UserManagement from './admin/UserManagement';
import ShareModal from '../components/results/ShareModal';
import ImageViewer from '../components/results/ImageViewer';
import { buildAnalysisHtml } from '../utils/exportPdf';
import { getAuditLogs, getAllUsers, suspendUser } from '../api/adminApi';
import { getSharesForAnalysis, revokeShare } from '../api/collaborationApi';

jest.mock('../api/adminApi', () => ({
  getUserActivity: jest.fn(), resetUserPassword: jest.fn(), bulkUserAction: jest.fn(),
  getAuditLogs: jest.fn(), getAllUsers: jest.fn(), suspendUser: jest.fn(), updateUserRole: jest.fn(), deleteUser: jest.fn(),
}));
jest.mock('../api/collaborationApi', () => ({
  shareAnalysis: jest.fn(), getSharesForAnalysis: jest.fn(), revokeShare: jest.fn(),
}));

jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { _id: 'me' } }) }));

beforeEach(() => { jest.spyOn(window, 'confirm').mockReturnValue(true); });

test('audit log shows the action and the user (F35)', async () => {
  getAuditLogs.mockResolvedValue({ data: { data: [
    { _id: '1', actionType: 'quota_updated', user: { fullName: 'Dr. Rahman', email: 'r@example.com' }, ipAddress: '::1', createdAt: '2026-12-26T10:00:00Z' },
  ], total: 1, pages: 1 } });
  render(<AuditLogViewer />);
  expect(await screen.findByText('Dr. Rahman')).toBeTruthy();
  expect(screen.getAllByText('quota updated').length).toBe(2); // badge and filter option
});

test('suspended users stay marked after loading and can be reactivated (F33)', async () => {
  getAllUsers.mockResolvedValue({ data: { data: [
    { _id: 'u1', fullName: 'A User', email: 'a@example.com', role: 'clinician', accountStatus: 'suspended' },
  ] } });
  suspendUser.mockResolvedValue({ data: { data: { accountStatus: 'active' } } });
  render(<UserManagement />);
  expect(await screen.findByText('Suspended')).toBeTruthy();
  fireEvent.click(screen.getByLabelText('Reactivate A User'));
  expect(await screen.findByText('Active')).toBeTruthy();
});

test('an active share link can be revoked (F40)', async () => {
  getSharesForAnalysis.mockResolvedValue({ shares: [
    { _id: 's1', sharedWith: { email: 'b@example.com' }, accessLevel: 'view', expiresAt: '2030-01-01', shareLink: 'x' },
  ] });
  revokeShare.mockResolvedValue({});
  render(<ShareModal analysisId="a1" onClose={() => {}} />);
  fireEvent.click(await screen.findByText('Revoke'));
  expect(await screen.findByText('No active links.')).toBeTruthy();
  expect(revokeShare).toHaveBeenCalledWith('s1');
});

test('claims without a location draw no box', () => {
  const none = { x: null, y: null, width: null, height: null };
  render(<MemoryRouter><ImageViewer imageUrl="x.png" claims={[
    { text: 'a', verdict: 'supported', boundingBox: none },
    { text: 'b', verdict: 'hallucinated', boundingBox: { x: 0, y: 5, width: 10, height: 10 } },
  ]} /></MemoryRouter>);
  expect(screen.queryByText('C-01')).toBeNull();
  expect(screen.getByText('C-02')).toBeTruthy();
});

test('the PDF has the X-ray, the user ID and annotations, all escaped (F26, F41)', () => {
  const html = buildAnalysisHtml(
    { _id: 'an1', imageUrl: 'https://img.test/x.png?a=1&b=2', claims: [{ _id: 'c1', text: 'Effusion', verdict: 'uncertain' }] },
    { user: { _id: 'u9', fullName: 'Dr. <b>X</b>' }, annotations: [{ claimId: 'c1', status: 'confirmed', note: 'Seen on lateral' }] }
  );
  expect(html).toContain('src="https://img.test/x.png?a=1&amp;b=2"');
  expect(html).toContain('User ID: u9');
  expect(html).toContain('Seen on lateral');
  expect(html).not.toContain('<b>X</b>');
});
