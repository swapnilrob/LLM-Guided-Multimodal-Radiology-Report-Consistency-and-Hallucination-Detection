// Areas of a frontal chest X-ray for the anatomical map. The patient's left side
// is on the right side of the picture.
export const REGIONS = [
  { id: 'right-upper', label: 'Right upper lung' },
  { id: 'right-lower', label: 'Right lower lung' },
  { id: 'left-upper', label: 'Left upper lung' },
  { id: 'left-lower', label: 'Left lower lung' },
  { id: 'heart', label: 'Heart' },
  { id: 'mediastinum', label: 'Mediastinum' },
  { id: 'right-pleura', label: 'Right pleura' },
  { id: 'left-pleura', label: 'Left pleura' },
  { id: 'bones', label: 'Bones' },
];

/** Areas of the map that a region text such as "left lower lobe" is about. */
export const matchRegions = (text) => {
  const t = String(text || '').toLowerCase();
  if (!t) return [];
  const left = /\bleft\b|lingula/.test(t);
  const right = /\bright\b/.test(t);
  const sides = left && !right ? ['left'] : right && !left ? ['right'] : ['right', 'left'];

  if (/pleura|costophrenic|effusion|pneumothorax/.test(t)) return sides.map((s) => `${s}-pleura`);
  if (/cardiomediastin/.test(t)) return ['heart', 'mediastinum'];
  if (/heart|cardiac|ventric|atri(um|al)/.test(t)) return ['heart'];
  if (/mediastin|hil(um|ar|a)\b|aort|trachea|airway|carina/.test(t)) return ['mediastinum'];
  if (/bone|rib|spine|vertebr|clavic|osseous|shoulder|skelet|thoracic cage|scapula/.test(t)) return ['bones'];
  if (/lung|lobe|pulmon|basilar|base|bases|apex|apic|perihilar|lingula|zone/.test(t)) {
    const upper = /upper|apex|apic|apices/.test(t);
    const lower = /lower|base|basilar|basal|middle|lingula/.test(t);
    const levels = upper && !lower ? ['upper'] : lower && !upper ? ['lower'] : ['upper', 'lower'];
    return sides.flatMap((s) => levels.map((l) => `${s}-${l}`));
  }
  return [];
};
