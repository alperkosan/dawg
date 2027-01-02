/** Short messages in the corner. One stays while the mouse moves over it (not when it appears under a resting one), and leaves by itself. */
import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, XCircle, Info, AlertCircle, X } from 'lucide-react';
import { useLocale } from '../../store/useLocaleStore';
import './Toast.css';

const LEAVE_MS = 200; // the fade in Toast.css
const ICONS = { success: CheckCircle2, error: XCircle, info: Info, warning: AlertCircle };

export function Toast({ message, type = 'info', duration = 4000, action, onClose }) {
  const { t } = useLocale();
  const [leaving, setLeaving] = useState(false);
  const [held, setHeld] = useState(false);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    if (held || leaving) return undefined;
    const timer = setTimeout(() => setLeaving(true), duration);
    return () => clearTimeout(timer);
  }, [duration, held, leaving]);

  useEffect(() => {
    if (!leaving) return undefined;
    const timer = setTimeout(() => close.current?.(), LEAVE_MS);
    return () => clearTimeout(timer);
  }, [leaving]);

  const Icon = ICONS[type] || Info;

  return (
    <div className={`toast toast--${type} ${leaving ? 'toast--leaving' : ''}`} role={type === 'error' ? 'alert' : undefined}
      onPointerMove={() => setHeld(true)} onPointerLeave={() => setHeld(false)}>
      <Icon size={20} className="toast__icon" aria-hidden="true" />
      <span className="toast__message">{message}</span>
      {action && (
        <button type="button" className="toast__action" onClick={() => { setLeaving(true); action.onClick(); }}>{action.label}</button>
      )}
      <button type="button" className="toast__close" aria-label={t('projects.close')} onClick={() => setLeaving(true)}>
        <X size={16} />
      </button>
    </div>
  );
}

export function ToastContainer({ toasts, onRemove }) {
  return (
    <div className="toast-container" role="status">
      {toasts.map(({ id, ...toast }) => <Toast key={id} {...toast} onClose={() => onRemove(id)} />)}
    </div>
  );
}
