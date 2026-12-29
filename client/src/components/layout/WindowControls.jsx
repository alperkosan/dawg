// src/components/WindowControls.jsx
import React from "react";
import { X, Minus, Square, Minimize2 } from "lucide-react";

function WindowControls({ onMinimize, onMaximize, onClose, isMaximized }) {
  return (
    <div className="window-controls">
      <button
        onClick={onMinimize}
        className="p-1 rounded-full transition-colors text-[var(--zenith-text-secondary)] hover:text-[var(--zenith-text-primary)] hover:bg-[var(--zenith-overlay-medium)]"
        title="Küçült"
      >
        <Minus size={16} />
      </button>
      {onMaximize && <button
        onClick={onMaximize}
        className="p-1 rounded-full transition-colors text-[var(--zenith-text-secondary)] hover:text-[var(--zenith-text-primary)] hover:bg-[var(--zenith-overlay-medium)]"
        title={isMaximized ? "Önceki Boyut" : "Tam Ekran"}
      >
        {isMaximized ? <Minimize2 size={16} /> : <Square size={16} />}
      </button>}
      <button
        onClick={onClose}
        className="p-1 rounded-full transition-colors text-[var(--zenith-text-secondary)] hover:text-[var(--zenith-text-primary)] hover:bg-[var(--zenith-error)]"
        title="Kapat"
      >
        <X size={16} />
      </button>
    </div>
  );
}

export default WindowControls;
