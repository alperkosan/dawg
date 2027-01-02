/**
 * Confirmation Modal Component
 * Reusable confirmation dialog to replace native confirm()
 */

import React, { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import './ConfirmationModal.css';

export default function ConfirmationModal({
  isOpen,
  title = 'Confirm Action',
  message,
  confirmText = 'Confirm',
  cancelText = 'Cancel',
  onConfirm,
  onCancel,
  variant = 'default', // 'default', 'danger', 'warning'
  busy = false,
  busyText, // what is happening while busy: "Deleting 12 projects…"
  error, // why the last try failed; the dialog stays for another one
  canConfirm = true, // false while the message is still waiting for what there is to know
}) {
  const titleId = useId();
  const cancelRef = useRef(null);
  const confirmRef = useRef(null);

  // Before the next effect moves the focus
  useEffect(() => {
    if (!isOpen) return undefined;
    const before = document.activeElement;
    return () => {
      if (before?.isConnected) before.focus();
    };
  }, [isOpen]);

  // Also after a failed try: disabled buttons lose the focus
  useEffect(() => {
    if (isOpen && !busy) (variant === 'danger' ? cancelRef : confirmRef).current?.focus();
  }, [isOpen, busy, variant]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (e) => {
      e.stopPropagation(); // the studio's shortcuts and the window below stay quiet
      if (e.key === 'Escape' && !busy) onCancel?.();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [isOpen, busy, onCancel]);

  if (!isOpen) return null;

  const handleOverlayClick = (e) => {
    if (e.target === e.currentTarget && !busy) {
      onCancel?.();
    }
  };

  // ✅ FIX: Use Portal to render outside stacking context (fixes centering issues)
  return createPortal(
    <div className="confirmation-modal-overlay" onClick={handleOverlayClick}>
      <div className="confirmation-modal" role="alertdialog" aria-modal="true" aria-labelledby={titleId} aria-busy={busy}
        onClick={(e) => e.stopPropagation()}>
        <div className="confirmation-modal__header">
          <h2 id={titleId} className="confirmation-modal__title">{title}</h2>
        </div>
        <div className="confirmation-modal__body">
          {/* ✅ FIX: Use div instead of p to allow block content (nested divs/uls) */}
          <div className="confirmation-modal__message">{message}</div>
          {busy && (
            <div className="confirmation-modal__busy" role="status">
              <span className="confirmation-modal__progress" aria-hidden="true" />
              {busyText}
            </div>
          )}
          {error && !busy && <p className="confirmation-modal__error" role="alert">{error}</p>}
        </div>
        <div className="confirmation-modal__actions">
          <button
            ref={cancelRef}
            type="button"
            disabled={busy}
            className="confirmation-modal__button confirmation-modal__button--cancel"
            onClick={onCancel}
          >
            {cancelText}
          </button>
          <button
            ref={confirmRef}
            type="button"
            disabled={busy || !canConfirm}
            className={`confirmation-modal__button confirmation-modal__button--confirm confirmation-modal__button--${variant}`}
            onClick={onConfirm}
          >
            {confirmText}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

