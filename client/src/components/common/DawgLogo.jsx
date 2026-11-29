/**
 * DAWG Brand Emblem Component
 * Unified obsidian acoustic hound/EQ hardware mark across all surfaces.
 */

import React from 'react';
import { BRAND_ASSETS } from '../../config/brandAssets';

export const DawgLogo = ({ size = 32, className = '', variant = 'full' }) => {
  const src = size > 48 ? BRAND_ASSETS.mark : BRAND_ASSETS.icon64;
  const radius = Math.max(6, Math.round(size * 0.22));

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
      <img
        src={src}
        alt="DAWG"
        width={size}
        height={size}
        style={{
          width: `${size}px`,
          height: `${size}px`,
          borderRadius: `${radius}px`,
          objectFit: 'cover',
          display: 'block',
          boxShadow: '0 0 0 1px rgba(130, 115, 255, 0.35), 0 4px 16px rgba(90, 90, 255, 0.28)',
        }}
      />
    </span>
  );
};

export default DawgLogo;
