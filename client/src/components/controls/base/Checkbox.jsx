/**
 * CHECKBOX COMPONENT v2.0
 * 
 * Category-themed checkbox with consistent styling
 * 
 * Usage:
 * <Checkbox
 *   checked={enabled}
 *   onChange={(checked) => setEnabled(checked)}
 *   label="Enable Feature"
 *   description="Optional description"
 *   category="dynamics-forge"
 * />
 */

import React from 'react';
import { getCategoryColors } from '@/components/plugins/PluginDesignSystem';

export const Checkbox = ({
  checked = false,
  onChange,
  label,
  description,
  category = 'dynamics-forge',
  disabled = false,
  className = '',
}) => {
  const categoryColors = getCategoryColors(category);
  
  const handleChange = (e) => {
    if (!disabled && onChange) {
      onChange(e.target.checked);
    }
  };

  return (
    <label
      className={`flex items-center gap-3 cursor-pointer group ${disabled ? 'opacity-50 cursor-not-allowed' : ''} ${className}`}
    >
      <span className="relative inline-flex items-center justify-center w-4 h-4 flex-shrink-0">
        <input
          type="checkbox"
          checked={checked}
          onChange={handleChange}
          disabled={disabled}
          className="w-4 h-4 rounded transition-all appearance-none cursor-pointer"
          style={{
            border: `1px solid ${checked ? categoryColors.primary : `${categoryColors.primary}45`}`,
            backgroundColor: checked ? categoryColors.primary : 'rgba(var(--zenith-bg-primary-rgb), 0.72)',
            boxShadow: checked ? `0 0 8px ${categoryColors.primary}40` : 'none',
          }}
        />
        {checked && (
          <svg
            className="absolute inset-0 m-auto w-3 h-3 pointer-events-none"
            style={{ color: 'var(--zenith-bg-primary)' }}
            viewBox="0 0 12 12"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
          >
            <path
              d="M2.2 6.2L4.8 8.8L9.8 2.8"
              stroke="currentColor"
              strokeWidth="2.1"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        )}
      </span>
      <div className="flex-1 min-w-0">
        {label && (
          <div
            className="text-xs font-medium transition-colors"
            style={{
              color: checked ? categoryColors.secondary : 'var(--zenith-text-primary)',
            }}
          >
            {label}
          </div>
        )}
        {description && (
          <div className="text-[10px] mt-0.5" style={{ color: 'var(--zenith-text-secondary)' }}>
            {description}
          </div>
        )}
      </div>
    </label>
  );
};

