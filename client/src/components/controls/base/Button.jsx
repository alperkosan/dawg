/**
 * BUTTON CONTROL — Brutalist Studio Hardware Key
 */

import React from 'react';
import { useControlTheme } from '../useControlTheme';

export const Button = ({
  label,
  active = false,
  onClick,
  variant = 'default',
  size = 'md',
  disabled = false,
  className = '',
  children,
  title,
  ...props
}) => {
  const { colors, styles } = useControlTheme(variant);

  const sizes = {
    sm: 'px-2.5 py-1 text-xs',
    md: 'px-3.5 py-1.5 text-sm',
    lg: 'px-5 py-2.5 text-base',
  };

  return (
    <button
      onClick={onClick}
      disabled={disabled}
      title={title}
      data-active={active ? 'true' : 'false'}
      {...props}
      className={`
        zenith-ctrl-btn
        ${sizes[size]}
        font-semibold
        transition-all duration-150
        active:scale-95
        ${disabled ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'}
        ${className}
      `}
      style={{
        borderRadius: 'var(--zenith-radius-sm, 2px)',
        backgroundColor: active ? colors.fill : colors.background,
        color: active ? 'var(--zenith-on-accent-cool)' : colors.text,
        border: `1px solid ${active ? colors.fill : colors.border}`,
        boxShadow: 'none',
        transition: styles?.['--transition-fast'] || '130ms ease-out',
      }}
    >
      {children || label}
    </button>
  );
};
