import { useId, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';

/** F22 — section that can be closed. `aside` is shown at the right end of the title row. */
export default function Collapsible({ title, aside = null, children, defaultOpen = true, className = '' }) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  const Icon = open ? ChevronDown : ChevronRight;
  return (
    <section className={className}>
      <div className="flex items-center gap-2 mb-1.5">
        <button
          type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-controls={id}
          className="flex items-center gap-1 text-xs font-semibold text-text-medium uppercase tracking-wide hover:text-text-dark"
        >
          <Icon className="w-3.5 h-3.5" />
          {title}
        </button>
        <span className="ml-auto flex items-center">{aside}</span>
      </div>
      <div id={id} hidden={!open}>{children}</div>
    </section>
  );
}
