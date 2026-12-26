import { useState } from 'react';
import { CloudUpload, ListChecks, Gauge, FileCheck2 } from 'lucide-react';
import Modal from '../common/Modal';
import { useAuth } from '../../context/AuthContext';
import { updatePreferences } from '../../api/preferencesApi';

const STEPS = [
  {
    icon: CloudUpload,
    title: 'Upload an X-ray and its report',
    text: 'Open New Analysis, add a chest X-ray (JPEG, PNG or DICOM) and paste the report. Include both Findings and Impression, so that the two can be compared.',
  },
  {
    icon: ListChecks,
    title: 'See what was checked',
    text: 'The report is split into single claims. Each one is compared with the image: green is verified, yellow is uncertain, red means the image does not support it. Select a claim to see where it is on the X-ray and why it got its result.',
  },
  {
    icon: Gauge,
    title: 'Read the scores',
    text: 'The risk of a claim goes from 0 (supported) to 100 (contradicted). The reliability score sums up the whole report: 66 or more is high, 36 to 65 needs a closer look, 35 or less means the whole report should be reviewed. Question marks next to a term explain it.',
  },
  {
    icon: FileCheck2,
    title: 'Decide on the corrected report',
    text: 'The app suggests a corrected version with the changes marked. Accept it, go through the changes one by one, write your own version, or keep the original. The result can be exported as a PDF. The AI can be wrong, so the decision stays with you.',
  },
];

/** F25 — four-step walkthrough. Shown once to new users, and from the help menu. */
export default function Onboarding({ onClose }) {
  const [step, setStep] = useState(0);
  const { user, updateUser } = useAuth();
  const { icon: Icon, title, text } = STEPS[step];
  const last = step === STEPS.length - 1;

  const finish = () => {
    if (!user?.onboardingCompleted) {
      updateUser({ onboardingCompleted: true });
      updatePreferences({ onboardingCompleted: true }).catch(() => {});
    }
    onClose?.();
  };

  return (
    <Modal title={`Getting started — step ${step + 1} of ${STEPS.length}`} onClose={finish}>
      <div className="p-6 text-center" aria-live="polite">
        <div className="w-14 h-14 mx-auto mb-4 rounded bg-row-selected flex items-center justify-center">
          <Icon className="w-7 h-7 text-accent-teal" />
        </div>
        <h3 className="text-base font-bold text-text-dark mb-2">{title}</h3>
        <p className="text-sm text-text-medium leading-relaxed">{text}</p>
        <div className="flex justify-center gap-1.5 mt-5" aria-hidden="true">
          {STEPS.map((s, i) => (
            <span key={s.title} className={`w-6 h-1 ${i <= step ? 'bg-accent-teal' : 'bg-border-light'}`} />
          ))}
        </div>
      </div>
      <div className="flex items-center justify-between px-4 py-3 border-t border-border-light">
        <button onClick={finish} className="text-xs font-semibold text-text-medium hover:text-text-dark">
          {last ? '' : 'Skip'}
        </button>
        <div className="flex gap-2">
          {step > 0 && (
            <button
              onClick={() => setStep(step - 1)}
              className="px-4 py-2 text-xs font-semibold uppercase tracking-wider border border-border-light rounded text-text-dark hover:bg-row-hover"
            >
              Back
            </button>
          )}
          <button
            onClick={() => (last ? finish() : setStep(step + 1))}
            className="px-4 py-2 text-xs font-semibold uppercase tracking-wider bg-chrome-section text-white rounded hover:bg-chrome-section-alt"
          >
            {last ? 'Start' : 'Next'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
