import { useCallback, useEffect, useState } from 'react';
import { caseText, getCases } from '../lib/cases';

const MAX_TIMER_MS = 2 ** 31 - 1;

/**
 * Cases as the server shows them to the signed-in user. At the publication moment the list is loaded
 * again by itself, so an open page turns from the countdown into the cases without a reload.
 */
export function useCases(enabled = true) {
  const [state, setState] = useState({ loading: true, error: false, published: false, publishAtMs: null, offsetMs: 0, cases: [] });
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((n) => n + 1), []);

  useEffect(() => {
    if (!enabled) return undefined;
    let active = true;
    Promise.resolve(getCases())
      .catch(() => ({ data: null, error: true }))
      .then(({ data, error }) => {
        if (!active) return;
        if (error || !data) {
          setState((prev) => ({ ...prev, loading: false, error: true }));
          return;
        }
        setState({
          loading: false,
          error: false,
          published: Boolean(data.published),
          publishAtMs: Date.parse(data.publish_at) || null,
          // The countdown follows the server clock, not the clock of the device.
          offsetMs: Date.parse(data.now) - Date.now(),
          cases: Array.isArray(data.cases) ? data.cases : [],
        });
      });
    return () => {
      active = false;
    };
  }, [enabled, tick]);

  const { published, publishAtMs, offsetMs } = state;
  useEffect(() => {
    if (published || !publishAtMs) return undefined;
    const left = publishAtMs - (Date.now() + offsetMs);
    // A random pause spreads the requests of everyone who waits on the page.
    const delay = Math.max(left, 0) + 500 + Math.random() * 2500;
    const timer = setTimeout(reload, Math.min(delay, MAX_TIMER_MS));
    return () => clearTimeout(timer);
  }, [published, publishAtMs, offsetMs, reload]);

  const byId = useCallback((id) => state.cases.find((item) => item.id === id) || null, [state.cases]);
  /** Title of a case, or the given fallback ("Case 1") until the texts are open. */
  const titleOf = useCallback(
    (id, language, fallback) => caseText(state.cases.find((item) => item.id === id), language).text?.title || fallback || id,
    [state.cases],
  );
  return { ...state, reload, byId, titleOf };
}
