import { Link } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';

/**
 * F19 — data handling notice shown at every upload.
 * retentionDays: the user's effective auto-deletion period (null = kept until deleted)
 */
export default function DataHandlingNotice({ retentionDays }) {
  return (
    <div className="flex items-start gap-2 p-3 bg-row-selected border border-border-light rounded-sm text-xs text-text-dark">
      <ShieldCheck className="w-4 h-4 text-accent-teal shrink-0 mt-0.5" />
      <p>
        <span className="font-semibold">Data handling:</span> the report text is stored encrypted; the X-ray image is
        stored in the project&apos;s Cloudinary account. Do not upload images or reports that contain patient names or
        other identifiers.{' '}
        {retentionDays
          ? `This analysis and its image will be deleted permanently after ${retentionDays} days.`
          : 'This analysis is kept until you delete it.'}{' '}
        <Link to="/settings" className="text-accent-teal hover:underline">Change data retention</Link>
      </p>
    </div>
  );
}
