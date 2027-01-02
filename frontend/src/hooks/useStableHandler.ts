import { useCallback, useLayoutEffect, useRef } from 'react';

/**
 * The same function on every render, calling the latest `handler`: so the
 * (memoized) lines of a long transcript are not all rendered again when only
 * the handlers they are given were made anew. Undefined while there is none.
 */
export default function useStableHandler<A extends unknown[]>(
  handler: (...args: A) => void
): (...args: A) => void;
export default function useStableHandler<A extends unknown[]>(
  handler: ((...args: A) => void) | undefined
): ((...args: A) => void) | undefined;
export default function useStableHandler<A extends unknown[]>(
  handler: ((...args: A) => void) | undefined
) {
  const latest = useRef(handler);
  useLayoutEffect(() => {
    latest.current = handler;
  });
  const stable = useCallback((...args: A) => latest.current?.(...args), []);
  return handler && stable;
}
