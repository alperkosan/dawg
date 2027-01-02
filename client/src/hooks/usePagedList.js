import { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient, failureReason } from '@/services/api.js';

const SIZE = 20;
const START = { items: [], loading: true, error: null, hasMore: false, loadingMore: false, moreError: null, answer: null };

/**
 * A list of the server that grows while it is scrolled. Only the answer to the last question counts,
 * a page that fails leaves what is there, and nothing stands in the list twice when it moved meanwhile.
 *
 * @param {Function|null} fetchPage (page, size) => answer with `pagination.hasMore`. A new function is a new list; null is none.
 * @param {string} name The field of the answer that holds the items
 */
export function usePagedList(fetchPage, name) {
  const [list, setList] = useState(START);
  const question = useRef(0);
  const page = useRef(0);
  const shown = useRef(list);
  shown.current = list;

  const ask = useCallback(async (next, patch) => {
    const mine = ++question.current;
    setList((now) => ({ ...now, ...patch }));
    try {
      const answer = await fetchPage(next, SIZE);
      if (mine !== question.current) return;
      const incoming = answer[name] || [];
      page.current = next;
      setList((now) => {
        const known = new Set(next === 1 ? [] : now.items.map((item) => item.id));
        return {
          ...START, loading: false, answer, hasMore: Boolean(answer.pagination?.hasMore),
          items: next === 1 ? incoming : [...now.items, ...incoming.filter((item) => !known.has(item.id))],
        };
      });
    } catch (error) {
      if (mine !== question.current) return;
      const reason = failureReason(error);
      if (next === 1 && shown.current.items.length) apiClient.showToast(reason, 'error'); // the older list is still of use
      setList((now) => ({ ...now, loading: false, loadingMore: false, ...(next > 1 ? { moreError: reason } : !now.items.length && { error: reason }) }));
    }
  }, [fetchPage, name]);

  useEffect(() => {
    if (!fetchPage) return undefined;
    setList(START);
    ask(1);
    return () => { question.current++; }; // eslint-disable-line react-hooks/exhaustive-deps
  }, [ask, fetchPage]);

  /** Again from the top; what is there stays until the answer comes */
  const reload = useCallback(() => ask(1, { loading: true, error: null }), [ask]);
  const loadMore = useCallback(() => {
    const { hasMore, loading, loadingMore } = shown.current;
    if (hasMore && !loading && !loadingMore) ask(page.current + 1, { loadingMore: true, moreError: null });
  }, [ask]);

  /** @param {Function} work Items in, items out */
  const update = useCallback((work) => setList((now) => ({ ...now, items: work(now.items) })), []);
  const change = useCallback((id, patch) => update((items) => items.map((item) => (item.id === id ? { ...item, ...patch } : item))), [update]);
  const remove = useCallback((id) => {
    const left = shown.current.items.filter((item) => item.id !== id);
    page.current = Math.floor(left.length / SIZE); // the rest has moved up, so the last page is asked for again
    update((items) => items.filter((item) => item.id !== id));
  }, [update]);

  return { ...list, reload, loadMore, update, change, remove };
}
