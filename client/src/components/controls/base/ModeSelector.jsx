/**
 * MODE SELECTOR COMPONENT
 *
 * Segmented button group for mode selection
 *
 * Features:
 * - Horizontal/vertical orientation
 * - Icon support
 * - Tooltip descriptions
 * - Active indicator animation
 * - Category-based theming
 * - Keyboard navigation
 */

import React, { useState, useRef, useEffect } from 'react';
import { CURSORS } from '@/lib/ui/cursorSystem';
import { useControlTheme } from '../useControlTheme';

export const ModeSelector = ({
  modes = [],              // Array of { id, label, icon?, description? }
  options,                 // Alias for modes (normalizes { value, label } -> { id, label })
  activeMode,
  selectedMode,            // Alias for activeMode (backwards compat)
  value,                   // Alias for activeMode
  onChange,
  onSelectMode,            // Alias for onChange (backwards compat)
  orientation = 'horizontal', // 'horizontal' | 'vertical'
  compact = false,         // Icon-only mode
  allowDeselect = false,   // Allow clicking active mode to deselect
  category,                // Plugin category for theming
  variant = 'default',
  className = '',
}) => {
  const { colors } = useControlTheme(variant, category);
  const [hoveredMode, setHoveredMode] = useState(null);
  const [indicatorStyle, setIndicatorStyle] = useState({});
  const buttonRefs = useRef({});
  const containerRef = useRef(null);

  // Normalize modes/options cleanly so options=[{ value, label }] never renders null
  const normalizedModes = (modes && modes.length > 0)
    ? modes
    : (Array.isArray(options) ? options.map((opt) => ({
        ...opt,
        id: opt.id !== undefined ? opt.id : opt.value,
        label: opt.label ?? opt.name ?? String(opt.id ?? opt.value),
      })) : []);

  const currentMode = selectedMode !== undefined
    ? selectedMode
    : (activeMode !== undefined ? activeMode : value);
  const handleChange = onSelectMode || onChange;

  if (!normalizedModes || normalizedModes.length === 0) {
    return null;
  }

  const handleClick = (modeId) => {
    if (!handleChange) return;

    if (allowDeselect && currentMode === modeId) {
      handleChange(null);
    } else {
      handleChange(modeId);
    }
  };

  const handleKeyDown = (e, modeId) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      handleClick(modeId);
    }
  };

  // Calculate indicator position based on actual button positions (supports multi-row wrapped flex!)
  useEffect(() => {
    if (currentMode === null || currentMode === undefined || !buttonRefs.current[currentMode] || !containerRef.current) {
      return;
    }

    const activeButton = buttonRefs.current[currentMode];
    const container = containerRef.current;

    const buttonRect = activeButton.getBoundingClientRect();
    const containerRect = container.getBoundingClientRect();

    setIndicatorStyle({
      position: 'absolute',
      backgroundColor: colors.fill,
      borderRadius: '6px',
      transition: 'all 0.18s ease-out',
      pointerEvents: 'none',
      zIndex: 0,
      left: `${buttonRect.left - containerRect.left}px`,
      width: `${buttonRect.width}px`,
      top: `${buttonRect.top - containerRect.top}px`,
      height: `${buttonRect.height}px`,
    });
  }, [currentMode, normalizedModes.length, orientation, colors.fill]);

  // Update indicator on window resize
  useEffect(() => {
    const updateIndicator = () => {
      if (currentMode === null || currentMode === undefined || !buttonRefs.current[currentMode] || !containerRef.current) {
        return;
      }

      const activeButton = buttonRefs.current[currentMode];
      const container = containerRef.current;

      const buttonRect = activeButton.getBoundingClientRect();
      const containerRect = container.getBoundingClientRect();

      setIndicatorStyle(prev => ({
        ...prev,
        left: `${buttonRect.left - containerRect.left}px`,
        width: `${buttonRect.width}px`,
        top: `${buttonRect.top - containerRect.top}px`,
        height: `${buttonRect.height}px`,
      }));
    };

    window.addEventListener('resize', updateIndicator);
    return () => window.removeEventListener('resize', updateIndicator);
  }, [currentMode, orientation]);

  return (
    <div
      ref={containerRef}
      className={`mode-selector ${orientation} ${className}`}
      style={{
        display: 'flex',
        flexDirection: orientation === 'horizontal' ? 'row' : 'column',
        flexWrap: orientation === 'horizontal' ? 'wrap' : 'nowrap',
        gap: '2px',
        padding: '4px',
        backgroundColor: colors.track,
        borderRadius: '8px',
        position: 'relative',
        width: '100%',
        maxWidth: '100%',
        overflow: 'hidden',
        boxSizing: 'border-box',
      }}
      role="radiogroup"
      aria-label="Mode selection"
    >
      {/* Active indicator (animated underline/background) */}
      {/* ✅ FIX: Use strict equality to handle 0 as valid value */}
      {(currentMode !== null && currentMode !== undefined) && indicatorStyle.left !== undefined && (
        <div style={indicatorStyle} />
      )}

      {/* Mode buttons */}
      {normalizedModes.map((mode, index) => {
        const isActive = currentMode === mode.id;
        const isHovered = hoveredMode === mode.id;

        return (
          <button
            key={mode.id}
            ref={(el) => (buttonRefs.current[mode.id] = el)}
            className={`mode-button ${isActive ? 'active' : ''}`}
            onClick={() => handleClick(mode.id)}
            onMouseEnter={() => setHoveredMode(mode.id)}
            onMouseLeave={() => setHoveredMode(null)}
            onKeyDown={(e) => handleKeyDown(e, mode.id)}
            title={mode.description || (mode.label || mode.name) || undefined}
            role="radio"
            aria-checked={isActive}
            style={{
              position: 'relative',
              zIndex: 1,
              padding: compact ? '7px' : '7px 10px',
              backgroundColor: 'transparent',
              border: 'none',
              borderRadius: 'var(--zenith-radius-sm)',
              cursor: CURSORS.pointer,
              color: isActive ? 'var(--zenith-bg-primary)' : colors.textMuted,
              fontSize: '10.5px',
              fontWeight: isActive ? 700 : 600,
              textTransform: 'uppercase',
              letterSpacing: '0.06em',
              whiteSpace: 'nowrap',
              transition: 'all 0.15s ease-out',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '4px',
              minWidth: compact ? 'auto' : '48px',
              maxWidth: '100%',
              flex: '1 1 auto',
              outline: 'none',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              boxSizing: 'border-box',
              ...(isHovered && !isActive && {
                color: colors.text,
              }),
            }}
          >
            {mode.icon && (
              <span className="mode-icon" style={{ fontSize: '14px', flexShrink: 0 }}>
                {mode.icon}
              </span>
            )}
            {!compact && (mode.label || mode.name) && (
              <span
                className="mode-label"
                style={{
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  minWidth: 0,
                }}
              >
                {/* ✅ FIX: Use label if available, otherwise name. Never use mode.id as fallback */}
                {mode.label || mode.name}
              </span>
            )}
            {/* ✅ FIX: Show mode name in compact mode too, but only if name exists */}
            {compact && mode.name && (
              <span className="mode-label-compact" style={{ fontSize: '9px', opacity: 0.8 }}>
                {mode.name}
              </span>
            )}
          </button>
        );
      })}

      {/* Tooltip for hovered mode */}
      {(hoveredMode !== null && hoveredMode !== undefined) && modes.find(m => m.id === hoveredMode)?.description && (
        <div
          className="mode-tooltip"
          style={{
            position: 'absolute',
            [orientation === 'horizontal' ? 'top' : 'left']: '100%',
            [orientation === 'horizontal' ? 'marginTop' : 'marginLeft']: '8px',
            padding: '6px 12px',
            backgroundColor: 'var(--zenith-bg-secondary)',
            border: '1px solid var(--zenith-border-medium)',
            borderRadius: 'var(--zenith-radius-sm)',
            fontSize: '11px',
            color: colors.text,
            whiteSpace: 'nowrap',
            boxShadow: 'var(--zenith-shadow-lg)',
            zIndex: 1000,
            pointerEvents: 'none',
          }}
        >
          {modes.find(m => m.id === hoveredMode)?.description}
        </div>
      )}
    </div>
  );
};
