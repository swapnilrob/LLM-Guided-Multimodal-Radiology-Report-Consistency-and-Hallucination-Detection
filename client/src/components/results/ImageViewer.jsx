import { useRef, useState } from 'react';
import { Eye, EyeOff, Flame, ZoomIn, ZoomOut } from 'lucide-react';
import HelpTip from '../help/HelpTip';

const COLORS = {
  hallucinated: { border: '#D32F2F', bg: 'rgba(211, 47, 47, 0.15)', heat: '255, 23, 68' },
  supported: { border: '#388E3C', bg: 'rgba(56, 142, 60, 0.15)', heat: '0, 191, 165' },
  uncertain: { border: '#FBC02D', bg: 'rgba(251, 192, 45, 0.15)', heat: '255, 145, 0' },
};
const HEAT_ORDER = ['supported', 'uncertain', 'hallucinated']; // the hottest is painted last
const claimLabel = (index) => `C-${String(index + 1).padStart(2, '0')}`;
const hasBox = (claim) => ['x', 'y', 'width', 'height'].every((k) => typeof claim.boundingBox?.[k] === 'number');
const place = (box) => ({ left: `${box.x}%`, top: `${box.y}%`, width: `${box.width}%`, height: `${box.height}%` });

/**
 * X-ray with the areas of the claims, as boxes or as a heatmap (F08).
 *
 * drawing    true while an area for a comment is being marked (F43)
 * onDrawn    ({ x, y, width, height } | null) => void, in percent of the image
 * marked     area to highlight: the one just drawn, or the one of a comment
 */
