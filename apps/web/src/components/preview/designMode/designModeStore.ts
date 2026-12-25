import { create } from "zustand";

import { createInitialDesignModeState, type DesignModeState } from "./designModeState";

export interface DesignModeViewAnnotation {
  readonly id: string;
  readonly wasAttached: boolean;
}

export interface DesignModeThreadSession {
  readonly state: DesignModeState;
  readonly annotationsByViewKey: Readonly<Record<string, DesignModeViewAnnotation>>;
}

const DEFAULT_SESSION: DesignModeThreadSession = {
  state: createInitialDesignModeState(),
  annotationsByViewKey: {},
};

const MAX_STORED_SESSIONS = 30;

function isEmptyInactiveSession(session: DesignModeThreadSession): boolean {
  return (
    !session.state.active &&
    session.state.layers.length === 0 &&
    session.state.past.length === 0 &&
    session.state.future.length === 0 &&
    Object.keys(session.annotationsByViewKey).length === 0
  );
}

export function normalizeDesignPageKey(url: string | null | undefined): string {
  const trimmed = url?.trim() ?? "";
  if (trimmed.length === 0) return "default";
  try {
    const parsed = new URL(trimmed);
    return `${parsed.origin}${parsed.pathname}${parsed.search}`;
  } catch {
    return trimmed;
  }
}

export function designModeSessionKey(
  threadKey: string,
  tabId: string | null | undefined,
  pageUrl?: string | null | undefined,
): string {
  const pageKey = normalizeDesignPageKey(pageUrl);
  return `${threadKey}:${tabId ?? "default"}:${pageKey}`;
}

interface DesignModeStore {
  readonly bySessionKey: Readonly<Record<string, DesignModeThreadSession>>;
  readonly activeByTabKey: Readonly<Record<string, boolean>>;
  readonly setTabActive: (tabKey: string, active: boolean) => void;
  readonly setSession: (
    sessionKey: string,
    updater: (current: DesignModeThreadSession) => DesignModeThreadSession,
  ) => void;
  readonly reconcileThreadAttachments: (
    threadKey: string,
    attachedIds: ReadonlySet<string>,
    onDetachedAnnotationId: (annotationId: string) => void,
  ) => void;
}

export const useDesignModeStore = create<DesignModeStore>((set) => ({
  bySessionKey: {},
  activeByTabKey: {},
  setTabActive: (tabKey, active) =>
    set((store) => {
      if ((store.activeByTabKey[tabKey] ?? false) === active) return store;
      if (!active) {
        const { [tabKey]: _removed, ...rest } = store.activeByTabKey;
        return { activeByTabKey: rest };
      }
      return {
        activeByTabKey: {
          ...store.activeByTabKey,
          [tabKey]: true,
        },
      };
    }),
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
  reconcileThreadAttachments: (threadKey, attachedIds, onDetachedAnnotationId) =>
    set((store) => {
      const prefix = `${threadKey}:`;
      let changed = false;
      const nextBySessionKey: Record<string, DesignModeThreadSession> = {
        ...store.bySessionKey,
      };

      for (const [sessionKey, session] of Object.entries(store.bySessionKey)) {
        if (!sessionKey.startsWith(prefix)) continue;
        const viewEntries = Object.entries(session.annotationsByViewKey);
        if (viewEntries.length === 0) continue;

        let sessionChanged = false;
        const nextAnnotations: Record<string, DesignModeViewAnnotation> = {};
        const removedViewKeys = new Set<string>();

        for (const [viewKey, entry] of viewEntries) {
          const isAttached = attachedIds.has(entry.id);
          if (isAttached) {
            if (!entry.wasAttached) {
              sessionChanged = true;
              nextAnnotations[viewKey] = { ...entry, wasAttached: true };
            } else {
              nextAnnotations[viewKey] = entry;
            }
          } else if (entry.wasAttached) {
            sessionChanged = true;
            removedViewKeys.add(viewKey);
            onDetachedAnnotationId(entry.id);
          } else {
            nextAnnotations[viewKey] = entry;
          }
        }

        if (!sessionChanged) continue;
        changed = true;
        const remainingLayers =
          removedViewKeys.size > 0
            ? session.state.layers.filter((layer) => !removedViewKeys.has(layer.viewKey ?? "0,0"))
            : session.state.layers;
        const nextState: DesignModeState =
          remainingLayers.length !== session.state.layers.length
            ? {
                ...session.state,
                layers: remainingLayers,
                past: [],
                future: [],
                hoveredItemId: null,
              }
            : session.state;
        const nextSession: DesignModeThreadSession = {
          state: nextState,
          annotationsByViewKey: nextAnnotations,
        };
        if (isEmptyInactiveSession(nextSession)) {
          delete nextBySessionKey[sessionKey];
        } else {
          nextBySessionKey[sessionKey] = nextSession;
        }
      }

      return changed ? { bySessionKey: nextBySessionKey } : store;
    }),
}));

export function getDesignModeSession(
  store: DesignModeStore,
  sessionKey: string,
  tabKey?: string,
): DesignModeThreadSession {
  const session = store.bySessionKey[sessionKey] ?? DEFAULT_SESSION;
  if (!tabKey) return session;
  const tabActive = store.activeByTabKey[tabKey] ?? false;
  if (session.state.active === tabActive) return session;
  return {
    ...session,
    state: {
      ...session.state,
      active: tabActive,
    },
  };
}
