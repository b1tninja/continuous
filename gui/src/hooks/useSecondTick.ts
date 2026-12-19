import { useEffect, useState } from "react";

/**
 * The current time, redrawn once a second while `active`, and not at all
 * otherwise: a status line that counts seconds only costs while it is counting.
 */
export function useSecondTick(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const handle = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(handle);
  }, [active]);
  return now;
}
