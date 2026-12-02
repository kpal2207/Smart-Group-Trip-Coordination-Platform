import { memo } from 'react';
import { destinationScene } from '../../utils/destinationScene';

/**
 * Editorial destination artwork (decorative): layered landscapes chosen from
 * the destination name. Purely presentational and hidden from screen readers.
 */
function DestinationArt({ destination, title, className = '' }) {
  const { kind, seed, palette } = destinationScene(destination, title);
  const [sky1, sky2, mid, deep, ground, light] = palette;
  const sunX = 120 + (seed % 200);
  const id = `art-${seed}`;
  return (
    <svg className={`destination-art ${className}`} viewBox="0 0 400 240" preserveAspectRatio="xMidYMid slice"
      aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={`${id}-sky`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={sky1} />
          <stop offset="1" stopColor={sky2} />
        </linearGradient>
      </defs>
      <rect width="400" height="240" fill={`url(#${id}-sky)`} />
      <circle cx={sunX} cy={kind === 'city' ? 70 : 92} r={kind === 'desert' ? 34 : 26} fill={light} opacity="0.92" />
      {kind === 'coast' && (
        <g>
          <path d="M0 150 Q100 140 200 148 T400 146 V240 H0Z" fill={mid} />
          <path d="M0 168 Q120 160 220 170 T400 166 V240 H0Z" fill={deep} />
          <path d="M0 205 Q140 180 260 196 T400 186 V240 H0Z" fill={ground} />
          <g stroke={deep} strokeWidth="3" fill="none" strokeLinecap="round">
            <path d="M318 196 Q322 160 314 128" />
            <path d="M314 128 q-22 2-34 14 M314 128 q18-6 34 4 M314 128 q-8-16-24-20 M314 128 q10-14 26-14" />
          </g>
          <path d="M40 158 h40 M140 162 h28 M250 156 h36" stroke={light} strokeWidth="2" opacity="0.6" strokeLinecap="round" />
        </g>
      )}
      {kind === 'mountain' && (
        <g>
          <path d="M0 170 L70 92 L120 140 L190 62 L262 150 L320 100 L400 160 V240 H0Z" fill={mid} />
          <path d="M190 62 L212 88 L198 84 L186 96 L176 80Z M70 92 L86 110 L74 106 L62 114Z" fill={light} opacity="0.9" />
          <path d="M0 196 L90 140 L170 190 L260 132 L340 186 L400 160 V240 H0Z" fill={deep} />
          <path d="M0 220 Q120 196 220 214 T400 204 V240 H0Z" fill={ground} />
        </g>
      )}
      {kind === 'desert' && (
        <g>
          <path d="M0 172 Q90 140 180 166 T400 150 V240 H0Z" fill={mid} />
          <path d="M0 196 Q120 166 230 192 T400 180 V240 H0Z" fill={deep} />
          <path d="M0 220 Q140 200 260 216 T400 210 V240 H0Z" fill={ground} />
          <g fill={ground}><path d="M300 168 h6 v-20 h-4 v-6 h8 v6 h-4 v20 h6 v4 h-12Z" /></g>
        </g>
      )}
      {kind === 'forest' && (
        <g>
          <path d="M0 160 Q100 120 200 150 T400 136 V240 H0Z" fill={mid} />
          <rect x="0" y="182" width="400" height="20" fill={light} opacity="0.35" />
          {Array.from({ length: 11 }, (_, index) => {
            const x = 8 + index * 38 + ((seed >> index) % 12);
            const h = 34 + ((seed >> (index + 3)) % 22);
            return <path key={index} d={`M${x} 200 L${x + 14} ${200 - h} L${x + 28} 200Z`} fill={deep} />;
          })}
          <path d="M0 214 Q140 204 240 214 T400 208 V240 H0Z" fill={ground} />
        </g>
      )}
      {kind === 'city' && (
        <g>
          <path d="M0 190 Q200 176 400 188 V240 H0Z" fill={mid} />
          {Array.from({ length: 14 }, (_, index) => {
            const w = 20 + ((seed >> index) % 12);
            const h = 40 + ((seed >> (index + 2)) % 70);
            const x = index * 29;
            return <rect key={index} x={x} y={200 - h} width={w} height={h} rx="2" fill={index % 3 ? deep : ground} />;
          })}
          <rect x="0" y="200" width="400" height="40" fill={ground} />
        </g>
      )}
      {kind === 'road' && (
        <g>
          <path d="M0 160 Q90 120 190 150 T400 130 V240 H0Z" fill={mid} />
          <path d="M0 190 Q120 160 240 186 T400 170 V240 H0Z" fill={deep} />
          <path d="M150 240 C180 210 250 205 236 186 S270 168 300 164" stroke={light} strokeWidth="10" fill="none" strokeLinecap="round" opacity="0.85" />
          <path d="M150 240 C180 210 250 205 236 186 S270 168 300 164" stroke={ground} strokeWidth="2" strokeDasharray="6 7" fill="none" />
        </g>
      )}
    </svg>
  );
}

export default memo(DestinationArt);
