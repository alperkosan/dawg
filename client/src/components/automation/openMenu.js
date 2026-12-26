import { create } from 'zustand';

/** The menu of the control that was right-clicked: { x, y, target, value } or null. */
export const useAutomationMenu = create(() => ({ open: null }));

export function openAutomationMenu(e, target, value) {
  e.preventDefault();
  e.stopPropagation();
  useAutomationMenu.setState({ open: { x: e.clientX, y: e.clientY, target, value } });
}

export const closeAutomationMenu = () => useAutomationMenu.setState({ open: null });

/** The arrangement brings a clip into view; it may have to open first. */
let wanted = null;
const listeners = new Set();
export function showClip(clipId) {
  wanted = clipId;
  listeners.forEach((listener) => listener());
}
/** @returns the clip somebody asked to see, once */
export function clipToShow() {
  const id = wanted;
  wanted = null;
  return id;
}
export function onShowClip(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
