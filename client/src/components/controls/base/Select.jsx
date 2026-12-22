/**
 * SELECT COMPONENT v3.0 — Nocturnal Brutalist Dropdown
 */

import React from 'react';
import { ChevronDown } from 'lucide-react';
import { getCategoryColors } from '@/components/plugins/PluginDesignSystem';

export const Select = ({
  value,
  onChange,
  options = [],
  placeholder = 'Select...',
  label,
  category = 'dynamics-forge',
  disabled = false,
  className = '',
}) => {
  const categoryColors = getCategoryColors(category);

  const handleChange = (e) => {
    if (!disabled && onChange) {
      onChange(e.target.value);
    }
  };

  return (
    <div className={className}>
      {label && (
        <label
          className="text-[10px] font-mono font-bold uppercase tracking-widest mb-1.5 block"
          style={{ color: 'var(--zenith-text-secondary)' }}
        >
          {label}
        </label>
      )}
      <div className="relative">
      <select
        value={value || ''}
        onChange={handleChange}
        disabled={disabled}
        className="zenith-ctrl-select w-full appearance-none text-xs font-mono pl-2 pr-7 py-1 transition-all outline-none cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
        style={{
          borderRadius: 'var(--zenith-radius-sm, 2px)',
          backgroundColor: 'var(--zenith-bg-primary)',
          color: 'var(--zenith-text-primary)',
          border: '1px solid var(--zenith-border-medium)',
        }}
        onMouseEnter={(e) => {
          if (!disabled && document.activeElement !== e.target) {
            e.target.style.borderColor = 'var(--zenith-border-strong)';
            e.target.style.backgroundColor = 'var(--zenith-bg-hover)';
          }
        }}
        onMouseLeave={(e) => {
          if (document.activeElement !== e.target) {
            e.target.style.borderColor = 'var(--zenith-border-medium)';
            e.target.style.backgroundColor = 'var(--zenith-bg-primary)';
          }
        }}
        onFocus={(e) => {
          e.target.style.borderColor = categoryColors?.primary || 'var(--zenith-accent-hot)';
          e.target.style.backgroundColor = 'var(--zenith-bg-tertiary)';
          e.target.style.boxShadow = '0 0 0 2px rgba(var(--zenith-accent-cool-rgb), 0.14)';
        }}
        onBlur={(e) => {
          e.target.style.borderColor = 'var(--zenith-border-medium)';
          e.target.style.backgroundColor = 'var(--zenith-bg-primary)';
          e.target.style.boxShadow = 'none';
        }}
      >
        {placeholder && (
          <option value="" disabled>
            {placeholder}
          </option>
        )}
        {options.map((option) => {
          const optValue = typeof option === 'string' ? option : option.value;
          const optLabel = typeof option === 'string' ? option : option.label;
          return (
            <option
              key={optValue}
              value={optValue}
              style={{
                backgroundColor: 'var(--zenith-bg-secondary)',
                color: 'var(--zenith-text-primary)',
              }}
            >
              {optLabel}
            </option>
          );
        })}
      </select>
      <ChevronDown
        size={14}
        aria-hidden="true"
        className="absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none"
        style={{ color: 'var(--zenith-text-secondary)' }}
      />
      </div>
    </div>
  );
};
