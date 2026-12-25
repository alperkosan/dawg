const TYPED = /^(text|search|email|password|url|tel|number)$/;

/** The browser's own right-click menu helps only where one types: paste, spelling. */
function isTextField(node) {
  if (node?.nodeType !== 1) node = node?.parentElement;
  const field = node?.closest('input, textarea, [contenteditable]');
  if (!field || field.disabled) return false;
  return field.tagName === 'INPUT' ? TYPED.test(field.type) : field.getAttribute('contenteditable') !== 'false';
}

/** Once for the whole app, so that no new screen can forget it. Our own menus still get the event. */
export function closeNativeMenu(target = window) {
  const close = (event) => { if (!isTextField(event.target)) event.preventDefault(); };
  target.addEventListener('contextmenu', close, true);
  return () => target.removeEventListener('contextmenu', close, true);
}