export default function ImageViewer({ imageUrl, claims, selectedClaim, onClaimSelect, drawing = false, onDrawn, marked = null }) {
  const [showOverlays, setShowOverlays] = useState(true);
  const [heatmap, setHeatmap] = useState(false);
  const [hovered, setHovered] = useState(null);
  const [zoom, setZoom] = useState(1);
  const [draft, setDraft] = useState(null); // { x0, y0, x1, y1 }
  const picture = useRef(null);

  const boxes = (claims || []).map((claim, index) => ({ claim, index })).filter(({ claim }) => hasBox(claim));
  const active = hovered ?? (selectedClaim !== null && selectedClaim !== undefined ? selectedClaim : null);
  const activeBox = boxes.find((b) => b.index === active);

  const point = (e) => {
    const r = picture.current.getBoundingClientRect();
    const clamp = (v) => Math.max(0, Math.min(100, v));
    return { x: clamp(((e.clientX - r.left) / r.width) * 100), y: clamp(((e.clientY - r.top) / r.height) * 100) };
  };
  const toRegion = (d) => ({
    x: Math.min(d.x0, d.x1), y: Math.min(d.y0, d.y1), width: Math.abs(d.x1 - d.x0), height: Math.abs(d.y1 - d.y0),
  });
  const startDraw = (e) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = point(e);
    setDraft({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
  };
  const moveDraw = (e) => {
    if (!draft) return;
    const p = point(e);
    setDraft((d) => ({ ...d, x1: p.x, y1: p.y }));
  };
  const endDraw = () => {
    if (!draft) return;
    const area = toRegion(draft);
    setDraft(null);
    onDrawn?.(area.width >= 1 && area.height >= 1 ? area : null);
  };

  const iconButton = 'p-1 text-text-medium hover:text-accent-teal transition-colors';

  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <p className="text-xs font-semibold text-text-medium uppercase tracking-wide flex items-center">
          X-Ray Image<HelpTip term={heatmap ? 'heatmap' : 'bounding-box'} />
        </p>
        <div className="flex items-center gap-1">
          <button onClick={() => setZoom((z) => Math.max(1, z - 0.25))} className={iconButton} aria-label="Zoom out" title="Zoom out"><ZoomOut className="w-3.5 h-3.5" /></button>
          <span className="text-xs text-text-medium w-10 text-center">{Math.round(zoom * 100)}%</span>
          <button onClick={() => setZoom((z) => Math.min(3, z + 0.25))} className={iconButton} aria-label="Zoom in" title="Zoom in"><ZoomIn className="w-3.5 h-3.5" /></button>
          {boxes.length > 0 && (
            <>
              <button onClick={() => setHeatmap(!heatmap)} aria-pressed={heatmap} aria-label="Heatmap" title={heatmap ? 'Show boxes' : 'Show heatmap'}
                className={`p-1 ${heatmap ? 'text-status-hallucinated' : 'text-text-medium hover:text-accent-teal'}`}>
                <Flame className="w-3.5 h-3.5" />
              </button>
              <button onClick={() => setShowOverlays(!showOverlays)} aria-pressed={showOverlays} aria-label="Show claim areas" title={showOverlays ? 'Hide overlays' : 'Show overlays'}
                className={`p-1 ${showOverlays ? 'text-accent-teal' : 'text-text-medium'}`}>
                {showOverlays ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
              </button>
            </>
          )}
        </div>
      </div>

      {drawing && <p role="status" className="text-xs text-accent-teal mb-1">Drag over the X-ray to mark an area.</p>}

      {imageUrl ? (
        <div className="relative border border-border-light rounded-sm overflow-hidden bg-black">
          <div className="overflow-auto max-h-[500px]">
            <div ref={picture} className="relative" style={{ width: `${zoom * 100}%` }}>
              <img src={imageUrl} alt="Chest X-ray" className="block w-full h-auto" draggable={false} />

              {showOverlays && heatmap && (
                <div className="absolute inset-0 pointer-events-none" data-testid="heatmap">
                  {[...boxes]
                    .sort((a, b) => HEAT_ORDER.indexOf(a.claim.verdict) - HEAT_ORDER.indexOf(b.claim.verdict))
                    .map(({ claim, index }) => {
                      const { heat } = COLORS[claim.verdict] || COLORS.uncertain;
                      const box = claim.boundingBox;
                      // Larger than the box, so that the colour fades out over its edge
                      const area = { x: box.x - box.width * 0.2, y: box.y - box.height * 0.2, width: box.width * 1.4, height: box.height * 1.4 };
                      return (
                        <div key={index} className="absolute" style={{ ...place(area), background: `radial-gradient(closest-side, rgba(${heat}, 0.65), rgba(${heat}, 0.3) 55%, rgba(${heat}, 0))` }} />
                      );
                    })}
                </div>
              )}

              {showOverlays && boxes.map(({ claim, index }) => {
                const colors = COLORS[claim.verdict] || COLORS.uncertain;
                const isActive = active === index;
                return (
                  <button
                    key={index} type="button"
                    aria-label={`${claimLabel(index)}: ${claim.text || ''}`}
                    onClick={() => onClaimSelect?.(index)}
                    onMouseEnter={() => setHovered(index)} onMouseLeave={() => setHovered(null)}
                    onFocus={() => setHovered(index)} onBlur={() => setHovered(null)}
                    className="absolute block"
                    style={{
                      ...place(claim.boundingBox),
                      border: `2px solid ${heatmap && !isActive ? 'transparent' : colors.border}`,
                      backgroundColor: isActive && !heatmap ? colors.bg : 'transparent',
                      opacity: isActive ? 1 : 0.7,
                      zIndex: isActive ? 10 : 1,
                    }}
                  >
                    {(!heatmap || isActive) && (
                      <span className="absolute top-0 left-0 text-[0.625rem] font-bold px-1 text-white" style={{ backgroundColor: colors.border }}>{claimLabel(index)}</span>
                    )}
                  </button>
                );
              })}

              {(draft || marked) && (
                <div className="absolute pointer-events-none border-2 border-dashed border-white bg-white/20" style={{ ...place(draft ? toRegion(draft) : marked), zIndex: 15 }} />
              )}
              {drawing && (
                <div className="absolute inset-0 cursor-crosshair touch-none" style={{ zIndex: 20 }} data-testid="draw-area"
                  onPointerDown={startDraw} onPointerMove={moveDraw} onPointerUp={endDraw} onPointerCancel={() => setDraft(null)} />
              )}
            </div>
          </div>

          {boxes.length > 0 && showOverlays && (
            <div className="flex flex-wrap items-center gap-x-3 px-2 py-1 bg-black text-[0.625rem] text-white">
              {[['hallucinated', 'Hallucinated'], ['uncertain', 'Uncertain'], ['supported', 'Supported']].map(([key, label]) => (
                <span key={key} className="flex items-center gap-1">
                  <span className="w-2 h-2" style={{ backgroundColor: heatmap ? `rgb(${COLORS[key].heat})` : COLORS[key].border }} />{label}
                </span>
              ))}
            </div>
          )}
          {activeBox && showOverlays && (
            <div className="bg-tooltip-bg text-tooltip-text p-2.5 text-xs leading-relaxed" aria-live="polite">
              <p className="font-bold">{claimLabel(activeBox.index)}{activeBox.claim.anatomicalRegion ? ` · ${activeBox.claim.anatomicalRegion}` : ''}</p>
              <p>{activeBox.claim.text}</p>
            </div>
          )}
        </div>
      ) : (
        <div className="border border-border-light rounded-sm bg-input-bg h-48 flex items-center justify-center">
          <p className="text-xs text-text-medium">No image available</p>
        </div>
      )}
    </div>
  );
}
