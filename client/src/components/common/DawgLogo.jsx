/**
 * DAWG Brand Emblem Component
 * Razor-sharp vector wolf + acoustic EQ mark with single REC ember eye.
 */

import React from 'react';

export const DawgLogo = ({ size = 32, className = '', variant = 'full' }) => {
  return (
    <span
      className={className}
      role="img"
      aria-label="DAWG"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: variant === 'full' ? Math.max(8, Math.round(size * 0.2)) : 0,
        lineHeight: 1,
        flexShrink: 0,
      }}
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 32 32"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        style={{ display: 'block', flexShrink: 0 }}
      >
        {/* Rising EQ bars */}
        <rect x="2" y="13.5" width="2.3" height="5" fill="var(--zenith-text-primary, #f2efea)" opacity="0.38" />
        <rect x="5.8" y="9.8" width="2.3" height="12.4" fill="var(--zenith-text-primary, #f2efea)" opacity="0.68" />
        <rect x="9.6" y="6.2" width="2.3" height="19.6" fill="var(--zenith-text-primary, #f2efea)" />
        {/* Predatory geometric wolf profile */}
        <path
          d="M13.5 26.2V4.5L18.6 10L21.4 6.4V11.4L30.2 15.8L28 19.2H21.4L17.2 26.2H13.5Z"
          fill="var(--zenith-text-primary, #f2efea)"
        />
        {/* Slanted REC ember eye */}
        <polygon points="19.2,13 23.2,14.3 20.4,15.5" fill="var(--zenith-accent-hot, #d9462f)" />
      </svg>
    </span>
  );
};

export default DawgLogo;
