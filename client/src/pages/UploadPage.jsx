import { useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CloudUpload,
  X,
  FileText,
  Image as ImageIcon,
  AlertCircle,
  Loader2,
  Users,
  Camera,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { createAnalysis } from '../api/analysisApi';
import { getMyTeams } from '../api/teamApi';
import { getMyRetention } from '../api/retentionApi';
import DataHandlingNotice from '../components/common/DataHandlingNotice';
import Layout from '../components/layout/Layout';
import SectionHeader from '../components/common/SectionHeader';
import HelpTip from '../components/help/HelpTip';
import { checkImageFile, isDicomFile, ACCEPTED_FILES } from '../utils/imageFile';

export default function UploadPage() {
  const { token } = useAuth();
  const navigate = useNavigate();

  // ── Image upload state ──
  const [imageFile, setImageFile] = useState(null);        // the actual File object
  const [imagePreview, setImagePreview] = useState(null);  // base64 preview URL
  const [imageDragOver, setImageDragOver] = useState(false);

  // ── Report text state ──
  const [reportText, setReportText] = useState('');
  const [reportSource, setReportSource] = useState('ai'); // F39

  // ── H7: optional team workspace ──
  const [teams, setTeams] = useState([]);
  const [teamId, setTeamId] = useState('');

  // F19 — auto-deletion period shown in the data handling notice
  const [retentionDays, setRetentionDays] = useState(null);

  useEffect(() => {
    getMyTeams()
      .then((data) => setTeams(data.teams || []))
      .catch(() => setTeams([]));
    getMyRetention()
      .then((data) => setRetentionDays(data.effectiveRetentionDays ?? null))
      .catch(() => setRetentionDays(null));
  }, []);

  // ── UI state ──
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  // ── Ref for the hidden file input ──
  const fileInputRef = useRef(null);
  const cameraInputRef = useRef(null);

  // ── Handle image selection (from file picker or drop) ──
  const handleImageSelect = (file) => {
    const validationError = checkImageFile(file);
    if (validationError) {
      setError(validationError);
      return;
    }

    setError('');
    setImageFile(file);

    // Browsers cannot show DICOM files; the server converts them
    if (isDicomFile(file)) {
      setImagePreview(null);
      return;
    }

    // Create a preview URL so we can show a thumbnail
    const reader = new FileReader();
    reader.onloadend = () => {
      setImagePreview(reader.result);
    };
    reader.readAsDataURL(file);
  };

  // ── Drag-and-drop handlers ──
  const handleDragOver = (e) => {
    e.preventDefault();   // required to allow dropping
    setImageDragOver(true);
  };

  const handleDragLeave = (e) => {
    e.preventDefault();
    setImageDragOver(false);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setImageDragOver(false);

    const file = e.dataTransfer.files[0];
    if (file) {
      handleImageSelect(file);
    }
  };

  // ── File picker click handler ──
  const handleFilePickerClick = () => {
    fileInputRef.current?.click();
  };

  const handleFileInputChange = (e) => {
    const file = e.target.files[0];
    e.target.value = ''; // so that the same file can be chosen again
    if (file) {
      handleImageSelect(file);
    }
  };

  // ── Remove selected image ──
  const removeImage = () => {
    setImageFile(null);
    setImagePreview(null);
    // Reset the file input so the same file can be re-selected
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  // ── Submit handler ──
  const handleSubmit = async () => {
    // Validate that both inputs are provided
    if (!imageFile) {
      setError('Please upload a chest X-ray image.');
      return;
    }
    if (!reportText.trim()) {
      setError('Please enter the radiology report text.');
      return;
    }

    setError('');
    setLoading(true);

    try {
      // Build FormData — this is how files are sent to the backend
      const formData = new FormData();
      formData.append('image', imageFile);
      formData.append('reportText', reportText.trim());
      formData.append('reportSource', reportSource);
      if (teamId) formData.append('teamId', teamId);

      // Call the backend
      const data = await createAnalysis(token, formData);

      // Get the analysis ID from the response
      const analysisId = data.analysis?._id || data.analysisId || data._id;

      if (analysisId) {
        // Redirect to the processing page to watch the pipeline progress
        navigate(`/processing/${analysisId}`);
      } else {
        navigate('/');
      } 
    } catch (err) {
      console.error('Upload failed:', err);
      const message =
        err.response?.data?.message || 'Upload failed. Please try again.';
      setError(message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Layout>
      <div className="max-w-4xl mx-auto space-y-4">
        {/* ── Page Header ── */}
        <div>
          <h1 className="text-xl font-bold text-text-dark">New Analysis</h1>
          <p className="text-sm text-text-medium mt-0.5">
            Upload a chest X-ray image and its radiology report for verification
          </p>
        </div>

        {/* ── Error Message ── */}
        {error && (
          <div className="flex items-start gap-2 p-3 bg-red-50 border border-red-200 rounded text-status-hallucinated text-sm">
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* ── Panel 1: Image Upload ── */}
        <div className="bg-panel rounded border border-border-light overflow-hidden">
          <SectionHeader number="1" title="CHEST X-RAY IMAGE" />

          <div className="p-4">
            {/* If no image selected yet, show the drop zone */}
            {!imageFile ? (
              <div
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                onClick={handleFilePickerClick}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleFilePickerClick();
                  }
                }}
                role="button"
                tabIndex={0}
                className={`border-2 border-dashed rounded-sm p-10 flex flex-col items-center justify-center cursor-pointer transition-colors
                           ${
                             imageDragOver
                               ? 'border-border-focus bg-row-selected'
                               : 'border-border-light bg-input-bg hover:border-accent-teal-light'
                           }`}
              >
                <CloudUpload
                  className={`w-10 h-10 mb-3 ${
                    imageDragOver ? 'text-accent-teal' : 'text-text-light'
                  }`}
                />
                <p className="text-sm font-medium text-text-dark text-center">
                  Drag and drop your chest X-ray image here
                </p>
                <p className="text-xs text-text-medium mt-1 text-center">
                  or click to browse — JPEG or PNG up to 10 MB, DICOM up to 40 MB
                </p>
              </div>
            ) : (
              /* If image is selected, show the preview */
              <div className="flex items-start gap-4">
                {/* Thumbnail */}
                <div className="relative w-48 h-48 rounded border border-border-light overflow-hidden bg-black shrink-0">
                  {imagePreview ? (
                    <img
                      src={imagePreview}
                      alt="Chest X-ray preview"
                      className="w-full h-full object-contain"
                    />
                  ) : (
                    <p className="p-4 text-xs text-white text-center">DICOM file. The picture appears after the upload; patient data in the file is not kept.</p>
                  )}
                </div>

                {/* File info and remove button */}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-1">
                    <ImageIcon className="w-4 h-4 text-accent-teal shrink-0" />
                    <span className="text-sm font-medium text-text-dark truncate">
                      {imageFile.name}
                    </span>
                  </div>
                  <p className="text-xs text-text-medium">
                    {(imageFile.size / (1024 * 1024)).toFixed(2)} MB — {isDicomFile(imageFile) ? 'DICOM' : imageFile.type}
                  </p>
                  <button
                    onClick={removeImage}
                    className="mt-3 flex items-center gap-1 text-xs text-status-hallucinated hover:underline"
                  >
                    <X className="w-3 h-3" />
                    Remove image
                  </button>
                </div>
              </div>
            )}

            {/* Hidden file input — triggered by the drop zone click */}
            <input
              ref={fileInputRef}
              type="file"
              accept={ACCEPTED_FILES}
              onChange={handleFileInputChange}
              className="hidden"
            />

            {/* F31 — take a photo; only on devices with a touch screen */}
            {!imageFile && (
              <button
                type="button"
                onClick={() => cameraInputRef.current?.click()}
                className="mt-3 hidden [@media(pointer:coarse)]:flex w-full items-center justify-center gap-2 px-4 py-2.5 border border-border-light rounded text-sm font-semibold text-text-dark hover:border-accent-teal"
              >
                <Camera className="w-4 h-4 text-accent-teal" />
                Take a photo
              </button>
            )}
            <input
              ref={cameraInputRef}
              type="file"
              accept="image/jpeg,image/png"
              capture="environment"
              onChange={handleFileInputChange}
              className="hidden"
            />
          </div>
        </div> 

        {/* ── Panel 2: Report Text ── */}
        <div className="bg-panel rounded border border-border-light overflow-hidden">
          <SectionHeader number="2" title="RADIOLOGY REPORT TEXT" />

          <div className="p-4">
            <p className="text-xs text-text-medium mb-2">
              Paste the radiology report below. Include both Findings<HelpTip term="findings" /> and
              Impression<HelpTip term="impression" /> for the consistency<HelpTip term="consistency" /> check.
            </p>
            <label className="flex items-center gap-2 text-xs text-text-dark mb-2">
              Written by
              <select
                value={reportSource}
                onChange={(e) => setReportSource(e.target.value)}
                className="px-2 py-1 text-xs border border-border-light rounded-sm bg-input-bg text-text-dark focus:outline-none focus:border-border-focus"
              >
                <option value="ai">an AI system</option>
                <option value="human">a person</option>
                <option value="unknown">not known</option>
              </select>
            </label>
            <textarea
              aria-label="Report text"
              value={reportText}
              onChange={(e) => setReportText(e.target.value)}
              placeholder={`Findings: The lungs are clear bilaterally. There is no pleural effusion or pneumothorax. Heart size is normal. The mediastinal contours are unremarkable.\n\nImpression: No acute cardiopulmonary abnormality.`}
              rows={10}
              className="w-full bg-input-bg border border-border-light rounded-sm px-3 py-2.5 text-text-dark text-sm
                         placeholder:text-text-light
                         focus:border-border-focus focus:ring-1 focus:ring-border-focus focus:outline-none
                         transition-colors resize-y"
            />
            <div className="flex items-center justify-between mt-2">
              <p className="text-xs text-text-light">
                {reportText.length > 0
                  ? `${reportText.trim().split(/\s+/).filter(Boolean).length} words`
                  : 'No text entered'}
              </p>
              {reportText.length > 0 && (
                <button
                  onClick={() => setReportText('')}
                  className="text-xs text-text-medium hover:text-status-hallucinated transition-colors"
                >
                  Clear text
                </button>
              )}
            </div>
          </div>
        </div>

        {/* ── Panel 3: Team workspace (optional) ── */}
        {teams.length > 0 && (
          <div className="bg-panel rounded border border-border-light overflow-hidden">
            <SectionHeader number="3" title="TEAM WORKSPACE (OPTIONAL)" />
            <div className="p-4 flex flex-wrap items-center gap-3">
              <Users className="w-4 h-4 text-text-light" />
              <select
                value={teamId}
                onChange={(e) => setTeamId(e.target.value)}
                className="px-3 py-2 text-sm border border-border-light rounded-sm bg-input-bg text-text-dark focus:outline-none focus:border-border-focus"
              >
                <option value="">Private — only me</option>
                {teams.map((t) => (
                  <option key={t._id} value={t._id}>{t.name}</option>
                ))}
              </select>
              <p className="text-xs text-text-medium">Members of the selected team can open and comment on this analysis.</p>
            </div>
          </div>
        )}

        {/* ── Submit Section ── */}
        <div className="bg-panel rounded border border-border-light p-4 space-y-3">
          <DataHandlingNotice retentionDays={retentionDays} />
          <div className="flex items-center justify-between">
            {/* Readiness checklist */}
            <div className="flex items-center gap-4 text-xs">
              <span className={`flex items-center gap-1 ${imageFile ? 'text-status-verified' : 'text-text-light'}`}>
                <span className={`w-2 h-2 rounded-full ${imageFile ? 'bg-status-verified' : 'bg-border-light'}`} />
                Image uploaded
              </span>
              <span className={`flex items-center gap-1 ${reportText.trim() ? 'text-status-verified' : 'text-text-light'}`}>
                <span className={`w-2 h-2 rounded-full ${reportText.trim() ? 'bg-status-verified' : 'bg-border-light'}`} />
                Report entered
              </span>
            </div>

            {/* Submit button */}
            <button
              onClick={handleSubmit}
              disabled={loading || !imageFile || !reportText.trim()}
              className="flex items-center gap-2 bg-chrome-section text-white px-6 py-2.5 rounded font-semibold text-sm uppercase tracking-wider
                         hover:bg-chrome-section-alt transition-colors
                         disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Submitting...
                </>
              ) : (
                <>
                  <FileText className="w-4 h-4" />
                  Run Analysis
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </Layout>
  );
}  