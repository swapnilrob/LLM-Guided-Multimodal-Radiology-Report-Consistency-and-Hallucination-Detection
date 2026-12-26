import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BookOpen, Bug, HelpCircle, LifeBuoy, PlayCircle } from 'lucide-react';
import Onboarding from './Onboarding';
import ReportProblemModal from './ReportProblemModal';
import { useAuth } from '../../context/AuthContext';

/** Help menu in the top bar: walkthrough (F25), glossary (F30), reports (F38). */
export default function HelpMenu() {
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState(null); // 'tour' | 'report'
  const navigate = useNavigate();
  const { user } = useAuth();
  const wrapper = useRef(null);
  const showTour = dialog === 'tour' || (!!user && user.onboardingCompleted === false);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (!wrapper.current?.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const items = [
    { icon: PlayCircle, label: 'Getting started', run: () => setDialog('tour') },
    { icon: BookOpen, label: 'Glossary', run: () => navigate('/glossary') },
    { icon: Bug, label: 'Report a problem', run: () => setDialog('report') },
    { icon: LifeBuoy, label: 'My reports', run: () => navigate('/support') },
  ];

  return (
    <div className="relative" ref={wrapper}>
      <button
        onClick={() => setOpen(!open)}
        aria-label="Help"
        aria-haspopup="menu"
        aria-expanded={open}
        title="Help"
        className="flex text-white/60 hover:text-white transition-colors"
      >
        <HelpCircle className="w-4 h-4" />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-8 w-52 bg-panel border border-border-light rounded z-50 py-1">
          {items.map((item) => (
            <button
              key={item.label}
              role="menuitem"
              onClick={() => {
                setOpen(false);
                item.run();
              }}
              className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium tracking-normal text-text-dark hover:bg-row-hover text-left"
            >
              <item.icon className="w-4 h-4 text-accent-teal" />
              {item.label}
            </button>
          ))}
        </div>
      )}
      {showTour && <Onboarding onClose={() => setDialog(null)} />}
      {dialog === 'report' && <ReportProblemModal onClose={() => setDialog(null)} />}
    </div>
  );
}
