import { useEffect, useRef, useState } from "react";

/**
 * `value`, passed on at most once per `ms` while `enabled`: the first change
 * at once, later ones when the time is up (the newest wins). When `enabled`
 * is false the value passes straight through, so a call that has finished
 * streaming shows its final arguments without waiting.
 */
export function useThrottledValue<T>(
  value: T,
  ms: number,
  enabled: boolean,
): T {
  const [shown, setShown] = useState(value);
  const lastAt = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latest = useRef(value);
  latest.current = value;

  useEffect(() => {
    if (!enabled) {
      clearTimeout(timer.current);
      timer.current = undefined;
      return;
    }
    if (timer.current !== undefined) return;
    const wait = lastAt.current + ms - Date.now();
    const flush = () => {
      timer.current = undefined;
      lastAt.current = Date.now();
      setShown(() => latest.current);
    };
    if (wait <= 0) flush();
    else timer.current = setTimeout(flush, wait);
  }, [value, ms, enabled]);

  useEffect(() => () => clearTimeout(timer.current), []);

  return enabled ? shown : value;
}
