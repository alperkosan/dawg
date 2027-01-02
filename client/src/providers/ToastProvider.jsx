import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { ToastContainer } from '../components/common/Toast';
import { setToastHandler } from '../services/api.js';

const ToastContext = createContext(null);
const MOST_SHOWN = 4;

export const useToast = () => {
    const context = useContext(ToastContext);
    if (!context) {
        throw new Error('useToast must be used within a ToastProvider');
    }
    return context;
};

export const ToastProvider = ({ children }) => {
    const [toasts, setToasts] = useState([]);

    /** @param {{ label: string, onClick: Function }} [action] A button in the message, such as Undo */
    const showToast = useCallback((message, type = 'info', duration = 4000, action) => {
        const toast = { id: crypto.randomUUID(), message, type, duration, action };
        // What is on screen already starts anew instead of standing there twice
        setToasts((shown) => [...shown.filter((t) => t.message !== message || t.type !== type), toast].slice(-MOST_SHOWN));
    }, []);

    const removeToast = useCallback((id) => setToasts((shown) => shown.filter((toast) => toast.id !== id)), []);

    useEffect(() => setToastHandler(showToast), [showToast]);

    const value = useMemo(() => ({ showToast, removeToast }), [showToast, removeToast]);
    return (
        <ToastContext.Provider value={value}>
            {children}
            <ToastContainer toasts={toasts} onRemove={removeToast} />
        </ToastContext.Provider>
    );
};
