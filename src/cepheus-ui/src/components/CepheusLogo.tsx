import React, { useId } from 'react';

interface CepheusLogoProps {
  size?: number;
  className?: string;
  glow?: boolean;
}

/**
 * Theme-adaptive C.E.P.H.E.U.S. Octagonal Deep-Space Mission Patch Emblem.
 * Uses CSS variable --t-accent so the bezel, Keplerian orbit, and Cepheid flare
 * automatically harmonize across Crimson, Amber HUD, and Cyan Telemetry themes.
 */
export const CepheusLogo: React.FC<CepheusLogoProps> = ({
  size = 36,
  className = '',
  glow = true
}) => {
  const uid = useId().replace(/:/g, '');
  const clipId = `cepheus-oct-${uid}`;
  const bgId = `cepheus-bg-${uid}`;
  const starId = `cepheus-star-${uid}`;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 512 512"
      width={size}
      height={size}
      className={className}
      style={
        glow
          ? { filter: 'drop-shadow(0 0 8px var(--t-accent-glow, rgba(255,46,76,0.45)))' }
          : undefined
      }
      aria-label="C.E.P.H.E.U.S. Mission Patch"
    >
      <defs>
        <clipPath id={clipId}>
          <polygon points="172,72 340,72 440,172 440,340 340,440 172,440 72,340 72,172" />
        </clipPath>
        <radialGradient id={bgId} cx="50%" cy="42%" r="60%">
          <stop offset="0%" stopColor="#141a24" />
          <stop offset="100%" stopColor="#07090e" />
        </radialGradient>
        <radialGradient id={starId} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="var(--t-accent, #ff2e4c)" stopOpacity="0.6" />
          <stop offset="100%" stopColor="var(--t-accent, #ff2e4c)" stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* Outer Chamfered Notched Accent Bezel */}
      <polygon
        points="162,38 350,38 474,162 474,350 350,474 162,474 38,350 38,162"
        fill="#0a0d13"
        stroke="var(--t-accent, #ff2e4c)"
        strokeWidth="22"
        strokeLinejoin="miter"
      />
      <path
        d="M168,26 L216,26 M296,26 L344,26 M168,486 L216,486 M296,486 L344,486 M26,168 L26,216 M26,296 L26,344 M486,168 L486,216 M486,296 L486,344"
        stroke="var(--t-accent, #ff2e4c)"
        strokeWidth="10"
        strokeLinecap="square"
      />

      {/* Inner Obsidian Field */}
      <polygon
        points="172,72 340,72 440,172 440,340 340,440 172,440 72,340 72,172"
        fill={`url(#${bgId})`}
      />

      {/* Clipped Mission Artwork */}
      <g clipPath={`url(#${clipId})`}>
        {/* Subtle background stars */}
        <circle cx="136" cy="182" r="3" fill="#ffffff" opacity="0.7" />
        <circle cx="334" cy="124" r="2.8" fill="#ffffff" opacity="0.65" />
        <circle cx="384" cy="206" r="2.6" fill="#ffffff" opacity="0.6" />
        <circle cx="152" cy="260" r="2.2" fill="#ffffff" opacity="0.5" />
        <path
          d="M358,228 L361,235 L368,238 L361,241 L358,248 L355,241 L348,238 L355,235 Z"
          fill="#ffffff"
          opacity="0.82"
        />

        {/* Full tilted Keplerian orbit ring (back passes behind horizon) */}
        <g transform="translate(268, 350) rotate(-30)">
          <ellipse cx="0" cy="0" rx="160" ry="54" fill="none" stroke="var(--t-accent, #ff2e4c)" strokeWidth="20" />
          <ellipse cx="0" cy="0" rx="154" ry="48" fill="none" stroke="#ffffff" strokeWidth="11" />
        </g>

        {/* Curved Planetary Horizon Arcs */}
        <path d="M 48,382 Q 256,258 464,382" fill="none" stroke="#ffffff" strokeWidth="24" />
        <path d="M 48,412 Q 256,288 464,412" fill="none" stroke="#07090e" strokeWidth="14" />
        <path d="M 48,428 Q 256,304 464,428" fill="none" stroke="#ffffff" strokeWidth="15" />

        {/* Front sweeping portion of tilted orbit ring */}
        <g transform="translate(268, 350) rotate(-30)">
          <path d="M 152.2,16.7 A 160,54 0 0,1 -152.2,16.7" fill="none" stroke="#07090e" strokeWidth="32" />
          <path d="M 160,0 A 160,54 0 0,1 -160,0" fill="none" stroke="var(--t-accent, #ff2e4c)" strokeWidth="20" />
          <path d="M 154,0 A 154,48 0 0,1 -154,0" fill="none" stroke="#ffffff" strokeWidth="11" />
        </g>

        {/* Cepheus Constellation 5-Star Asterism */}
        <g stroke="#ffffff" strokeWidth="5.5" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <line x1="256" y1="126" x2="206" y2="186" />
          <line x1="256" y1="126" x2="304" y2="182" />
          <line x1="206" y1="186" x2="220" y2="250" />
          <line x1="304" y1="182" x2="292" y2="242" />
          <line x1="220" y1="250" x2="292" y2="242" />
        </g>
        <circle cx="206" cy="186" r="9" fill="#ffffff" />
        <circle cx="304" cy="182" r="8.5" fill="#ffffff" />
        <circle cx="220" cy="250" r="8.5" fill="#ffffff" />
        <circle cx="292" cy="242" r="8" fill="#ffffff" />

        {/* Pulsing Cepheid Variable Star Flare at Constellation Peak */}
        <circle cx="256" cy="126" r="44" fill={`url(#${starId})`} />
        <path
          d="M256,88 L266,116 L294,126 L266,136 L256,164 L246,136 L218,126 L246,116 Z"
          fill="var(--t-accent, #ff2e4c)"
        />
        <path
          d="M256,104 L262,120 L278,126 L262,132 L256,148 L250,132 L234,126 L250,120 Z"
          fill="#ffffff"
        />
      </g>

      {/* Crisp Inner White Octagonal Hairline */}
      <polygon
        points="172,72 340,72 440,172 440,340 340,440 172,440 72,340 72,172"
        fill="none"
        stroke="#ffffff"
        strokeWidth="6"
        strokeLinejoin="miter"
      />
    </svg>
  );
};
