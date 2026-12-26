import { useMemo } from 'react';
import { REGIONS, matchRegions } from '../../utils/regions';

const COLORS = { hallucinated: '#FF1744', uncertain: '#FF9100', supported: '#00BFA5' };
const RANK = { supported: 1, uncertain: 2, hallucinated: 3 };
const VERDICT_TEXT = { hallucinated: 'hallucinated', uncertain: 'uncertain', supported: 'verified' };

const SHAPES = {
  'right-upper': 'M92 52 C70 58 56 88 52 122 L98 122 L100 60 Z',
  'right-lower': 'M51 126 C46 152 44 176 48 196 C64 186 82 186 97 194 L98 126 Z',
  'left-upper': 'M148 52 C170 58 184 88 188 122 L142 122 L140 60 Z',
  'left-lower': 'M189 126 C194 152 196 176 192 196 C182 188 176 187 170 188 C172 164 160 142 142 134 L142 126 Z',
  heart: 'M106 130 C124 122 148 130 160 148 C172 166 170 186 160 192 L108 192 C100 174 100 146 106 130 Z',
  mediastinum: 'M108 44 L132 44 L134 122 C124 118 114 120 106 125 Z',
};
const PLEURA = {
  'right-pleura': 'M92 45 C62 52 46 90 41 134 C38 164 38 186 42 206 C60 196 80 194 98 202',
  'left-pleura': 'M148 45 C178 52 194 90 199 134 C202 164 202 186 198 206 C180 196 172 196 164 200',
};

/**
 * "Anatomical Heatmap": a schematic chest. Each area has the colour of the worst
 * verdict of the claims about it. Selecting an area selects its claim.
 */
export default function AnatomyMap({ claims, selectedClaim, onClaimSelect }) {
  const areas = useMemo(() => {
    const map = {};
    (claims || []).forEach((claim, index) => {
      matchRegions(claim.anatomicalRegion).forEach((id) => {
        const area = (map[id] = map[id] || { verdict: null, claims: [] });
        area.claims.push(index);
        if (!area.verdict || RANK[claim.verdict] > RANK[area.verdict]) {
          area.verdict = claim.verdict;
          area.worst = index;
        }
      });
    });
    return map;
  }, [claims]);

  const props = (id, outline = false) => {
    const area = areas[id];
    const { label } = REGIONS.find((r) => r.id === id);
    const color = area ? COLORS[area.verdict] : '#546E7A';
    const active = area?.claims.includes(selectedClaim);
    const pick = () => {
      if (!area) return;
      // The worst claim first; clicking again goes on to the next one
      const at = area.claims.indexOf(selectedClaim);
      onClaimSelect?.(at === -1 ? area.worst : area.claims[(at + 1) % area.claims.length]);
    };
    return {
      stroke: active ? '#FFFFFF' : color,
      strokeWidth: outline ? (active ? 7 : 5) : active ? 2.5 : 1,
      fill: outline ? 'none' : color,
      fillOpacity: area ? 0.55 : 0.18,
      strokeOpacity: area ? 1 : 0.6,
      ...(area
        ? {
            role: 'button',
            tabIndex: 0,
            'aria-label': `${label}: ${area.claims.length} claim${area.claims.length === 1 ? '' : 's'}, worst ${VERDICT_TEXT[area.verdict]}`,
            className: 'cursor-pointer',
            onClick: pick,
            onKeyDown: (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                pick();
              }
            },
          }
        : {}),
    };
  };

  const tip = (id) => <title>{REGIONS.find((r) => r.id === id).label}</title>;

  return (
    <div className="bg-black border border-border-light rounded-sm overflow-hidden">
      <svg viewBox="0 0 240 236" className="w-full h-auto max-h-[340px]" role="group" aria-label="Map of the chest with the claims of this report">
        <g {...props('bones')} fill="none" strokeWidth={areas.bones?.claims.includes(selectedClaim) ? 4 : 2.5}>
          {tip('bones')}
          <path d="M112 38 C88 30 60 30 34 42 M128 38 C152 30 180 30 206 42" />
          {[66, 90, 114, 138, 162].map((y) => (
            <path key={y} strokeOpacity="0.45" d={`M100 ${y} C80 ${y - 12} 54 ${y - 2} 38 ${y + 20} M140 ${y} C160 ${y - 12} 186 ${y - 2} 202 ${y + 20}`} />
          ))}
        </g>
        {Object.entries(SHAPES).filter(([id]) => id !== 'heart').map(([id, d]) => (
          <path key={id} d={d} {...props(id)}>{tip(id)}</path>
        ))}
        <path d={SHAPES.heart} {...props('heart')}>{tip('heart')}</path>
        {Object.entries(PLEURA).map(([id, d]) => (
          <path key={id} d={d} strokeLinecap="round" {...props(id, true)}>{tip(id)}</path>
        ))}
        <g fill="#FFFFFF" fontSize="8" textAnchor="middle" pointerEvents="none">
          <text x="10" y="14" textAnchor="start">R</text>
          <text x="230" y="14" textAnchor="end">L</text>
          <text x="77" y="102">Upper lung</text>
          <text x="163" y="102">Upper lung</text>
          <text x="73" y="160">Lower lung</text>
          <text x="180" y="142" fontSize="7">Lower</text>
          <text x="133" y="166">Heart</text>
          <text x="120" y="86" fontSize="6.5">Mediastinum</text>
          <text x="30" y="226" textAnchor="start">Right pleura</text>
          <text x="210" y="226" textAnchor="end">Left pleura</text>
        </g>
      </svg>
    </div>
  );
}
