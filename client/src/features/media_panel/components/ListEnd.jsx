/** The foot of a list that loads on as it is scrolled: asks for the next page when it comes into view. */
import { useEffect, useRef } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import { useLocale } from '@/store/useLocaleStore';
import './ListEnd.css';

export default function ListEnd({ list: { items, hasMore, loadingMore, moreError, loadMore } }) {
  const { t } = useLocale();
  const foot = useRef(null);
  const waiting = hasMore && !loadingMore && !moreError; // after a failure only the button tries again

  useEffect(() => {
    if (!waiting) return undefined;
    const observer = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) loadMore(); }, { rootMargin: '300px' });
    observer.observe(foot.current);
    return () => observer.disconnect();
  }, [waiting, loadMore, items.length]); // a shorter list may already show its end

  if (!hasMore) return null;
  return (
    <div className="list-end" ref={foot}>
      {loadingMore && <span role="status"><Loader2 size={16} className="animate-spin" />{t('media.loadingMore')}</span>}
      {moreError && (
        <>
          <span role="alert">{moreError}</span>
          <button type="button" onClick={loadMore}><RefreshCw size={14} />{t('media.retry')}</button>
        </>
      )}
    </div>
  );
}
