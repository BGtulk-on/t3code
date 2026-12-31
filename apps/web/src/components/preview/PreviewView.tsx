import { thrownErrorMessage } from "@t3tools/client-runtime/errors";

import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import {
  DEFAULT_BROWSER_PROFILE_ID,
  INCOGNITO_BROWSER_PROFILE_ID,
} from "@t3tools/contracts/browserProfile";
import { PROVIDER_SEND_TURN_MAX_FILE_BYTES } from "@t3tools/contracts/chatAttachment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type {
  DesktopPreviewAnnotationVoiceConfig,
  DesktopPreviewScreenshotArtifact,
  PreviewAnnotationPayload,
} from "@t3tools/contracts/ipc";
import {
  FILL_PREVIEW_VIEWPORT,
  DEFAULT_PREVIEW_ZOOM_FACTOR,
  PREVIEW_ZOOM_LEVELS,
  type PreviewAdjustInput,
} from "@t3tools/contracts/preview";
import { previewStreamDownloadUrl } from "@t3tools/client-runtime/preview/server-browser-stream";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  normalizePreviewUrl,
  isPreviewUrlNormalizationError,
  resolveAddressBarInput,
  previewPdfAssetUrl,
  resolveSearchUrlTemplate,
} from "@t3tools/shared/preview";
import { msg, T, useGT, useMessages } from "gt-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import {
  BROWSER_HISTORY_MAX_ENTRIES_PER_PROJECT,
  recordVisitForThread,
  removeUrlForThread,
  useThreadRecentHistory,
} from "~/browserHistoryStore";
import { type ComposerImageAttachment, useComposerDraftStore } from "~/composerDraftStore";
import { capturePreviewAnnotationScreenshot } from "~/lib/previewAnnotation";
import { releaseAttachmentUpload } from "~/lib/attachmentUploadQueue";
import { readComposerImageBytes } from "../chat/composerAttachmentFiles";
import { ensureLocalApi } from "~/localApi";
import { writeTextToClipboard } from "~/hooks/useCopyToClipboard";
import { getClientSettings } from "~/hooks/useSettings";
import { textDirection } from "~/textDirection";
import {
  previewNavStatus,
  rememberPreviewUrl,
  updatePreviewServerSnapshot,
  useThreadPreviewState,
} from "~/previewStateStore";
import {
  resolveDiscoveredServerUrl,
  resolveExternalServerUrl,
} from "~/browser/browserTargetResolver";
import { environmentCatalog } from "~/connection/catalog";
import { isElectron } from "~/env";
import { useEnvironmentSupportsServerBrowser } from "~/state/entities";
import {
  useEnvironmentHttpBaseUrl,
  useEnvironmentMachine,
  usePrimaryEnvironmentId,
} from "~/state/environments";
import { previewEnvironment } from "~/state/preview";
import { usePreviewStreamAccess } from "~/state/previewStream";
import { useAtomCommand } from "~/state/use-atom-command";
import { browserMiniPlayerSource, usePreviewMiniPlayerStore } from "~/previewMiniPlayerStore";
import { readEnvironmentScope, useEnvironmentScope } from "~/state/session";
import { startPanelOpen, useRightPanelStore } from "~/rightPanelStore";

import { effectiveShortcutsForCommand, shortcutLabelForCommand } from "~/keybindings";
import { randomUUID } from "~/lib/utils";
import { primaryServerKeybindingsAtom } from "~/state/server";
import { PreviewAnnotationSpeech } from "./PreviewAnnotationSpeech";
import { previewBridge } from "./previewBridge";
import { subscribePreviewAction } from "./previewActionBus";
import { isHiddenFromPanel } from "./agentOpenedPreviews";
import { closePreviewSession } from "./closePreviewSession";
import { openPreviewSession } from "./openPreviewSession";
import { showPreviewPopup } from "./showPreviewPopup";
import { PreviewChromeRow } from "./PreviewChromeRow";
import { PreviewEmptyState } from "./PreviewEmptyState";
import { PreviewMoreMenu, type PreviewMoreMenuActions } from "./PreviewMoreMenu";
import { commitBrowserViewportChange } from "~/browser/browserViewportActions";
import { browserResponsiveViewportForToggle, useBrowserDefaults } from "~/browser/browserDefaults";
import { BrowserDeviceToolbar } from "~/browser/BrowserDeviceToolbar";
import { lockedViewportAspectRatio } from "~/browser/browserDeviceToolbarState";
import { BROWSER_DEVICE_TOOLBAR_HEIGHT } from "~/browser/browserViewportLayout";
import { useBrowserLayoutZoomFactor } from "~/browser/useBrowserLayoutZoomFactor";
import { previewRuntimeTabId } from "~/browser/previewRuntimeTabId";
import { isBrowserSettingsReadError } from "~/browser/openFileInPreview";
import { PreviewFileNotShown, PreviewUnreachable } from "./PreviewUnreachable";
import type { MessageResolver } from "~/i18n/messages";
import { revealInFileExplorerLabel } from "./fileExplorerLabel";
import { EnvironmentMachineIcon } from "~/components/EnvironmentMachineIcon";
import { Badge } from "~/components/ui/badge";
import { BrowserSurfaceSlot } from "~/browser/BrowserSurfaceSlot";
import { toggleDesktopTabDevTools } from "~/browser/desktopTabLifetime";
import {
  alternatePreviewRuntime,
  rendersServerTabNatively,
  useDesktopLoadsLoopback,
  useRendersServerTabNatively,
} from "~/browser/previewRuntime";
import {
  ServerBrowserSurface,
  type ServerBrowserHandle,
  type ServerBrowserInspectedHit,
} from "~/browser/ServerBrowserSurface";
import { cn } from "~/lib/utils";
import { useBrowserSurfaceStore } from "~/browser/browserSurfaceStore";
import { usePreviewSession } from "./usePreviewSession";
import { ZoomIndicator } from "./ZoomIndicator";
import { AgentBrowserCursor } from "./AgentBrowserCursor";
import { PreviewFindBar } from "./PreviewFindBar";
import { DesignModeInspector } from "./designMode/DesignModeInspector";
import { DesignModeOverlay, type DesignModeHoveredElement } from "./designMode/DesignModeOverlay";
import { DesignModeToolbar } from "./designMode/DesignModeToolbar";
import {
  buildDesignModeAnnotationPayload,
  commitDesignModeLayers,
  compositeDesignModeScreenshot,
  designModeViewKey,
  redoDesignModeState,
  reorderDesignModeLayers,
  undoDesignModeState,
  type DesignModeElementPin,
  type DesignModeGuide,
  type DesignModeLayer,
  type DesignModeState,
  type DesignModeTool,
} from "./designMode/designModeState";
import {
  designModeSessionKey,
  getDesignModeSession,
  useDesignModeStore,
} from "./designMode/designModeStore";
import {
  findActiveBrowserRecordingRuntimeTabId,
  isBrowserRecordingStartCancelledError,
  startBrowserRecording,
  stopBrowserRecording,
  type SavedBrowserRecording,
  useActiveBrowserRecordingTabIds,
} from "~/browser/browserRecording";
import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { useComposerHandleContext } from "~/composerHandleContext";
import {
  fileAttachmentTooLargeMessage,
  uploadTooLargeMessage,
} from "@t3tools/client-runtime/state/attachments";
import { isEditableFocused } from "~/lib/editableFocus";
import { observeResize } from "~/lib/observeResize";
import { isElementOfAnyWindow, useOwnerWindow } from "~/lib/ownerWindow";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";

type SavedCaptureArtifact = Pick<
  DesktopPreviewScreenshotArtifact | SavedBrowserRecording,
  "id" | "path" | "mimeType" | "sizeBytes"
> &
  Pick<SavedBrowserRecording, "blob">;

interface Props {
  threadRef: ScopedThreadRef;
  tabId?: string | null;
  configuredUrls?: ReadonlyArray<string> | undefined;
  visible: boolean;
  onSendAnnotation?: (
    annotation: PreviewAnnotationPayload,
    image: ComposerImageAttachment | null,
  ) => void;
}

function previewProfileName(
  profiles: ReadonlyArray<{ readonly id: string; readonly name: string }>,
  profileId: string,
  resolve: MessageResolver,
): string {
  return (
    profiles.find((profile) => profile.id === profileId)?.name ?? resolve(msg("Removed profile"))
  );
}

const localApi = typeof window === "undefined" ? null : ensureLocalApi();

