import { BarChart3, Users, ScrollText, Megaphone, Settings, HardDrive, MessageSquare, Download, Timer, Bug } from 'lucide-react';
import Layout from '../components/layout/Layout';
import MetricsDashboard from './admin/MetricsDashboard';
import UserManagement from './admin/UserManagement';
import AuditLogViewer from './admin/AuditLogViewer';
import AnnouncementBroadcaster from './admin/AnnouncementBroadcaster';
import ModelConfig from './admin/ModelConfig';
import QuotaManagement from './admin/QuotaManagement';
import FeedbackInbox from './admin/FeedbackInbox';
import ResearchExport from './admin/ResearchExport';
import RetentionPolicy from './admin/RetentionPolicy';
import { useAuth } from '../context/AuthContext';
import { Navigate, useSearchParams } from 'react-router-dom';
import BugReportInbox from './admin/BugReportInbox';

const tabs = [
  { id: 'metrics',       label: 'SYSTEM METRICS',   icon: BarChart3      },
  { id: 'users',         label: 'USER MANAGEMENT',  icon: Users          },
  { id: 'audit',         label: 'AUDIT LOGS',        icon: ScrollText     },
  { id: 'announcements', label: 'ANNOUNCEMENTS',     icon: Megaphone      },
  { id: 'model',         label: 'MODEL CONFIG',      icon: Settings       },
  { id: 'quota',         label: 'STORAGE & QUOTA',   icon: HardDrive      },
  { id: 'retention',     label: 'DATA RETENTION',    icon: Timer          },
  { id: 'reports',       label: 'BUG REPORTS',       icon: Bug            },
  { id: 'feedback',      label: 'AI VERDICT FEEDBACK', icon: MessageSquare },
  { id: 'export',        label: 'RESEARCH EXPORT',   icon: Download       },
];

export default function AdminPage() {
  const { user } = useAuth();
  // The tab is in the address, so notifications can link to it
  const [params, setParams] = useSearchParams();
  const activeTab = tabs.some((t) => t.id === params.get('tab')) ? params.get('tab') : 'metrics';
  const setActiveTab = (tab) => setParams({ tab }, { replace: true });

  if (user?.role !== 'admin') {
    return <Navigate to="/" replace />;
  }

  return (
    <Layout>
      <div className="bg-chrome-section px-4 py-2 mb-3 flex items-center gap-2">
        <span className="text-white font-semibold text-sm tracking-wide uppercase">
          Admin Panel
        </span>
      </div>

      <div className="bg-panel border border-border-light mb-3 flex overflow-x-auto">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            aria-current={activeTab === tab.id ? 'page' : undefined}
            className={`flex items-center gap-2 px-4 py-3 text-xs font-semibold tracking-wide
                        whitespace-nowrap border-b-2 transition-colors
                        ${activeTab === tab.id
                          ? 'border-accent-teal text-accent-teal bg-panel'
                          : 'border-transparent text-text-medium hover:text-text-dark hover:bg-row-hover'
                        }`}
          >
            <tab.icon className="w-4 h-4" />
            {tab.label}
          </button>
        ))}
      </div>

      <div>
        {activeTab === 'metrics'       && <MetricsDashboard />}
        {activeTab === 'users'         && <UserManagement />}
        {activeTab === 'audit'         && <AuditLogViewer />}
        {activeTab === 'announcements' && <AnnouncementBroadcaster />}
        {activeTab === 'model'         && <ModelConfig />}
        {activeTab === 'quota'         && <QuotaManagement />}
        {activeTab === 'retention'     && <RetentionPolicy />}
        {activeTab === 'reports'       && <BugReportInbox />}
        {activeTab === 'feedback'      && <FeedbackInbox />}
        {activeTab === 'export'        && <ResearchExport />}
      </div>
    </Layout>
  );
}