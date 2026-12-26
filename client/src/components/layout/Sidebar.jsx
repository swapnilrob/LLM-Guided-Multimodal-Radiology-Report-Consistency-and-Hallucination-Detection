import { useNavigate, useLocation } from 'react-router-dom';
import { Home, FileText, Sparkles, Settings, BarChart3, Shield, Users, Layers } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';

export default function Sidebar({ onNavigate }) {
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();

  const sidebarItems = [
  { icon: Home, path: '/', title: 'Dashboard' },
  { icon: FileText, path: '/history', title: 'Reports' },
  { icon: Sparkles, path: '/upload', title: 'New Analysis' },
  { icon: Layers, path: '/batch', title: 'Batch Analysis' },
  { icon: BarChart3, path: '/analytics', title: 'Analytics' },
  { icon: Users, path: '/teams', title: 'Teams' },
  { icon: Settings, path: '/settings', title: 'Settings' },
  ...(user?.role === 'admin' ? [{ icon: Shield, path: '/admin', title: 'Admin Panel' }] : []),
];

  const isActive = (path) =>
    location.pathname === path || (path !== '/' && location.pathname.startsWith(`${path}/`));

  const handleClick = (path) => {
    navigate(path);
    if (onNavigate) onNavigate();
  };

  return (
    <nav aria-label="Main" className="bg-chrome-dark w-12 flex flex-col items-center py-4 gap-4 h-full">
      {sidebarItems.map((item) => (
        <button
          key={item.path}
          onClick={() => handleClick(item.path)}
          title={item.title}
          aria-label={item.title}
          aria-current={isActive(item.path) ? 'page' : undefined}
          className={`p-2 rounded transition-colors
                     ${isActive(item.path)
                       ? 'text-white border-l-2 border-white'
                       : 'text-white/60 hover:text-white'
                     }`}
        >
          <item.icon className="w-5 h-5" />
        </button>
      ))}
    </nav>
  );
}