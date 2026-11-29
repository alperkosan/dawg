/**
 * TOGGLE CONTROL — Crisp Hardware Rocker Switch
 */

import React from 'react';
import { useControlTheme } from '../useControlTheme';

export const Toggle = ({
  label,
  value = false,
  onChange,
  variant = 'default',
  category = null,
  disabled = false,
  size = 'md',
  className = '',
}) => {
  const { colors, styles } = useControlTheme(variant, category);

  const sizes = {
    sm: { width: 32, height: 18, thumbSize: 12 },
    md: { width: 42, height: 22, thumbSize: 16 },
    lg: { width: 52, height: 26, thumbSize: 20 },
  };

  const { width, height, thumbSize } = sizes[size] || sizes.md;

  return (
    <label className={`inline-flex items-center gap-2 cursor-pointer ${disabled ? 'opacity-40 cursor-not-allowed' : ''} ${className}`}>
      {label && (
        <span className="text-xs font-mono uppercase tracking-wider" style={{ color: colors.text }}>
          {label}
        </span>
      )}
      <div
        className="relative transition-all"
        style={{
          width,
          height,
          borderRadius: 'var(--zenith-radius-sm, 2px)',
          backgroundColor: value ? colors.fill : 'var(--zenith-bg-primary)',
          border: `1px solid ${value ? colors.fill : 'var(--zenith-border-medium)'}`,
          transition: styles?.['--transition-fast'] || '130ms ease-out',
        }}
        onClick={() => !disabled && onChange?.(!value)}
      >
        <div
          className="absolute top-1/2 -translate-y-1/2 transition-all"
          style={{
            width: thumbSize,
            height: thumbSize,
            borderRadius: '1px',
            left: value ? `calc(100% - ${thumbSize + 3}px)` : 2,
            backgroundColor: value ? 'var(--zenith-on-accent-cool)' : 'var(--zenith-text-secondary)',
            transition: styles?.['--transition-fast'] || '130ms ease-out',
          }}
        />
      </div>
    </label>
  );
};
