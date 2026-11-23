"use client";

import {
  useCallback,
  useEffect,
  useState,
  useRef,
  type SetStateAction,
} from "react";
import { useWorkspace } from "./workspace-context";

export function useTabState<T>(name: string, initial: T) {
  const { id } = useWorkspace();
  const key = `cramer:tab:${id}:${name}`;
  const [value, setValue] = useState(initial);
  const current = useRef(initial);
  const fallback = useRef(initial);

  useEffect(() => {
    let restored = fallback.current;
    try {
      const raw = sessionStorage.getItem(key);
      if (raw !== null) restored = JSON.parse(raw) as T;
    } catch {
      // The form remains usable when browser storage is unavailable.
    }
    current.current = restored;
    setValue(restored);
  }, [key]);

  const update = useCallback(
    (action: SetStateAction<T>) => {
      const next =
        typeof action === "function"
          ? (action as (previous: T) => T)(current.current)
          : action;
      current.current = next;
      setValue(next);
      try {
        if (next === null) sessionStorage.removeItem(key);
        else sessionStorage.setItem(key, JSON.stringify(next));
      } catch {
        // Keep the in-memory changes available.
      }
    },
    [key],
  );

  function clear() {
    try {
      sessionStorage.removeItem(key);
    } catch {
      // Browser storage can be disabled.
    }
  }
  return [value, update, clear] as const;
}
