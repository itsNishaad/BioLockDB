import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Loads data with loading/error state and ignores out-of-order responses.
 * `deps` re-run the loader; `reload()` re-runs it on demand (e.g. after a mutation).
 */
export function useAsync(loader, deps = []) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const latest = useRef(0);
  const loaderRef = useRef(loader);
  loaderRef.current = loader;

  const run = useCallback(async ({ quiet = false } = {}) => {
    const call = ++latest.current;
    if (!quiet) setState((current) => ({ ...current, loading: true, error: null }));
    try {
      const data = await loaderRef.current();
      if (call === latest.current) setState({ data, error: null, loading: false });
      return data;
    } catch (error) {
      if (call === latest.current) setState((current) => ({ ...current, error, loading: false }));
      return null;
    }
  }, []);

  useEffect(() => {
    run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return { ...state, reload: run };
}

/** Debounces a fast-changing value such as a search box. */
export function useDebounced(value, delay = 300) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}
