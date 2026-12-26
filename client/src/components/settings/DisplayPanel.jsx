import SectionHeader from '../common/SectionHeader';
import { useTheme } from '../../context/ThemeContext';

const OPTIONS = {
  theme: [['light', 'Light'], ['dark', 'Dark']],
  fontSize: [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']],
};

function Choice({ legend, options, value, onChange }) {
  return (
    <fieldset>
      <legend className="text-sm font-medium text-text-dark mb-1.5">{legend}</legend>
      <div className="flex gap-2">
        {options.map(([key, label]) => (
          <button
            key={key} type="button" aria-pressed={value === key} onClick={() => onChange(key)}
            className={`px-4 py-2 text-sm font-medium rounded border ${
              value === key ? 'bg-accent-teal text-white border-accent-teal' : 'bg-panel text-text-dark border-border-light hover:border-accent-teal'
            }`}
          >
            {label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

/** F24 — theme, text size and contrast. */
export default function DisplayPanel({ number }) {
  const { display, updateDisplay } = useTheme();
  return (
    <div className="bg-panel rounded border border-border-light overflow-hidden">
      <SectionHeader number={number} title="DISPLAY & ACCESSIBILITY" />
      <div className="p-4 space-y-4">
        <Choice legend="Theme" options={OPTIONS.theme} value={display.theme} onChange={(theme) => updateDisplay({ theme })} />
        <Choice legend="Text size" options={OPTIONS.fontSize} value={display.fontSize} onChange={(fontSize) => updateDisplay({ fontSize })} />
        <label className="flex items-center gap-2 text-sm text-text-dark cursor-pointer">
          <input type="checkbox" checked={display.highContrast} onChange={(e) => updateDisplay({ highContrast: e.target.checked })} />
          High contrast
        </label>
      </div>
    </div>
  );
}
