import React, { forwardRef, useContext } from 'react';
import { BrandIcon } from '@/components/icons/BrandIcons';
import WindowControls from './WindowControls';
import { WindowFrameContext } from './WindowFrameContext';
import './TitleBar.css';

/**
 * The title bar of a window whose tools stand beside its name, for panels that are `frameless`.
 * It is held by its free space: every group of controls inside takes the class "fp-nodrag".
 */
export const TitleBar = forwardRef(function TitleBar({ icon, title, className = '', children }, ref) {
  const frame = useContext(WindowFrameContext);
  return (
    <div className={`tb ${className}`}>
      <header className="tb-row fp-drag" ref={ref}
        onDoubleClick={(e) => !e.target.closest('.fp-nodrag') && frame?.onMaximize?.()}>
        <span className="window-title">
          <BrandIcon name={icon} size={16} open />
          <span className="tb-title">{title}</span>
        </span>
        {children}
        {frame && <div className="tb-window fp-nodrag"><WindowControls {...frame} /></div>}
      </header>
    </div>
  );
});