function ServerTabFileNotShown(props: {
  readonly threadRef: ScopedThreadRef;
  readonly tabId: string;
  readonly url: string;
  readonly download: { readonly id: string; readonly fileName: string };
}) {
  const access = usePreviewStreamAccess(props.threadRef.environmentId);
  return (
    <PreviewFileNotShown
      url={props.url}
      fileName={props.download.fileName}
      downloadUrl={
        access
          ? previewStreamDownloadUrl(
              { access, threadId: props.threadRef.threadId, tabId: props.tabId },
              props.download.id,
            )
          : null
      }
      onOpen={() => void localApi?.shell.openExternal(props.url).catch(() => undefined)}
    />
  );
}

function focusPreviewWebview(runtimeTabId: string) {
  document
    .querySelector<HTMLElement>(`[data-preview-viewport="${CSS.escape(runtimeTabId)}"] webview`)
    ?.focus();
}

function focusPreviewPage(runtimeTabId: string) {
  const active = document.activeElement;
  if (
    active &&
    active !== document.body &&
    !active.closest("[data-preview-panel-mode], [data-browser-surface-overlay]")
  ) {
    return;
  }
  focusPreviewWebview(runtimeTabId);
}

export function PreviewView({
  threadRef,
  tabId: requestedTabId,
  configuredUrls,
  visible,
  onSendAnnotation,
}: Props) {
  const gt = useGT();
  const messages = useMessages();
  const urlInputRef = useRef<HTMLInputElement | null>(null);
  const [find, setFind] = useState<{ tabId: string; requestId: number } | null>(null);
  const [pickActive, setPickActive] = useState(false);
  const threadKey = scopedThreadKey(threadRef);
  const canSendAnnotation =
    useEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope) &&
    Boolean(onSendAnnotation);
  const activeRecordingTabIds = useActiveBrowserRecordingTabIds();
  const pickActiveRef = useRef<{ cancelled: boolean } | null>(null);
  const [annotationVoice, setAnnotationVoice] =
    useState<DesktopPreviewAnnotationVoiceConfig | null>(null);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const previewState = useThreadPreviewState(threadRef);
  const recentHistoryEntries = useThreadRecentHistory(
    threadRef,
    BROWSER_HISTORY_MAX_ENTRIES_PER_PROJECT,
  );
  const addPreviewAnnotation = useComposerDraftStore((store) => store.addPreviewAnnotation);
  const removePreviewAnnotation = useComposerDraftStore((store) => store.removePreviewAnnotation);
  const addImage = useComposerDraftStore((store) => store.addImage);
  const removeImage = useComposerDraftStore((store) => store.removeImage);
  const composerRef = useComposerHandleContext();
  const environmentHttpBaseUrl = useEnvironmentHttpBaseUrl(threadRef.environmentId);
  const open = useAtomCommand(previewEnvironment.open);
  const closePreview = useAtomCommand(previewEnvironment.close, "preview close");
  const environmentLabel = useAtomValue(
    environmentCatalog.catalogValueAtom,
    (catalog) => catalog.entries.get(threadRef.environmentId)?.target.label ?? null,
  );
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const serverBrowser = useEnvironmentSupportsServerBrowser(threadRef.environmentId);
  const desktopLoadsLoopback = useDesktopLoadsLoopback(threadRef.environmentId);
  const adjust = useAtomCommand(previewEnvironment.adjust, "preview appearance or zoom");

  usePreviewSession(threadRef);

  const tabId = requestedTabId ?? previewState.activeTabId;
  const runtimeTabId = tabId
    ? previewRuntimeTabId(threadRef, previewState.serverEpoch, tabId)
    : null;
  const snapshot = tabId ? (previewState.sessions[tabId] ?? null) : null;
  const nativeServerTab = useRendersServerTabNatively(threadRef.environmentId, snapshot);
  const isServerTab = snapshot?.runtime === "server" && !nativeServerTab;
  const desktopOverlay =
    tabId && !isServerTab ? (previewState.desktopByTabId[tabId] ?? null) : null;
  const navStatus = previewNavStatus(snapshot, desktopOverlay);
  const url = navStatus._tag === "Idle" ? "" : navStatus.url;
  const designTabKey = `${threadKey}:${tabId ?? "default"}`;
  const designSessionKey = designModeSessionKey(threadKey, tabId, url);
  const designSession = useDesignModeStore((store) =>
    getDesignModeSession(store, designSessionKey, designTabKey),
  );
  const setDesignSession = useDesignModeStore((store) => store.setSession);
  const setDesignTabActive = useDesignModeStore((store) => store.setTabActive);
  const reconcileDesignAttachments = useDesignModeStore(
    (store) => store.reconcileThreadAttachments,
  );
  const designMode = designSession.state;
  const designModeRef = useRef(designMode);
  const setDesignMode = (updater: (current: DesignModeState) => DesignModeState) => {
    setDesignSession(designSessionKey, (session) => {
      const currentState =
        session.state.active === designMode.active
          ? session.state
          : { ...session.state, active: designMode.active };
      const nextState = updater(currentState);
      designModeRef.current = nextState;
      if (nextState.active !== currentState.active) {
        setDesignTabActive(designTabKey, nextState.active);
      }
      return nextState === session.state ? session : { ...session, state: nextState };
    });
  };
  const [pageScrollState, setPageScrollState] = useState<{
    readonly sessionKey: string;
    readonly x: number;
    readonly y: number;
  }>({ sessionKey: "", x: 0, y: 0 });
  const pageScroll =
    pageScrollState.sessionKey === designSessionKey
      ? { x: pageScrollState.x, y: pageScrollState.y }
      : { x: 0, y: 0 };
  const [hoveredDesignState, setHoveredDesignState] = useState<{
    readonly tabId: string | null;
    readonly hit: DesignModeHoveredElement;
  } | null>(null);
  const hoveredDesignElement =
    hoveredDesignState?.tabId === runtimeTabId ? hoveredDesignState.hit : null;
  const inspectRequestIdRef = useRef(0);
  const lastAppliedInspectRequestIdRef = useRef(0);
  const minValidInspectRequestIdRef = useRef(0);
  const lastInspectTabIdRef = useRef<string | null>(null);
  const lastInspectClientPointRef = useRef<{ readonly x: number; readonly y: number } | null>(null);
  const designSyncGenRef = useRef<Map<string, number>>(new Map());
  const designOverlaySizeRef = useRef<{ width: number; height: number }>({ width: 0, height: 0 });
  const cancelDesignDraftRef = useRef<(() => boolean) | null>(null);
  if (find !== null && find.tabId !== runtimeTabId) setFind(null);
  const recordingRuntimeTabId =
    tabId && runtimeTabId
      ? activeRecordingTabIds.has(runtimeTabId)
        ? runtimeTabId
        : findActiveBrowserRecordingRuntimeTabId(threadRef, tabId)
      : null;
  const serverOwnsRendering = snapshot?.runtime === "server";
  const serverSurfaceRef = useRef<ServerBrowserHandle | null>(null);
  const serverSurfaceBoxRef = useRef<HTMLDivElement | null>(null);
  const [serverAspectRatio, setServerAspectRatio] = useState<number | null>(null);
  const [serverToolbarWidth, setServerToolbarWidth] = useState(0);
  const serverToolbarShown =
    snapshot?.runtime === "server" && (snapshot.viewport ?? FILL_PREVIEW_VIEWPORT)._tag !== "fill";
  const serverBodyRef = useRef<HTMLDivElement | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ResizeObserver on the server preview body sizes the viewport toolbar
  useEffect(() => {
    const element = serverBodyRef.current;
    if (!element || !serverToolbarShown) return;
    return observeResize(element, ([entry]) =>
      setServerToolbarWidth(Math.max(1, Math.round(entry?.contentRect.width ?? 0))),
    );
  }, [serverToolbarShown]);
  const [serverControlledTabId, setServerControlledTabId] = useState<string | null>(null);
  const serverInputDisabled = isServerTab && serverControlledTabId !== runtimeTabId;
  const [serverStreamSettledTabId, setServerStreamSettledTabId] = useState<string | null>(null);
  const layoutZoomFactor = useBrowserLayoutZoomFactor(desktopOverlay?.zoomFactor ?? 1);
  const loading = desktopOverlay?.loading ?? navStatus._tag === "Loading";
  const canGoBack = desktopOverlay?.canGoBack ?? snapshot?.canGoBack ?? false;
  const canGoForward = desktopOverlay?.canGoForward ?? snapshot?.canGoForward ?? false;
  const refreshDisabled = navStatus._tag === "Idle";
  const isUnreachable = navStatus._tag === "LoadFailed";
  const showEmptyState = navStatus._tag === "Idle";
  const serverStreamPending =
    isServerTab && !showEmptyState && !isUnreachable && serverStreamSettledTabId !== runtimeTabId;
  const controller = desktopOverlay?.controller ?? "none";
  const viewport = snapshot?.viewport ?? FILL_PREVIEW_VIEWPORT;
  const serverLockedAspectRatio = lockedViewportAspectRatio(serverAspectRatio, viewport);
  if (viewport._tag !== "fill" && serverLockedAspectRatio !== serverAspectRatio) {
    setServerAspectRatio(serverLockedAspectRatio);
  }
  const browserDefaults = useBrowserDefaults();
  // IPC interprets undefined profile ids as all profiles.
  const activeProfileId = snapshot?.profileId ?? DEFAULT_BROWSER_PROFILE_ID;
  const activeProfileName = previewProfileName(browserDefaults.profiles, activeProfileId, messages);
  // Desktop and server browsers keep separate cookies under the same profile name.
  // Only the desktop app can show both.
  const hasTabInOtherBrowser =
    isElectron &&
    snapshot !== null &&
    Object.values(previewState.sessions).some(
      (session) =>
        !isHiddenFromPanel(session, previewState.closingTabIds) &&
        isServerTab !==
          (session.runtime === "server" &&
            !rendersServerTabNatively(threadRef.environmentId, primaryEnvironmentId, session)),
    );
  const environmentMachine = useEnvironmentMachine(threadRef.environmentId);
  const serverBrowserName =
    (threadRef.environmentId === primaryEnvironmentId ? null : environmentLabel) ??
    messages(msg("Server"));
  const profileLocation =
    !isElectron || snapshot === null
      ? null
      : isServerTab
        ? serverBrowserName
        : messages(msg("Desktop app"));
  const profileLabel = (
    <>
      <bdi>{activeProfileName}</bdi>
      {profileLocation === null ? null : (
        <>
          {" · "}
          <bdi>{profileLocation}</bdi>
        </>
      )}
    </>
  );
  const panelRect = useBrowserSurfaceStore((state) =>
    runtimeTabId ? (state.byTabId[runtimeTabId]?.rect ?? null) : null,
  );

  /** Resolves to the profile of the tab that loaded the URL, or null when nothing opened. */
  const navigateToResolvedUrl = async (resolvedUrl: string, keepEditableFocus = false) => {
    if (isServerTab && serverSurfaceRef.current) {
      if (serverInputDisabled) return null;
      serverSurfaceRef.current.navigate(resolvedUrl);
      rememberPreviewUrl(threadRef, resolvedUrl);
      return activeProfileId;
    }
    if (runtimeTabId && previewBridge) {
      await previewBridge.navigate(runtimeTabId, resolvedUrl);
      rememberPreviewUrl(threadRef, resolvedUrl);
      // A clicked card unmounts and focus recovery lands in the address field, so there a
      // focused field does not mean the user is typing.
      if (!keepEditableFocus || !isEditableFocused()) focusPreviewPage(runtimeTabId);
      return activeProfileId;
    }
    const openPanel = startPanelOpen();
    const result = await openPreviewSession({ openPreview: open, threadRef, url: resolvedUrl });
    if (result._tag === "Success") {
      openPanel(() => useRightPanelStore.getState().openBrowser(threadRef, result.value.tabId));
    } else if (!isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      if (isBrowserSettingsReadError(error)) {
        toastManager.add({
          type: "error",
          title: gt`Unable to open browser`,
          description: error.message,
        });
      }
    }
    return result._tag === "Success"
      ? (result.value.profileId ?? DEFAULT_BROWSER_PROFILE_ID)
      : null;
  };

  // Incognito visits stay out of the project's persisted history.
  const isHistoryProfile = (profileId: string | null) =>
    profileId !== null && profileId !== INCOGNITO_BROWSER_PROFILE_ID;

  const handleSubmitUrl = async (next: string) => {
    try {
      const resolved = resolveAddressBarInput(next, resolveSearchUrlTemplate(getClientSettings()));
      if (isHistoryProfile(await navigateToResolvedUrl(resolved, true))) {
        recordVisitForThread(threadRef, resolved);
      }
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt`Could not open this address`,
        description: isPreviewUrlNormalizationError(error)
          ? gt`Enter an http or https URL.`
          : (thrownErrorMessage(error, messages) ?? gt`An error occurred.`),
      });
    }
  };

  const handleOpenServerUrl = async (next: string) => {
    try {
      const resolved =
        isServerTab || !previewBridge
          ? normalizePreviewUrl(next)
          : resolveDiscoveredServerUrl(threadRef.environmentId, next);
      if (isHistoryProfile(await navigateToResolvedUrl(resolved))) {
        recordVisitForThread(threadRef, next);
      }
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt`Could not open this address`,
        description: isPreviewUrlNormalizationError(error)
          ? gt`Enter an http or https URL.`
          : (thrownErrorMessage(error, messages) ?? gt`An error occurred.`),
      });
    }
  };

  const handleRefresh = () => {
    if (isServerTab) serverSurfaceRef.current?.reload();
    else if (previewBridge && runtimeTabId) void previewBridge.refresh(runtimeTabId);
  };

  const handleStopLoading = () => {
    if (isServerTab) serverSurfaceRef.current?.stopLoading();
    else if (previewBridge && runtimeTabId) void previewBridge.stopLoading(runtimeTabId);
  };

  const adjustServerTab = async (change: Omit<PreviewAdjustInput, "threadId" | "tabId">) => {
    if (!tabId) return;
    const result = await adjust({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId, tabId, ...change },
    });
    if (result._tag === "Failure") {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: gt`Unable to change the browser tab`,
        description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
      });
      return;
    }
    updatePreviewServerSnapshot(threadRef, result.value);
  };

  const serverZoomFactor = snapshot?.zoomFactor ?? DEFAULT_PREVIEW_ZOOM_FACTOR;
  const stepServerZoom = (direction: -1 | 0 | 1) => {
    const index = PREVIEW_ZOOM_LEVELS.indexOf(serverZoomFactor);
    const next =
      direction === 0
        ? DEFAULT_PREVIEW_ZOOM_FACTOR
        : PREVIEW_ZOOM_LEVELS[
            Math.min(
              Math.max((index < 0 ? 7 : index) + direction, 0),
              PREVIEW_ZOOM_LEVELS.length - 1,
            )
          ]!;
    if (next !== serverZoomFactor) void adjustServerTab({ zoomFactor: next });
  };

  const canFindInPage =
    previewBridge !== null &&
    runtimeTabId !== null &&
    desktopOverlay !== null &&
    !isServerTab &&
    !showEmptyState &&
    !isUnreachable;
  const handleFind = () => {
    if (!canFindInPage) {
      toastManager.add({ type: "info", title: gt`Find on page isn't available for this page` });
      return;
    }
    setFind((previous) => ({ tabId: runtimeTabId, requestId: (previous?.requestId ?? 0) + 1 }));
  };

  // Otherwise focus falls to the body and the next find shortcut misses the preview.
  const closeFind = () => {
    setFind(null);
    if (runtimeTabId) focusPreviewPage(runtimeTabId);
  };

  const handleZoomIn = () => {
    if (serverOwnsRendering) stepServerZoom(1);
    else if (previewBridge && runtimeTabId) void previewBridge.zoomIn(runtimeTabId);
  };

  const handleZoomOut = () => {
    if (serverOwnsRendering) stepServerZoom(-1);
    else if (previewBridge && runtimeTabId) void previewBridge.zoomOut(runtimeTabId);
  };

  const handleResetZoom = () => {
    if (serverOwnsRendering) stepServerZoom(0);
    else if (previewBridge && runtimeTabId) void previewBridge.resetZoom(runtimeTabId);
  };

  const handleToggleDeviceToolbar = () => {
    if (!runtimeTabId || !tabId) return;
    const target = { threadRef, tabId, runtimeTabId };
    if (viewport._tag !== "fill") {
      void commitBrowserViewportChange(target, FILL_PREVIEW_VIEWPORT).catch(() => undefined);
      return;
    }

    void commitBrowserViewportChange(
      target,
      browserResponsiveViewportForToggle({
        defaults: browserDefaults,
        // Only BrowserSurfaceSlot publishes a store rect; streamed tabs measure their own box.
        panelRect: isServerTab
          ? (serverSurfaceBoxRef.current?.getBoundingClientRect() ?? null)
          : panelRect,
        zoomFactor: isServerTab ? serverZoomFactor : layoutZoomFactor,
      }),
    ).catch(() => undefined);
  };

  const handleBack = () => {
    if (isServerTab) serverSurfaceRef.current?.history(-1);
    else if (previewBridge && runtimeTabId) void previewBridge.goBack(runtimeTabId);
  };

  const handleForward = () => {
    if (isServerTab) serverSurfaceRef.current?.history(1);
    else if (previewBridge && runtimeTabId) void previewBridge.goForward(runtimeTabId);
  };

  const handleOpenInBrowser = () => {
    if (!localApi || !url) return;
    // A desktop tab's localhost is the environment's; the system browser needs its own route there.
    const externalUrl = isServerTab ? url : resolveExternalServerUrl(threadRef.environmentId, url);
    void localApi.shell.openExternal(externalUrl).catch(() => undefined);
  };

  const moveTarget = alternatePreviewRuntime(
    threadRef.environmentId,
    primaryEnvironmentId,
    serverBrowser,
    desktopLoadsLoopback,
    snapshot,
  );
  const moveLabel =
    moveTarget === "server"
      ? environmentLabel === null
        ? gt`Open in the environment's browser`
        : gt`Open in ${{ environment: environmentLabel }}'s browser`
      : gt`Open on this computer`;
  const handleMoveTab = async () => {
    if (!moveTarget || !tabId || !snapshot) return;
    const openPanel = startPanelOpen();
    const result = await openPreviewSession({
      openPreview: open,
      threadRef,
      ...(url
        ? {
            url:
              moveTarget === "desktop"
                ? resolveDiscoveredServerUrl(threadRef.environmentId, url)
                : url,
          }
        : {}),
      viewport,
      ...(snapshot.profileId === undefined ? {} : { profileId: snapshot.profileId }),
      runtime: moveTarget,
    });
    if (result._tag === "Failure") {
      if (isAtomCommandInterrupted(result)) return;
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: gt`Unable to move the browser tab`,
        description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
      });
      return;
    }
    openPanel(() => useRightPanelStore.getState().openBrowser(threadRef, result.value.tabId));
    await closePreviewSession({ closePreview, snapshot, tabId, threadRef });
  };

  const handlePictureInPicture = () => {
    if (!tabId) return;
    usePreviewMiniPlayerStore.getState().open(threadRef, browserMiniPlayerSource(tabId));
    useRightPanelStore.getState().close(threadRef);
  };

  const desktopCall = (op: ((tabId: string) => Promise<void>) | undefined) => () => {
    if (op && runtimeTabId) void op(runtimeTabId).catch(() => undefined);
  };
  const moreMenuActions: PreviewMoreMenuActions | null = serverOwnsRendering
    ? {
        // The desktop asks before leaving a page that blocks unload; the server asks only viewers.
        hardReload:
          nativeServerTab && previewBridge
            ? desktopCall(previewBridge.hardReload)
            : () => void adjustServerTab({ hardReload: true }),
        setColorScheme: (colorScheme) => void adjustServerTab({ colorScheme }),
        zoomIn: handleZoomIn,
        zoomOut: handleZoomOut,
        resetZoom: handleResetZoom,
        clearCookies: () => void adjustServerTab({ clear: "cookies" }),
        clearCache: () => void adjustServerTab({ clear: "cache" }),
        ...(nativeServerTab && previewBridge
          ? {
              openDevTools: desktopCall((id) => toggleDesktopTabDevTools(threadRef, id)),
              toggleNativePictureInPicture: () => handleNativePictureInPicture(),
              ...(canFindInPage ? { find: handleFind } : {}),
            }
          : {}),
      }
    : previewBridge
      ? {
          hardReload: desktopCall(previewBridge.hardReload),
          setColorScheme: (colorScheme) => {
            if (runtimeTabId)
              void previewBridge?.setColorScheme(runtimeTabId, colorScheme).catch(() => undefined);
          },
          zoomIn: handleZoomIn,
          zoomOut: handleZoomOut,
          resetZoom: handleResetZoom,
          clearCookies: () =>
            void previewBridge
              ?.clearCookies(threadRef.environmentId, activeProfileId)
              .catch(() => undefined),
          clearCache: () =>
            void previewBridge
              ?.clearCache(threadRef.environmentId, activeProfileId)
              .catch(() => undefined),
          openDevTools: desktopCall((id) => toggleDesktopTabDevTools(threadRef, id)),
          toggleNativePictureInPicture: () => handleNativePictureInPicture(),
          ...(canFindInPage ? { find: handleFind } : {}),
        }
      : null;

  const handleNativePictureInPicture = () => {
    if (!previewBridge || !runtimeTabId) return;
    const operation = desktopOverlay?.pictureInPicture
      ? previewBridge.pictureInPicture.close
      : previewBridge.pictureInPicture.open;
    void operation(runtimeTabId).catch((error) => {
      toastManager.add({
        type: "error",
        title: gt`Unable to update popped-out preview`,
        description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
      });
    });
  };

  /** Resolves with null once the composer has the capture, or why it could not be staged. */
  const attachArtifactToChat = async (
    bridge: NonNullable<typeof previewBridge>,
    captureThreadRef: ScopedThreadRef,
    artifact: SavedCaptureArtifact,
  ): Promise<string | null> => {
    const wrongChat = gt`Open the chat this capture came from and try again.`;
    const name = artifact.path.split(/[\\/]/).pop() || "capture";
    const limit = composerRef?.current?.attachmentLimitFor(captureThreadRef, {
      name,
      type: artifact.mimeType,
    });
    if (!limit) return wrongChat;
    const maxBytes = "error" in limit ? 0 : limit.maxBytes;
    // Checked before reading so an oversized recording never crosses IPC, whatever the chat takes.
    const readableBytes = Math.min(maxBytes, PROVIDER_SEND_TURN_MAX_FILE_BYTES);
    let file: File;
    if (artifact.sizeBytes <= readableBytes) {
      const bytes = await bridge.readArtifact(artifact.id, readableBytes);
      file = new File([bytes as Uint8Array<ArrayBuffer>], name, { type: artifact.mimeType });
    } else {
      const draftKey = composerRef?.current?.getAttachmentTargetKey();
      // The capture is already a file on this machine, so an agent that may read it gets its path.
      const byPath = composerRef?.current?.attachLocalFilePathToThread(
        captureThreadRef,
        artifact.path,
      );
      if (!byPath) return wrongChat;
      if (await byPath) return null;
      // Any other agent gets an upload of the recorder's bytes, where the route takes the size.
      if (artifact.blob === undefined || artifact.sizeBytes > maxBytes) {
        if ("error" in limit) return limit.error;
        return artifact.blob
          ? uploadTooLargeMessage(
              { name, sizeBytes: artifact.sizeBytes },
              maxBytes,
              limit.indirectRoute,
              messages,
            )
          : fileAttachmentTooLargeMessage(name, readableBytes, messages);
      }
      if (composerRef?.current?.getAttachmentTargetKey() !== draftKey) return wrongChat;
      file = new File([artifact.blob], name, { type: artifact.mimeType });
    }
    const staging = composerRef?.current?.attachFilesToThread(captureThreadRef, [file]);
    if (!staging) return wrongChat;
    // The composer reports why its intake declined the file; this only keeps the toast honest.
    return (await staging) ? null : gt`The chat isn't ready to accept input right now.`;
  };

  const showSavedCaptureToast = (
    bridge: NonNullable<typeof previewBridge>,
    captureThreadRef: ScopedThreadRef,
    kind: "screenshot" | "recording",
    artifact: SavedCaptureArtifact,
  ) => {
    const savedTitle = kind === "screenshot" ? gt`Screenshot saved` : gt`Recording saved`;
    let attaching = false;
    let pathCopied = false;
    // Changed only by an outcome; the Copy path label resets without touching it.
    let status: { type: "success" | "error"; title: string; description?: string } = {
      type: "success",
      title: savedTitle,
    };
    let toastId: ReturnType<typeof toastManager.add>;

    const captureToast = () =>
      stackedThreadToast({
        type: status.type,
        title: status.title,
        description: status.description,
        actionProps: {
          children: gt`Attach to chat`,
          disabled: attaching,
          onClick: attachToChat,
        },
        data: {
          threadRef: captureThreadRef,
          additionalActions: [
            {
              id: "copy-path",
              props: {
                children: pathCopied ? gt`Copied!` : gt`Copy path`,
                disabled: pathCopied,
                onClick: copyPath,
              },
            },
          ],
          secondaryActionProps: {
            children: revealInFileExplorerLabel(navigator.platform, messages),
            onClick: () => void bridge.revealArtifact(artifact.path),
          },
          secondaryActionVariant: "outline",
        },
      });
    const renderCaptureToast = () => toastManager.update(toastId, captureToast());
    const setCaptureStatus = (
      type: "success" | "error",
      title = savedTitle,
      description?: string,
    ) => {
      status = description === undefined ? { type, title } : { type, title, description };
      renderCaptureToast();
    };
    const failureDescription = (error: unknown) =>
      thrownErrorMessage(error, messages) ?? gt`An error occurred.`;

    function attachToChat() {
      if (attaching) return;
      attaching = true;
      renderCaptureToast();
      void attachArtifactToChat(bridge, captureThreadRef, artifact).then(
        (failure) => {
          attaching = false;
          if (failure === null) setCaptureStatus("success");
          else setCaptureStatus("error", gt`Unable to add to chat`, failure);
        },
        (error) => {
          attaching = false;
          setCaptureStatus("error", gt`Unable to add to chat`, failureDescription(error));
        },
      );
    }

    function copyPath() {
      // A copy failure gets its own notice so it never replaces the attach result.
      const reportCopyFailure = (description: string) =>
        toastManager.add({
          type: "error",
          title:
            kind === "screenshot"
              ? gt`Unable to copy screenshot path`
              : gt`Unable to copy recording path`,
          description,
        });
      void writeTextToClipboard(artifact.path).then(
        (copied) => {
          if (!copied) return;
          pathCopied = true;
          renderCaptureToast();
          window.setTimeout(() => {
            pathCopied = false;
            renderCaptureToast();
          }, 2_000);
        },
        (error) => reportCopyFailure(failureDescription(error)),
      );
    }

    toastId = toastManager.add(captureToast());
  };

  const handleCapture = (record: boolean) => {
    if (!previewBridge || !runtimeTabId || !tabId) return;
    const bridge = previewBridge;
    const captureThreadRef = threadRef;
    if (recordingRuntimeTabId) {
      void stopBrowserRecording(recordingRuntimeTabId).then(
        (artifact) => {
          if (artifact) showSavedCaptureToast(bridge, captureThreadRef, "recording", artifact);
        },
        (error) => {
          toastManager.add({
            type: "error",
            title: gt`Unable to stop recording`,
            description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
          });
        },
      );
      return;
    }
    if (record) {
      void startBrowserRecording(runtimeTabId, threadRef, tabId).catch((error) => {
        const description = thrownErrorMessage(error, messages) ?? gt`An error occurred.`;
        if (isBrowserRecordingStartCancelledError(error)) return;
        toastManager.add({
          type: "error",
          title: gt`Unable to start recording`,
          description,
        });
      });
      return;
    }
    void bridge.captureScreenshot(runtimeTabId).then(
      (artifact) => showSavedCaptureToast(bridge, captureThreadRef, "screenshot", artifact),
      (error) => {
        toastManager.add({
          type: "error",
          title: gt`Unable to capture screenshot`,
          description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
        });
      },
    );
  };

  const handlePickElement = () => {
    if (!previewBridge || !runtimeTabId) return;
    if (pickActiveRef.current) {
      pickActiveRef.current.cancelled = true;
      void previewBridge.cancelPickElement(runtimeTabId).catch(() => undefined);
      return;
    }
    // Capture app focus before main moves it into guest webContents.
    const previouslyFocused =
      typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null;
    const pickRequest = { cancelled: false };
    let submitted = false;
    pickActiveRef.current = pickRequest;
    setPickActive(true);
    // The guest learns only the dictation chords, never the whole keybinding config.
    const voice: DesktopPreviewAnnotationVoiceConfig = {
      sessionId: randomUUID(),
      shortcuts: effectiveShortcutsForCommand(keybindings, "composer.dictation", {
        context: { previewFocus: true, previewOpen: true, editableFocus: true },
      }),
    };
    setAnnotationVoice(voice);
    const finishPick = () => {
      const isCurrentPick = pickActiveRef.current === pickRequest;
      if (isCurrentPick) {
        pickActiveRef.current = null;
        setPickActive(false);
        setAnnotationVoice(null);
      }
      if (
        (isCurrentPick || submitted) &&
        previouslyFocused &&
        previouslyFocused.isConnected &&
        typeof previouslyFocused.focus === "function"
      ) {
        try {
          previouslyFocused.focus({ preventScroll: true });
        } catch {}
      }
    };
    const bridge = previewBridge;
    void settlePromise(async () => {
      await bridge.setAnnotationSendEnabled(
        runtimeTabId,
        Boolean(onSendAnnotation) &&
          readEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope),
      );
      if (pickRequest.cancelled) return;
      // Main's WebContents.focus() cannot move the embedder's DOM focus into a guest, so key
      // presses would stay in the app; only focusing the <webview> element hands them to the page.
      focusPreviewWebview(runtimeTabId);
      const result = await bridge.pickElement(runtimeTabId, voice);
      if (!result || pickRequest.cancelled) return;
      // The accepted pick must survive further clicks, tab changes, and unmount; stop cancellation here.
      if (pickActiveRef.current === pickRequest) {
        pickActiveRef.current = null;
        setPickActive(false);
        setAnnotationVoice(null);
        submitted = true;
      }
      const { annotation: picked, submission, screenshotFailed = false } = result;
      // Send annotations even if the optional crop fails or stalls; drop failed screenshots so prompts cannot
      // claim an attachment.
      const capture = capturePreviewAnnotationScreenshot(picked);
      const cropDropped = screenshotFailed || capture.status === "failed";
      const annotation = capture.status === "failed" ? { ...picked, screenshot: null } : picked;
      if (capture.status === "captured") await readComposerImageBytes(capture.file);
      addPreviewAnnotation(threadRef, annotation);
      if (cropDropped) {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Could not capture the picked element`,
            description: gt`The annotation was kept without the screenshot.`,
          }),
        );
      }
      const screenshotFile = capture.status === "captured" ? capture.file : null;
      const image =
        screenshotFile && annotation.screenshot
          ? ({
              type: "image",
              id: annotation.id,
              name: screenshotFile.name,
              mimeType: screenshotFile.type,
              sizeBytes: screenshotFile.size,
              previewUrl: annotation.screenshot.dataUrl,
              file: screenshotFile,
            } satisfies ComposerImageAttachment)
          : null;
      if (image) {
        addImage(threadRef, image);
      }
      if (
        submission === "send" &&
        readEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope)
      ) {
        onSendAnnotation?.(annotation, image);
      }
    }).then(finishPick);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the preview bridge whether an element pick may send annotations
  useEffect(() => {
    if (!pickActive || !previewBridge || !runtimeTabId) return;
    void previewBridge
      .setAnnotationSendEnabled(runtimeTabId, canSendAnnotation)
      .catch(() => undefined);
  }, [canSendAnnotation, pickActive, runtimeTabId]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels an in-progress element pick on the preview bridge when the tab changes or on unmount
  useEffect(() => {
    return () => {
      if (!pickActiveRef.current) return;
      pickActiveRef.current.cancelled = true;
      pickActiveRef.current = null;
      if (previewBridge && runtimeTabId) {
        void previewBridge.cancelPickElement(runtimeTabId).catch(() => undefined);
      }
      setPickActive(false);
      setAnnotationVoice(null);
    };
  }, [runtimeTabId]);

  // Subscribe only while visible; ChatView always owns URL-aware toggle-panel handling.
  const view = useOwnerWindow();
  const onPreviewAction = useEffectEvent(
    (action: Parameters<Parameters<typeof subscribePreviewAction>[0]>[0]) => {
      switch (action) {
        case "refresh":
          handleRefresh();
          return;
        case "back":
          handleBack();
          return;
        case "forward":
          handleForward();
          return;
        case "focus-url":
          urlInputRef.current?.focus();
          urlInputRef.current?.select();
          return;
        case "zoom-in":
          handleZoomIn();
          return;
        case "zoom-out":
          handleZoomOut();
          return;
        case "reset-zoom":
          handleResetZoom();
          return;
        case "find":
          handleFind();
          return;
        case "toggle-panel":
          return;
      }
    },
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to preview and desktop menu actions while the view is visible
  useEffect(() => {
    if (!visible) return;
    const unsubscribeAction = subscribePreviewAction((action) => onPreviewAction(action), view);
    // A focused page swallows its own keydowns, so the desktop forwards these
    // shortcuts from the guest as menu actions instead. The guest is in the main window.
    const unsubscribeMenu = (view === window ? window.desktopBridge : undefined)?.onMenuAction(
      (action) => {
        if (action === "preview.focusUrl") onPreviewAction("focus-url");
        if (action === "preview.zoomIn") onPreviewAction("zoom-in");
        if (action === "preview.zoomOut") onPreviewAction("zoom-out");
        if (action === "preview.resetZoom") onPreviewAction("reset-zoom");
        if (action === "preview.find") onPreviewAction("find");
      },
    );
    return () => {
      unsubscribeAction();
      unsubscribeMenu?.();
    };
  }, [visible, view]);

  const designModeVisible =
    designMode.active && Boolean(runtimeTabId && snapshot && !showEmptyState && !isUnreachable);

  const invalidatePendingInspects = () => {
    minValidInspectRequestIdRef.current = inspectRequestIdRef.current + 1;
    lastAppliedInspectRequestIdRef.current = inspectRequestIdRef.current;
    lastInspectClientPointRef.current = null;
    setHoveredDesignState(null);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- invalidates in-flight inspect requests when switching preview tabs
  useEffect(() => {
    if (lastInspectTabIdRef.current === runtimeTabId) return;
    lastInspectTabIdRef.current = runtimeTabId;
    minValidInspectRequestIdRef.current = inspectRequestIdRef.current + 1;
    lastAppliedInspectRequestIdRef.current = inspectRequestIdRef.current;
    lastInspectClientPointRef.current = null;
  }, [runtimeTabId]);

  const handleToggleDesignMode = () => {
    invalidatePendingInspects();
    applyDesignState((current) => ({ ...current, active: !current.active }));
  };

  const handleDesignSelectTool = (tool: DesignModeTool) => {
    if (tool !== "select" && tool !== "ruler") {
      invalidatePendingInspects();
    }
    applyDesignState((current) => ({ ...current, tool }));
  };

  const handleInspectClientPoint = (clientX: number, clientY: number, includeSnap: boolean) => {
    if (!isServerTab) return;
    lastInspectClientPointRef.current = { x: clientX, y: clientY };
    const nextRequestId = inspectRequestIdRef.current + 1;
    inspectRequestIdRef.current = nextRequestId;
    serverSurfaceRef.current?.inspectElement(clientX, clientY, nextRequestId, includeSnap);
  };

  const handleServerInspectElement = (hit: ServerBrowserInspectedHit) => {
    if (
      hit.requestId < minValidInspectRequestIdRef.current ||
      hit.requestId < lastAppliedInspectRequestIdRef.current
    ) {
      return;
    }
    lastAppliedInspectRequestIdRef.current = hit.requestId;
    if (!designModeVisible) {
      setHoveredDesignState(null);
      return;
    }
    if (hit.element || hit.snapX || hit.snapY) {
      setHoveredDesignState({
        tabId: runtimeTabId,
        hit: {
          element: hit.element,
          clientRect: hit.clientRect,
          snapX: hit.snapX,
          snapY: hit.snapY,
        },
      });
    } else {
      setHoveredDesignState(null);
    }
  };

  const attachedPreviewAnnotationIdsKey = useComposerDraftStore(
    (store) =>
      store
        .getComposerDraft(threadRef)
        ?.previewAnnotations.map((entry) => entry.id)
        .join(",") ?? "",
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps ref aligned when reopening the preview panel or switching threads/tabs/pages
  useEffect(() => {
    designModeRef.current = designMode;
  }, [designMode]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- auto-clears Design Mode layers across all scroll views and pages when the main chat sends or removes attached chips
  useEffect(() => {
    const attachedIds = new Set(
      attachedPreviewAnnotationIdsKey.length > 0 ? attachedPreviewAnnotationIdsKey.split(",") : [],
    );
    reconcileDesignAttachments(threadKey, attachedIds, (removedId) => {
      releaseAttachmentUpload(removedId);
      removeImage(threadRef, removedId);
    });
  }, [
    attachedPreviewAnnotationIdsKey,
    reconcileDesignAttachments,
    removeImage,
    threadKey,
    threadRef,
  ]);

  const handleServerFramePainted = (_now: number) => {
    if (!designModeVisible) return;
    if (designMode.tool === "select" && lastInspectClientPointRef.current) {
      const { x, y } = lastInspectClientPointRef.current;
      const nextRequestId = inspectRequestIdRef.current + 1;
      inspectRequestIdRef.current = nextRequestId;
      serverSurfaceRef.current?.inspectElement(x, y, nextRequestId, false);
    }
  };

  const syncDesignLayersToComposer = (nextLayers: ReadonlyArray<DesignModeLayer>) => {
    const sessionKey = designSessionKey;
    const targetThreadRef = threadRef;
    const currentViewKey = designModeViewKey(pageScroll);
    const existingAnnotations =
      useDesignModeStore.getState().bySessionKey[sessionKey]?.annotationsByViewKey ?? {};

    const layersByViewKey = new Map<string, DesignModeLayer[]>();
    for (const layer of nextLayers) {
      const vk = layer.viewKey ?? "0,0";
      const list = layersByViewKey.get(vk);
      if (list) list.push(layer);
      else layersByViewKey.set(vk, [layer]);
    }

    // Remove composer chips for any scroll view that now has zero layers.
    const removedViewKeys: string[] = [];
    for (const [vk, entry] of Object.entries(existingAnnotations)) {
      if ((layersByViewKey.get(vk)?.length ?? 0) === 0) {
        removedViewKeys.push(vk);
        const genKey = `${sessionKey}#${vk}`;
        designSyncGenRef.current.set(genKey, (designSyncGenRef.current.get(genKey) ?? 0) + 1);
        releaseAttachmentUpload(entry.id);
        removePreviewAnnotation(targetThreadRef, entry.id);
        removeImage(targetThreadRef, entry.id);
      }
    }
    if (removedViewKeys.length > 0) {
      setDesignSession(sessionKey, (session) => {
        const nextMap = { ...session.annotationsByViewKey };
        for (const vk of removedViewKeys) delete nextMap[vk];
        return { ...session, annotationsByViewKey: nextMap };
      });
    }

    // Only re-composite and upsert the currently visible scroll view so earlier off-screen screenshots stay intact.
    const activeViewLayers = layersByViewKey.get(currentViewKey);
    if (!activeViewLayers || activeViewLayers.length === 0) {
      return;
    }

    const genKey = `${sessionKey}#${currentViewKey}`;
    const gen = (designSyncGenRef.current.get(genKey) ?? 0) + 1;
    designSyncGenRef.current.set(genKey, gen);

    const existingEntry = existingAnnotations[currentViewKey];
    const annotationId = existingEntry?.id ?? randomUUID();
    if (!existingEntry) {
      setDesignSession(sessionKey, (session) => ({
        ...session,
        annotationsByViewKey: {
          ...session.annotationsByViewKey,
          [currentViewKey]: { id: annotationId, wasAttached: false },
        },
      }));
    }

    const overlaySize = designOverlaySizeRef.current;
    const screenshot = isServerTab
      ? compositeDesignModeScreenshot({
          sourceCanvas: serverSurfaceRef.current?.canvas() ?? null,
          overlayWidth: overlaySize.width,
          overlayHeight: overlaySize.height,
          overlayRect: serverSurfaceBoxRef.current?.getBoundingClientRect() ?? null,
          canvasImageRect: serverSurfaceRef.current?.canvasImageRect() ?? null,
          scrollOffset: pageScroll,
          layers: activeViewLayers,
        })
      : null;

    const annotation = buildDesignModeAnnotationPayload({
      id: annotationId,
      pageUrl: url,
      pageTitle:
        navStatus._tag === "Success" || navStatus._tag === "Loading" ? navStatus.title : null,
      scrollOffset: pageScroll,
      layers: activeViewLayers,
      screenshot,
    });

    void settlePromise(async () => {
      const capture = capturePreviewAnnotationScreenshot(annotation);
      if (designSyncGenRef.current.get(genKey) !== gen) return;
      const finalAnnotation =
        capture.status === "failed" ? { ...annotation, screenshot: null } : annotation;
      if (capture.status === "captured") {
        await readComposerImageBytes(capture.file);
        if (designSyncGenRef.current.get(genKey) !== gen) return;
      }
      // Clear any previous upload entry for this ID before replacing the screenshot bytes.
      releaseAttachmentUpload(annotationId);
      removeImage(targetThreadRef, annotationId);
      addPreviewAnnotation(targetThreadRef, finalAnnotation);
      const screenshotFile = capture.status === "captured" ? capture.file : null;
      if (screenshotFile && finalAnnotation.screenshot) {
        addImage(targetThreadRef, {
          type: "image",
          id: annotationId,
          name: screenshotFile.name,
          mimeType: screenshotFile.type,
          sizeBytes: screenshotFile.size,
          previewUrl: finalAnnotation.screenshot.dataUrl,
          file: screenshotFile,
        });
      }
    });
  };

  const applyDesignState = (transform: (current: DesignModeState) => DesignModeState) => {
    const current = designModeRef.current;
    const next = transform(current);
    if (next === current) return;
    designModeRef.current = next;
    setDesignMode(() => next);
    if (next.layers !== current.layers) {
      syncDesignLayersToComposer(next.layers);
    }
  };

  const handleDesignAddElement = (pin: DesignModeElementPin) => {
    const viewKey = designModeViewKey(pageScroll);
    applyDesignState((current) =>
      commitDesignModeLayers(current, [
        ...current.layers,
        { kind: "element", id: pin.id, viewKey, pin },
      ]),
    );
  };

  const handleDesignAddRegion = (
    region: Extract<DesignModeLayer, { kind: "region" }>["region"],
  ) => {
    const viewKey = designModeViewKey(pageScroll);
    applyDesignState((current) =>
      commitDesignModeLayers(current, [
        ...current.layers,
        { kind: "region", id: region.id, viewKey, region },
      ]),
    );
  };

  const handleDesignAddStroke = (
    stroke: Extract<DesignModeLayer, { kind: "stroke" }>["stroke"],
  ) => {
    const viewKey = designModeViewKey(pageScroll);
    applyDesignState((current) =>
      commitDesignModeLayers(current, [
        ...current.layers,
        { kind: "stroke", id: stroke.id, viewKey, stroke },
      ]),
    );
  };

  const handleDesignAddGuide = (guide: DesignModeGuide) => {
    const viewKey = designModeViewKey(pageScroll);
    applyDesignState((current) =>
      commitDesignModeLayers(current, [
        ...current.layers,
        { kind: "guide", id: guide.id, viewKey, guide },
      ]),
    );
  };

  const handleDesignMoveGuide = (id: string, position: number) => {
    applyDesignState((current) => {
      const changed = current.layers.some(
        (layer) => layer.kind === "guide" && layer.id === id && layer.guide.position !== position,
      );
      if (!changed) return current;
      return commitDesignModeLayers(
        current,
        current.layers.map((layer) =>
          layer.kind === "guide" && layer.id === id
            ? { ...layer, guide: { ...layer.guide, position } }
            : layer,
        ),
      );
    });
  };

  const handleDesignRemoveLayer = (id: string) => {
    applyDesignState((current) => ({
      ...commitDesignModeLayers(
        current,
        current.layers.filter((layer) => layer.id !== id),
      ),
      hoveredItemId: current.hoveredItemId === id ? null : current.hoveredItemId,
    }));
  };

  const handleDesignReorderLayer = (sourceId: string, targetId: string) => {
    applyDesignState((current) => {
      const reordered = reorderDesignModeLayers(current.layers, sourceId, targetId);
      return reordered === current.layers ? current : commitDesignModeLayers(current, reordered);
    });
  };

  const handleDesignUndo = () => {
    applyDesignState(undoDesignModeState);
  };

  const handleDesignRedo = () => {
    applyDesignState(redoDesignModeState);
  };

  const handleDesignClear = () => {
    if (designMode.layers.length === 0) return;
    applyDesignState((current) => ({
      ...commitDesignModeLayers(current, []),
      hoveredItemId: null,
    }));
  };

  const onDesignModeKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (!designModeVisible) return;
    const targetEl = isElementOfAnyWindow(event.target) ? event.target : null;
    if (
      isEditableFocused(event.target) ||
      targetEl?.closest(
        '[role="combobox"], [data-keybinding-capture], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]',
      )
    ) {
      return;
    }
    const ownerDoc = targetEl?.ownerDocument ?? view.document;
    const activeEl = ownerDoc.activeElement;
    const focusInPreview =
      !activeEl ||
      activeEl === ownerDoc.body ||
      activeEl === ownerDoc.documentElement ||
      (isElementOfAnyWindow(activeEl) &&
        (activeEl.closest("[data-preview-view]") !== null ||
          activeEl.closest("[data-browser-surface-overlay]") !== null));
    if (!focusInPreview) return;

    const key = event.key.toLowerCase();
    const isAsciiChar = key.length === 1 && key.charCodeAt(0) < 128;
    const isZ = key === "z" || (event.code === "KeyZ" && !isAsciiChar);
    const isY = key === "y" || (event.code === "KeyY" && !isAsciiChar);
    if ((event.metaKey || event.ctrlKey) && !event.altKey) {
      if ((isZ && event.shiftKey) || (isY && !event.shiftKey)) {
        if (designModeRef.current.tool !== "interact" || designModeRef.current.future.length > 0) {
          event.preventDefault();
          event.stopPropagation();
          handleDesignRedo();
        }
        return;
      }
      if (isZ && !event.shiftKey) {
        if (designModeRef.current.tool !== "interact" || designModeRef.current.past.length > 0) {
          event.preventDefault();
          event.stopPropagation();
          handleDesignUndo();
        }
        return;
      }
      return;
    }
    if (event.altKey) return;
    switch (key) {
      case "v":
        event.preventDefault();
        handleDesignSelectTool("interact");
        return;
      case "e":
        event.preventDefault();
        handleDesignSelectTool("select");
        return;
      case "r":
        event.preventDefault();
        handleDesignSelectTool("range");
        return;
      case "p":
        event.preventDefault();
        handleDesignSelectTool("pen");
        return;
      case "m":
        event.preventDefault();
        handleDesignSelectTool("ruler");
        return;
      case "escape":
        if (find !== null) return;
        event.preventDefault();
        if (cancelDesignDraftRef.current?.()) {
          event.stopPropagation();
          return;
        }
        applyDesignState((current) => ({ ...current, active: false }));
        return;
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for Design Mode shortcuts on the owner window in capture phase while active
  useEffect(() => {
    if (!designModeVisible) return;
    const listener = (event: KeyboardEvent) => onDesignModeKeyDown(event);
    view.addEventListener("keydown", listener, true);
    return () => view.removeEventListener("keydown", listener, true);
  }, [designModeVisible, view]);

  const desktopSlotShown = Boolean(
    runtimeTabId && snapshot && !isServerTab && !showEmptyState && previewBridge,
  );
  const pageUnavailable =
    showEmptyState || isUnreachable || (!isServerTab && !desktopOverlay?.hasWebContents);
  const designModeOverlays = designModeVisible ? (
    <>
      <DesignModeOverlay
        state={designMode}
        pageUrl={url}
        pageTitle={
          navStatus._tag === "Success" || navStatus._tag === "Loading" ? navStatus.title : null
        }
        scrollOffset={pageScroll}
        hoveredElement={hoveredDesignElement}
        cancelDraftRef={cancelDesignDraftRef}
        onInspectClientPoint={isServerTab ? handleInspectClientPoint : undefined}
        onClearHoveredElement={invalidatePendingInspects}
        onAddElementPin={handleDesignAddElement}
        onAddRegion={handleDesignAddRegion}
        onAddStroke={handleDesignAddStroke}
        onAddGuide={handleDesignAddGuide}
        onMoveGuide={handleDesignMoveGuide}
        onRemoveGuide={handleDesignRemoveLayer}
        onHoverItem={(hoveredItemId) =>
          applyDesignState((current) => ({ ...current, hoveredItemId }))
        }
        onSizeChange={(next) => {
          designOverlaySizeRef.current = next;
        }}
      />
      <DesignModeInspector
        state={designMode}
        expanded={designMode.showInspector}
        onToggleExpanded={() =>
          applyDesignState((current) => ({
            ...current,
            showInspector: !current.showInspector,
          }))
        }
        onHoverItem={(hoveredItemId) =>
          applyDesignState((current) => ({ ...current, hoveredItemId }))
        }
        onRemoveLayer={handleDesignRemoveLayer}
        onReorderLayer={handleDesignReorderLayer}
        onClearLayers={handleDesignClear}
      />
    </>
  ) : null;
  const otherPageOverlays = (
    <>
      {runtimeTabId &&
      desktopOverlay &&
      !showEmptyState &&
      !isUnreachable &&
      !activeRecordingTabIds.has(runtimeTabId) ? (
        <AgentBrowserCursor
          tabId={runtimeTabId}
          zoomFactor={layoutZoomFactor}
          controller={controller}
        />
      ) : null}
      {find && canFindInPage && find.tabId === runtimeTabId ? (
        <PreviewFindBar
          key={find.tabId}
          tabId={find.tabId}
          focusRequestId={find.requestId}
          onClose={closeFind}
        />
      ) : null}
    </>
  );

  return (
    <div
      className="flex min-h-0 flex-1 flex-col bg-background"
      data-thread-key={scopedThreadKey(threadRef)}
      data-preview-view
    >
      {pickActive && runtimeTabId && annotationVoice ? (
        <PreviewAnnotationSpeech
          key={annotationVoice.sessionId}
          threadRef={threadRef}
          tabId={runtimeTabId}
          config={annotationVoice}
          keybindings={keybindings}
        />
      ) : null}
      <PreviewChromeRow
        url={url}
        loading={loading || serverStreamPending}
        canGoBack={canGoBack && !serverInputDisabled}
        canGoForward={canGoForward && !serverInputDisabled}
        refreshDisabled={refreshDisabled || serverInputDisabled}
        inputDisabled={serverInputDisabled}
        urlInputRef={urlInputRef}
        onBack={handleBack}
        onForward={handleForward}
        onRefresh={handleRefresh}
        onStopLoading={handleStopLoading}
        onSubmit={(next) => void handleSubmitUrl(next)}
        onOpenInBrowser={tabId && url ? handleOpenInBrowser : undefined}
        onCapture={previewBridge && tabId && !isServerTab ? handleCapture : undefined}
        captureDisabled={recordingRuntimeTabId === null && pageUnavailable}
        recording={recordingRuntimeTabId !== null}
        onPictureInPicture={
          tabId && (isServerTab || previewBridge) ? handlePictureInPicture : undefined
        }
        pictureInPictureDisabled={pageUnavailable}
        onToggleDesignMode={tabId ? handleToggleDesignMode : undefined}
        designModeActive={designMode.active}
        designModeDisabled={!tabId || showEmptyState || isUnreachable}
        onPickElement={previewBridge && tabId && !isServerTab ? handlePickElement : undefined}
        pickActive={pickActive}
        pickDisabled={!pickActive && pageUnavailable}
        pickDisabledReason={
          isUnreachable
            ? gt`Page didn't load. Pick is unavailable until the page renders`
            : undefined
        }
        leadingActions={
          activeProfileId !== browserDefaults.profileId || hasTabInOtherBrowser ? (
            <SharedTooltipTrigger
              render={<Badge variant="outline" className="max-w-28 shrink-0" />}
              label={profileLabel}
            >
              <span className="truncate" dir={textDirection(activeProfileName)}>
                {activeProfileName}
              </span>
              {isElectron && isServerTab ? (
                <EnvironmentMachineIcon aria-hidden kind={environmentMachine} />
              ) : null}
              {profileLocation === null ? null : (
                <span className="sr-only">, {profileLocation}</span>
              )}
            </SharedTooltipTrigger>
          ) : null
        }
        trailingActions={
          moreMenuActions ? (
            <PreviewMoreMenu
              enabled={
                runtimeTabId !== null &&
                (serverOwnsRendering || (desktopOverlay?.hasWebContents ?? false))
              }
              actions={moreMenuActions}
              {...(moveTarget
                ? { move: { label: moveLabel, onMove: () => void handleMoveTab() } }
                : {})}
              profileLabel={profileLabel}
              findShortcutLabel={shortcutLabelForCommand(keybindings, "preview.find", {
                context: { previewFocus: true },
              })}
              zoomFactor={
                serverOwnsRendering ? serverZoomFactor : (desktopOverlay?.zoomFactor ?? 1)
              }
              colorScheme={
                serverOwnsRendering
                  ? (snapshot?.colorScheme ?? "system")
                  : (desktopOverlay?.colorScheme ?? "system")
              }
              deviceToolbarVisible={viewport._tag !== "fill"}
              onToggleDeviceToolbar={handleToggleDeviceToolbar}
              nativePictureInPicture={desktopOverlay?.pictureInPicture ?? false}
            />
          ) : null
        }
      />

      {designModeVisible ? (
        <DesignModeToolbar
          tool={designMode.tool}
          showRulers={designMode.showRulers}
          showInspector={designMode.showInspector}
          penColor={designMode.penColor}
          penWidth={designMode.penWidth}
          canUndo={designMode.past.length > 0}
          canRedo={designMode.future.length > 0}
          itemCount={designMode.layers.length}
          canNativePickElement={Boolean(previewBridge && tabId && !isServerTab)}
          onSelectTool={handleDesignSelectTool}
          onTriggerNativePickElement={
            previewBridge && tabId && !isServerTab ? handlePickElement : undefined
          }
          onToggleRulers={() =>
            applyDesignState((current) => ({ ...current, showRulers: !current.showRulers }))
          }
          onToggleInspector={() =>
            applyDesignState((current) => ({ ...current, showInspector: !current.showInspector }))
          }
          onPenColorChange={(penColor) => applyDesignState((current) => ({ ...current, penColor }))}
          onPenWidthChange={(penWidth) => applyDesignState((current) => ({ ...current, penWidth }))}
          onUndo={handleDesignUndo}
          onRedo={handleDesignRedo}
          onClear={handleDesignClear}
          onClose={() => applyDesignState((current) => ({ ...current, active: false }))}
        />
      ) : null}

      <div ref={serverBodyRef} className="relative min-h-0 flex-1 overflow-hidden">
        {runtimeTabId && snapshot && isServerTab ? (
          <>
            {viewport._tag !== "fill" && !showEmptyState && !isUnreachable ? (
              <div className="absolute inset-x-0 top-0 z-10">
                <BrowserDeviceToolbar
                  setting={viewport}
                  width={serverToolbarWidth}
                  aspectRatio={serverLockedAspectRatio}
                  onAspectRatioChange={setServerAspectRatio}
                  onChange={(setting) =>
                    commitBrowserViewportChange(
                      { threadRef, tabId: snapshot.tabId, runtimeTabId },
                      setting,
                    )
                  }
                />
              </div>
            ) : null}
            <div
              ref={serverSurfaceBoxRef}
              className={cn(
                "absolute inset-x-0 bottom-0",
                (showEmptyState || isUnreachable) && "invisible",
              )}
              style={{ top: viewport._tag !== "fill" ? BROWSER_DEVICE_TOOLBAR_HEIGHT : 0 }}
            >
              <ServerBrowserSurface
                key={runtimeTabId}
                ref={serverSurfaceRef}
                environmentId={threadRef.environmentId}
                threadId={threadRef.threadId}
                tabId={snapshot.tabId}
                pdfUrl={
                  navStatus._tag === "Success"
                    ? previewPdfAssetUrl(url, environmentHttpBaseUrl)
                    : null
                }
                visible={visible}
                onFirstFrame={() => setServerStreamSettledTabId(runtimeTabId)}
                onFramePainted={handleServerFramePainted}
                onNoFrames={() => setServerStreamSettledTabId(runtimeTabId)}
                onControl={(control) =>
                  setServerControlledTabId(control?.controller === "you" ? runtimeTabId : null)
                }
                onScroll={(scroll) =>
                  setPageScrollState({
                    sessionKey: designSessionKey,
                    x: scroll.x,
                    y: scroll.y,
                  })
                }
                onInspectElement={handleServerInspectElement}
                onPopup={(popupTabId) => showPreviewPopup(threadRef, popupTabId, "panel")}
                // Stays connected under the empty state so a URL picked there reaches the page.
                className="absolute inset-0 h-full w-full"
              />
              {designModeOverlays}
            </div>
          </>
        ) : runtimeTabId && snapshot && !showEmptyState ? (
          previewBridge ? (
            <BrowserSurfaceSlot
              key={runtimeTabId}
              tabId={runtimeTabId}
              visible={visible && !isUnreachable}
              className="absolute inset-0 h-full w-full"
            >
              {designModeOverlays}
              {otherPageOverlays}
            </BrowserSurfaceSlot>
          ) : (
            <div className="flex h-full items-center justify-center p-8 text-center">
              <p className="max-w-sm text-sm text-muted-foreground">
                <T>This tab is open in the T3 Code desktop app.</T>
              </p>
            </div>
          )
        ) : null}
        {showEmptyState ? (
          <PreviewEmptyState
            threadRef={threadRef}
            environmentId={threadRef.environmentId}
            configuredUrls={configuredUrls}
            recentEntries={recentHistoryEntries}
            onRemoveRecent={(url) => removeUrlForThread(threadRef, url)}
            openDisabled={serverInputDisabled}
            onOpenUrl={(next) => void handleOpenServerUrl(next)}
          />
        ) : null}
        {snapshot && desktopOverlay ? (
          <ZoomIndicator zoomFactor={desktopOverlay.zoomFactor} />
        ) : null}
        {desktopSlotShown ? null : isServerTab ? (
          otherPageOverlays
        ) : (
          <>
            {designModeOverlays}
            {otherPageOverlays}
          </>
        )}
        {navStatus._tag === "LoadFailed" && navStatus.download ? (
          <div className="absolute inset-0 z-10 bg-background">
            <ServerTabFileNotShown
              threadRef={threadRef}
              tabId={snapshot?.tabId ?? ""}
              url={navStatus.url}
              download={navStatus.download}
            />
          </div>
        ) : navStatus._tag === "LoadFailed" ? (
          <div className="absolute inset-0 z-10 bg-background">
            <PreviewUnreachable
              url={navStatus.url}
              code={navStatus.code}
              description={navStatus.description}
              onReload={handleRefresh}
              {...(moveTarget === "server"
                ? { move: { label: moveLabel, onMove: () => void handleMoveTab() } }
                : {})}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}
