import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { HelpCircle } from 'lucide-react';
import { GLOSSARY } from '../../data/glossary';

/** F30 — small question mark next to a term. Click or press Enter for its definition. */
export default function HelpTip({ term, light = false }) {
  const [open, setOpen] = useState(false);
  const [shift, setShift] = useState(0);
  const wrapper = useRef(null);
  const bubble = useRef(null);
  const id = useId();
  const entry = GLOSSARY[term];

  useEffect(() => {
    if (!open) return undefined;
    // Keep the bubble inside the window
    const box = bubble.current?.getBoundingClientRect();
    if (box) {
      const right = box.right - (window.innerWidth - 8);
      if (right > 0) setShift(-right);
      else if (box.left < 8) setShift(8 - box.left);
    }
    const onDown = (e) => {
      if (!wrapper.current?.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      setShift(0);
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!entry) return null;
  return (
    <span ref={wrapper} className="relative inline-flex align-middle">
      <button
        type="button"
        aria-label={`What is ${entry.term}?`}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={(e) => {
          e.stopPropagation();
          setOpen(!open);
        }}
        className={`ml-1 ${light ? 'text-white/70 hover:text-white' : 'text-text-light hover:text-accent-teal'}`}
      >
        <HelpCircle className="w-3.5 h-3.5" />
      </button>
      {open && (
        <span
          ref={bubble}
          id={id}
          role="tooltip"
          style={{ transform: `translateX(calc(-50% + ${shift}px))` }}
          className="absolute z-40 top-full left-1/2 mt-1 w-64 max-w-[90vw] p-3 rounded bg-tooltip-bg text-tooltip-text text-xs font-normal normal-case tracking-normal text-left leading-relaxed whitespace-normal"
        >
          <strong className="block mb-1">{entry.term}</strong>
          {entry.text}
          <Link to="/glossary" className="block mt-1.5 text-accent-teal-light underline">
            Open the glossary
          </Link>
        </span>
      )}
    </span>
  );
}
