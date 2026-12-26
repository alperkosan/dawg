/** The engine for the page itself: the same files the processor runs. They are assets, not modules of the app, so the browser fetches them. */
let loading = null;
export const engine = () => {
  loading ||= import(/* @vite-ignore */ new URL('/worklets/make-room/picture.js', window.location.href).href);
  loading.catch(() => { loading = null; });
  return loading;
};
