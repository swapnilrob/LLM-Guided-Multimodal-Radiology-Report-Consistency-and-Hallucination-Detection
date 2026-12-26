// F30 — short definitions for the help tips and the glossary page.
// The key is what <HelpTip term="..."> uses.
export const GLOSSARY = {
  'reliability-score': {
    term: 'Reliability score', group: 'AI and metrics',
    text: 'A number from 0 to 100 for the whole report. Supported claims raise it, uncertain claims count half, hallucinated claims count zero, and each contradiction takes off 10 points (30 at most).',
  },
  'risk-score': {
    term: 'Risk score', group: 'AI and metrics',
    text: 'How likely one claim is to be a hallucination: 0 means the image clearly supports it, 50 means the image cannot settle it, 100 means the image contradicts it.',
  },
  claim: {
    term: 'Claim', group: 'AI and metrics',
    text: 'One single statement taken from the report, such as "There is no pleural effusion". Every claim is checked on its own.',
  },
  hallucination: {
    term: 'Hallucination', group: 'AI and metrics',
    text: 'A statement that sounds right but has no support in the image.',
  },
  verdict: {
    term: 'Verdict', group: 'AI and metrics',
    text: 'The result for one claim: verified (the image supports it), uncertain (the image cannot settle it) or hallucination detected (the image contradicts it).',
  },
  confidence: {
    term: 'Confidence', group: 'AI and metrics',
    text: 'The model is asked the same question several times. Confidence is the share of answers that agree with the verdict, with the range the true value probably lies in (95% confidence interval).',
  },
  consistency: {
    term: 'Intra-report consistency', group: 'AI and metrics',
    text: 'Whether the parts of one report agree with each other, for example the Findings and the Impression.',
  },
  violation: {
    term: 'Consistency violation', group: 'AI and metrics',
    text: 'Two sentences of the same report that contradict each other.',
  },
  'location-error': {
    term: 'Location error', group: 'AI and metrics',
    text: 'The finding is visible, but not where the report says it is, for example left instead of right. It is reported separately from the verdict and does not change the reliability score.',
  },
  'bounding-box': {
    term: 'Bounding box', group: 'AI and metrics',
    text: 'A rectangle that shows roughly which part of the X-ray a claim is about. The model estimates it, so it is not a measurement.',
  },
  heatmap: {
    term: 'Heatmap', group: 'AI and metrics',
    text: 'Colours over the X-ray that show where risky claims are: red for hallucinated, orange for uncertain and green for supported claims.',
  },
  auroc: {
    term: 'AUROC', group: 'AI and metrics',
    text: 'Area under the receiver operating characteristic curve. It says how well a test separates two groups: 0.5 is guessing, 1.0 is perfect.',
  },
  precision: { term: 'Precision', group: 'AI and metrics', text: 'Of everything that was flagged, the share that was really wrong.' },
  recall: { term: 'Recall', group: 'AI and metrics', text: 'Of everything that was really wrong, the share that was flagged.' },
  'f1-score': { term: 'F1 score', group: 'AI and metrics', text: 'One number that combines precision and recall (their harmonic mean).' },
  llm: { term: 'Large language model (LLM)', group: 'AI and metrics', text: 'An AI model trained on very large amounts of text. Here it reads the report and explains its results.' },
  multimodal: { term: 'Multimodal model', group: 'AI and metrics', text: 'A model that can look at an image and read text at the same time.' },
  temperature: { term: 'Temperature', group: 'AI and metrics', text: 'How much the answers of a model vary. Low values give steadier answers.' },
  findings: { term: 'Findings', group: 'Radiology', text: 'The part of a report that describes what is seen in the image.' },
  impression: { term: 'Impression', group: 'Radiology', text: 'The part of a report that sums up what the findings mean.' },
  dicom: { term: 'DICOM', group: 'Radiology', text: 'The standard file format of medical images. Here a DICOM file is converted to a picture, and the patient data in the file is not kept.' },
  frontal: { term: 'Frontal view (PA / AP)', group: 'Radiology', text: 'An X-ray from the front or the back. The left side of the patient is on the right side of the picture.' },
  atelectasis: { term: 'Atelectasis', group: 'Radiology', text: 'A part of the lung that has collapsed or holds too little air.' },
  cardiomegaly: { term: 'Cardiomegaly', group: 'Radiology', text: 'An enlarged heart. On a frontal PA X-ray this usually means wider than half of the chest.' },
  mediastinum: { term: 'Cardiomediastinal silhouette', group: 'Radiology', text: 'The outline of the heart and the large vessels in the middle of the chest.' },
  consolidation: { term: 'Consolidation', group: 'Radiology', text: 'A lung area where the air is replaced by fluid, pus or cells. It looks white.' },
  'costophrenic-angle': { term: 'Costophrenic angle', group: 'Radiology', text: 'The sharp corner between ribs and diaphragm. A blunt corner can mean fluid.' },
  edema: { term: 'Pulmonary edema', group: 'Radiology', text: 'Too much fluid in the lungs, often caused by heart failure.' },
  hilum: { term: 'Hilum', group: 'Radiology', text: 'The area where airways and vessels enter the lung.' },
  opacity: { term: 'Opacity', group: 'Radiology', text: 'An area that looks whiter than it should. The word does not say what causes it.' },
  'pleural-effusion': { term: 'Pleural effusion', group: 'Radiology', text: 'Fluid between the lung and the chest wall.' },
  pneumothorax: { term: 'Pneumothorax', group: 'Radiology', text: 'Air between the lung and the chest wall, which lets the lung collapse.' },
};
