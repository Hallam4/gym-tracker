import { useCallback, useRef, useEffect } from "react";
import { EMPTY_STATE, SessionState, clearSession, readSession, writeSession } from "../lib/sessionStore";

export type { SessionState };

/** The Today workout in progress for `type`, kept on the phone (rules in lib/sessionStore). */
export function useSessionPersist(type: string) {
  const saveTimerRef = useRef<ReturnType<typeof setTimeout>>();

  // Load state (empty if missing, corrupted or abandoned)
  const loadState = useCallback((): SessionState => {
    try {
      return readSession(localStorage, type, Date.now()) ?? { ...EMPTY_STATE };
    } catch {
      return { ...EMPTY_STATE };
    }
  }, [type]);

  // Debounced save
  const saveState = useCallback(
    (state: SessionState) => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => {
        try { writeSession(localStorage, type, state, Date.now()); } catch { /* storage full or blocked */ }
      }, 500);
    },
    [type]
  );

  /** Drop the saved copy, including a write still waiting: a saved workout must not come back. */
  const clearState = useCallback(() => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = undefined;
    try { clearSession(localStorage, type); } catch { /* storage blocked */ }
  }, [type]);

  // Cancel a pending save on unmount
  useEffect(() => {
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, []);

  return { loadState, saveState, clearState };
}
