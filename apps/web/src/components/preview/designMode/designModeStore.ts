import { create } from "zustand";

import { createInitialDesignModeState, type DesignModeState } from "./designModeState";

export interface DesignModeThreadSession {
  readonly state: DesignModeState;
  readonly annotationId: string | null;
  readonly wasAttached: boolean;
}

const DEFAULT_SESSION: DesignModeThreadSession = {
  state: createInitialDesignModeState(),
  annotationId: null,
  wasAttached: false,
};

const MAX_STORED_SESSIONS = 20;

function isEmptyInactiveSession(session: DesignModeThreadSession): boolean {
  return (
    !session.state.active &&
    session.state.layers.length === 0 &&
    session.state.past.length === 0 &&
    session.state.future.length === 0 &&
    session.annotationId === null &&
    !session.wasAttached
  );
}

export function designModeSessionKey(threadKey: string, tabId: string | null | undefined): string {
  return `${threadKey}:${tabId ?? "default"}`;
}

interface DesignModeStore {
  readonly bySessionKey: Readonly<Record<string, DesignModeThreadSession>>;
  readonly setSession: (
    sessionKey: string,
    updater: (current: DesignModeThreadSession) => DesignModeThreadSession,
  ) => void;
}

export const useDesignModeStore = create<DesignModeStore>((set) => ({
  bySessionKey: {},
  setSession: (sessionKey, updater) =>
    set((store) => {
      const current = store.bySessionKey[sessionKey] ?? DEFAULT_SESSION;
      const next = updater(current);
      if (next === current) return store;
      const { [sessionKey]: _removed, ...rest } = store.bySessionKey;
      if (isEmptyInactiveSession(next)) {
        if (!(sessionKey in store.bySessionKey)) return store;
        return { bySessionKey: rest };
      }
      const entries = Object.entries(rest);
      const trimmed =
        entries.length >= MAX_STORED_SESSIONS
          ? Object.fromEntries(entries.slice(entries.length - (MAX_STORED_SESSIONS - 1)))
          : rest;
      return {
        bySessionKey: {
          ...trimmed,
          [sessionKey]: next,
        },
      };
    }),
}));

export function getDesignModeSession(
  store: DesignModeStore,
  sessionKey: string,
): DesignModeThreadSession {
  return store.bySessionKey[sessionKey] ?? DEFAULT_SESSION;
}
