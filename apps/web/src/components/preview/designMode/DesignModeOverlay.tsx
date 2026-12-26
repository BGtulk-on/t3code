import type { PreviewStreamInspectedElement } from "@t3tools/client-runtime/preview/server-browser-stream";
import type {
  PreviewAnnotationPoint,
  PreviewAnnotationRect,
  PreviewAnnotationRegionTarget,
  PreviewAnnotationStrokeTarget,
} from "@t3tools/contracts/ipc";
import { type PointerEvent, useEffectEvent, useLayoutEffect, useRef, useState } from "react";

import { observeResize } from "~/lib/observeResize";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { cn, randomUUID } from "~/lib/utils";

import {
  computeStrokeBounds,
  DESIGN_MODE_RULER_SIZE,
  inferGuideAxisFromPoint,
  normalizeRect,
  snapGuidePosition,
  strokePointsToSvgPath,
  type DesignModeElementPin,
  type DesignModeGuide,
  type DesignModeSnapEdge,
  type DesignModeState,
} from "./designModeState";

export interface DesignModeSnapCandidate {
  readonly edge: DesignModeSnapEdge;
  readonly clientRect: PreviewAnnotationRect;
}

export interface DesignModeHoveredElement {
  readonly element: PreviewStreamInspectedElement | null;
  readonly clientRect: PreviewAnnotationRect | null;
  readonly snapX: DesignModeSnapCandidate | null;
  readonly snapY: DesignModeSnapCandidate | null;
}

interface Props {
  readonly state: DesignModeState;
  readonly pageUrl: string;
  readonly pageTitle: string | null;
  readonly scrollOffset: { readonly x: number; readonly y: number };
  readonly hoveredElement: DesignModeHoveredElement | null;
  readonly cancelDraftRef?: { current: (() => boolean) | null } | undefined;
  readonly onInspectClientPoint?:
    | ((clientX: number, clientY: number, includeSnap: boolean) => void)
    | undefined;
  readonly onClearHoveredElement?: (() => void) | undefined;
  readonly onAddElementPin: (pin: DesignModeElementPin) => void;
  readonly onAddRegion: (region: PreviewAnnotationRegionTarget) => void;
  readonly onAddStroke: (stroke: PreviewAnnotationStrokeTarget) => void;
  readonly onAddGuide: (guide: DesignModeGuide) => void;
  readonly onMoveGuide: (id: string, position: number) => void;
  readonly onRemoveGuide: (id: string) => void;
  readonly onHoverItem: (id: string | null) => void;
  readonly onSizeChange?: (size: { readonly width: number; readonly height: number }) => void;
}

type DraftGesture =
  | {
      readonly kind: "range";
      readonly start: PreviewAnnotationPoint;
      readonly current: PreviewAnnotationPoint;
    }
  | {
      readonly kind: "pen";
      readonly points: PreviewAnnotationPoint[];
    }
  | {
      readonly kind: "guide";
      readonly existingId: string | null;
      readonly axis: "horizontal" | "vertical";
      readonly position: number;
      readonly snappedEdge: DesignModeSnapEdge | null;
    };

const MIN_DRAG_PX = 6;
const RULER_STEP_MINOR = 10;
const RULER_STEP_MAJOR = 50;

export function DesignModeOverlay({
  state,
  pageUrl,
  pageTitle,
  scrollOffset,
  hoveredElement,
  cancelDraftRef,
  onInspectClientPoint,
  onClearHoveredElement,
  onAddElementPin,
  onAddRegion,
  onAddStroke,
  onAddGuide,
  onMoveGuide,
  onRemoveGuide,
  onHoverItem,
  onSizeChange,
}: Props) {
  const view = useOwnerWindow();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const lastInspectAtRef = useRef(0);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [overlayOrigin, setOverlayOrigin] = useState({ left: 0, top: 0 });
  const [cursor, setCursor] = useState<PreviewAnnotationPoint | null>(null);
  const [shiftHeld, setShiftHeld] = useState(false);
  const [draft, setDraft] = useState<DraftGesture | null>(null);

  const notifySizeChange = useEffectEvent(
    (next: { readonly width: number; readonly height: number }) => {
      onSizeChange?.(next);
    },
  );

  const cancelActiveDraft = useEffectEvent(() => {
    if (draft === null) return false;
    setDraft(null);
    return true;
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- exposes draft cancellation to parent Escape key handler
  useLayoutEffect(() => {
    if (!cancelDraftRef) return;
    cancelDraftRef.current = cancelActiveDraft;
    return () => {
      if (cancelDraftRef.current === cancelActiveDraft) {
        cancelDraftRef.current = null;
      }
    };
  }, [cancelDraftRef]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the overlay container and observes resize/scroll events from the DOM
  useLayoutEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const sync = () => {
      const rect = element.getBoundingClientRect();
      const nextWidth = Math.round(rect.width);
      const nextHeight = Math.round(rect.height);
      const nextLeft = Math.round(rect.left);
      const nextTop = Math.round(rect.top);
      setSize((prev) =>
        prev.width === nextWidth && prev.height === nextHeight
          ? prev
          : { width: nextWidth, height: nextHeight },
      );
      setOverlayOrigin((prev) =>
        prev.left === nextLeft && prev.top === nextTop ? prev : { left: nextLeft, top: nextTop },
      );
      notifySizeChange({ width: nextWidth, height: nextHeight });
    };
    sync();
    const stopResize = observeResize([element], sync);
    view.addEventListener("resize", sync);
    view.addEventListener("scroll", sync, true);
    return () => {
      stopResize();
      view.removeEventListener("resize", sync);
      view.removeEventListener("scroll", sync, true);
    };
  }, [view]);

  const toOverlayRect = (clientRect: PreviewAnnotationRect): PreviewAnnotationRect => ({
    x: Math.round(clientRect.x - overlayOrigin.left),
    y: Math.round(clientRect.y - overlayOrigin.top),
    width: Math.round(clientRect.width),
    height: Math.round(clientRect.height),
  });

  const hoveredOverlayRect =
    hoveredElement && hoveredElement.clientRect ? toOverlayRect(hoveredElement.clientRect) : null;
  const snapXOverlayRect = hoveredElement?.snapX
    ? toOverlayRect(hoveredElement.snapX.clientRect)
    : null;
  const snapYOverlayRect = hoveredElement?.snapY
    ? toOverlayRect(hoveredElement.snapY.clientRect)
    : null;

  const snapForAxis = (
    axis: "horizontal" | "vertical",
    rawPos: number,
  ): {
    readonly position: number;
    readonly snappedEdge: DesignModeSnapEdge | null;
    readonly snappedRect: PreviewAnnotationRect | null;
  } => {
    const targetRect = axis === "vertical" ? snapXOverlayRect : snapYOverlayRect;
    const candidateRect = targetRect ?? hoveredOverlayRect;
    const snapped = snapGuidePosition(axis, rawPos, candidateRect, 14);
    return {
      position: snapped.position,
      snappedEdge: snapped.snappedEdge,
      snappedRect: snapped.snappedEdge ? candidateRect : null,
    };
  };

  const toLocalPoint = (event: PointerEvent<HTMLDivElement>): PreviewAnnotationPoint => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    const nextLeft = Math.round(rect.left);
    const nextTop = Math.round(rect.top);
    if (nextLeft !== overlayOrigin.left || nextTop !== overlayOrigin.top) {
      setOverlayOrigin({ left: nextLeft, top: nextTop });
    }
    return {
      x: Math.max(0, Math.min(rect.width, Math.round(event.clientX - rect.left))),
      y: Math.max(0, Math.min(rect.height, Math.round(event.clientY - rect.top))),
    };
  };

  const interactive = state.tool !== "interact";

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!interactive || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    containerRef.current?.focus({ preventScroll: true });
    const point = toLocalPoint(event);
    setCursor(point);

    if (state.tool === "select") {
      if (hoveredElement?.element && hoveredElement.clientRect) {
        const freshContainerRect = containerRef.current?.getBoundingClientRect();
        const originLeft = freshContainerRect
          ? Math.round(freshContainerRect.left)
          : overlayOrigin.left;
        const originTop = freshContainerRect
          ? Math.round(freshContainerRect.top)
          : overlayOrigin.top;
        const pinRect: PreviewAnnotationRect = {
          x: Math.round(hoveredElement.clientRect.x - originLeft) + scrollOffset.x,
          y: Math.round(hoveredElement.clientRect.y - originTop) + scrollOffset.y,
          width: Math.round(hoveredElement.clientRect.width),
          height: Math.round(hoveredElement.clientRect.height),
        };
        const el = hoveredElement.element;
        const pinId = randomUUID();
        onAddElementPin({
          id: pinId,
          label: el.componentName ? `${el.tagName} ${el.componentName}` : el.tagName,
          rect: pinRect,
          elementTarget: {
            id: pinId,
            rect: el.rect,
            element: {
              pageUrl,
              pageTitle,
              tagName: el.tagName,
              selector: el.selector,
              htmlPreview: el.htmlPreview,
              componentName: el.componentName,
              source: el.source
                ? {
                    fileName: el.source.fileName,
                    lineNumber: el.source.lineNumber,
                    columnNumber: el.source.columnNumber,
                    functionName: el.componentName,
                  }
                : null,
              stack: [],
              styles: el.styles,
              pickedAt: new Date().toISOString(),
            },
          },
        });
        return;
      }
      const nextIndex = state.layers.filter((layer) => layer.kind === "element").length + 1;
      onAddElementPin({
        id: randomUUID(),
        label: `E${nextIndex}`,
        rect: { x: point.x + scrollOffset.x, y: point.y + scrollOffset.y, width: 0, height: 0 },
      });
      return;
    }

    if (state.tool === "ruler") {
      const inferredAxis = inferGuideAxisFromPoint(point, size);
      const axis = event.shiftKey
        ? inferredAxis === "vertical"
          ? "horizontal"
          : "vertical"
        : inferredAxis;
      const rawPos = axis === "horizontal" ? point.y : point.x;
      const snapped = snapForAxis(axis, rawPos);
      event.currentTarget.setPointerCapture(event.pointerId);
      setDraft({
        kind: "guide",
        existingId: null,
        axis,
        position: snapped.position,
        snappedEdge: snapped.snappedEdge,
      });
      return;
    }

    event.currentTarget.setPointerCapture(event.pointerId);

    if (state.tool === "range") {
      setDraft({ kind: "range", start: point, current: point });
    } else if (state.tool === "pen") {
      setDraft({ kind: "pen", points: [point] });
    }
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const point = toLocalPoint(event);
    setCursor(point);
    if (shiftHeld !== event.shiftKey) setShiftHeld(event.shiftKey);
    const isSnapTool = state.tool === "ruler" || draft?.kind === "guide";
    const shouldInspectDom =
      onInspectClientPoint && ((state.tool === "select" && !draft) || isSnapTool);
    if (shouldInspectDom) {
      if (event.timeStamp - lastInspectAtRef.current >= 40) {
        lastInspectAtRef.current = event.timeStamp;
        onInspectClientPoint(event.clientX, event.clientY, isSnapTool);
      }
    }
    if (!draft) return;

    if (draft.kind === "range") {
      setDraft({ ...draft, current: point });
    } else if (draft.kind === "pen") {
      const last = draft.points[draft.points.length - 1];
      if (!last || Math.hypot(point.x - last.x, point.y - last.y) >= 2) {
        setDraft({ kind: "pen", points: [...draft.points, point] });
      }
    } else if (draft.kind === "guide") {
      const rawPos = draft.axis === "horizontal" ? point.y : point.x;
      const snapped = snapForAxis(draft.axis, rawPos);
      setDraft({
        ...draft,
        position: snapped.position,
        snappedEdge: snapped.snappedEdge,
      });
    }
  };

  const handlePointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (!draft) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    if (draft.kind === "range") {
      const rect = normalizeRect(draft.start, draft.current);
      if (rect.width >= MIN_DRAG_PX && rect.height >= MIN_DRAG_PX) {
        onAddRegion({
          id: randomUUID(),
          rect: {
            x: rect.x + scrollOffset.x,
            y: rect.y + scrollOffset.y,
            width: rect.width,
            height: rect.height,
          },
        });
      }
    } else if (draft.kind === "pen") {
      if (draft.points.length >= 2) {
        const docPoints = draft.points.map((pt) => ({
          x: pt.x + scrollOffset.x,
          y: pt.y + scrollOffset.y,
        }));
        onAddStroke({
          id: randomUUID(),
          color: state.penColor,
          width: state.penWidth,
          points: docPoints,
          bounds: computeStrokeBounds(docPoints),
        });
      }
    } else if (draft.kind === "guide") {
      const scrollAxis = draft.axis === "horizontal" ? scrollOffset.y : scrollOffset.x;
      if (draft.position <= DESIGN_MODE_RULER_SIZE) {
        if (draft.existingId) onRemoveGuide(draft.existingId);
      } else if (draft.existingId) {
        onMoveGuide(draft.existingId, draft.position + scrollAxis);
      } else {
        onAddGuide({
          id: randomUUID(),
          axis: draft.axis,
          position: draft.position + scrollAxis,
        });
      }
    }
    setDraft(null);
  };

  const startGuideDrag = (
    event: PointerEvent<HTMLDivElement>,
    axis: "horizontal" | "vertical",
    existingId: string | null,
  ) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    containerRef.current?.focus({ preventScroll: true });
    const point = toLocalPoint(event);
    setCursor(point);
    containerRef.current?.setPointerCapture(event.pointerId);
    const rawPos = axis === "horizontal" ? point.y : point.x;
    const snapped = snapForAxis(axis, rawPos);
    setDraft({
      kind: "guide",
      existingId,
      axis,
      position: snapped.position,
      snappedEdge: snapped.snappedEdge,
    });
  };

  const inferredHoverAxis = cursor ? inferGuideAxisFromPoint(cursor, size) : "vertical";
  const activePreviewGuideAxis = shiftHeld
    ? inferredHoverAxis === "vertical"
      ? "horizontal"
      : "vertical"
    : inferredHoverAxis;

  const cursorClass =
    draft?.kind === "guide"
      ? draft.axis === "horizontal"
        ? "pointer-events-auto cursor-row-resize"
        : "pointer-events-auto cursor-col-resize"
      : state.tool === "interact"
        ? "pointer-events-none"
        : state.tool === "ruler"
          ? activePreviewGuideAxis === "horizontal"
            ? "pointer-events-auto cursor-row-resize"
            : "pointer-events-auto cursor-col-resize"
          : state.tool === "pen" || state.tool === "range"
            ? "pointer-events-auto cursor-crosshair"
            : "pointer-events-auto cursor-pointer";

  const horizontalTicks: number[] = [];
  if (state.showRulers && size.width > 0) {
    for (let x = 0; x <= size.width; x += RULER_STEP_MINOR) {
      horizontalTicks.push(x);
    }
  }
  const verticalTicks: number[] = [];
  if (state.showRulers && size.height > 0) {
    for (let y = 0; y <= size.height; y += RULER_STEP_MINOR) {
      verticalTicks.push(y);
    }
  }

  const draftRangeRect = draft?.kind === "range" ? normalizeRect(draft.start, draft.current) : null;
  const draftGuide = draft?.kind === "guide" ? draft : null;
  const hoverGuideSnap =
    state.tool === "ruler" && cursor && !draftGuide
      ? snapForAxis(
          activePreviewGuideAxis,
          activePreviewGuideAxis === "horizontal" ? cursor.y : cursor.x,
        )
      : null;
  const activeSnapOutlineRect = draftGuide?.snappedEdge
    ? ((draftGuide.axis === "vertical" ? snapXOverlayRect : snapYOverlayRect) ?? hoveredOverlayRect)
    : (hoverGuideSnap?.snappedRect ?? null);

  const nearestParallelDelta = (
    axis: "horizontal" | "vertical",
    position: number,
    excludeId: string | null,
  ): { readonly target: number; readonly delta: number } | null => {
    let best: { readonly target: number; readonly delta: number } | null = null;
    for (const layer of state.layers) {
      if (layer.kind !== "guide" || layer.guide.axis !== axis || layer.id === excludeId) continue;
      const delta = Math.abs(layer.guide.position - position);
      if (delta === 0) continue;
      if (!best || delta < best.delta) {
        best = { target: layer.guide.position, delta };
      }
    }
    return best;
  };
  const draftGuideNearest = draftGuide
    ? nearestParallelDelta(draftGuide.axis, draftGuide.position, draftGuide.existingId)
    : null;

  const guides = state.layers
    .filter((layer): layer is Extract<typeof layer, { kind: "guide" }> => layer.kind === "guide")
    .map((layer) => layer.guide);
  const strokes = state.layers
    .filter((layer): layer is Extract<typeof layer, { kind: "stroke" }> => layer.kind === "stroke")
    .map((layer) => layer.stroke);
  const regions = state.layers
    .filter((layer): layer is Extract<typeof layer, { kind: "region" }> => layer.kind === "region")
    .map((layer) => layer.region);
  const elements = state.layers
    .filter(
      (layer): layer is Extract<typeof layer, { kind: "element" }> => layer.kind === "element",
    )
    .map((layer) => layer.pin);

  const zIndexById = new Map<string, number>();
  state.layers.forEach((layer, idx) => {
    zIndexById.set(layer.id, idx + 1);
  });

  return (
    <div
      ref={containerRef}
      tabIndex={-1}
      className={cn(
        "absolute inset-0 z-40 select-none overflow-hidden outline-none",
        (interactive || draft !== null) && "touch-none",
        cursorClass,
      )}
      data-design-mode-overlay
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={() => setDraft(null)}
      onPointerLeave={() => {
        setCursor(null);
        setShiftHeld(false);
        onClearHoveredElement?.();
      }}
    >
      {/* Interactive Figma/Gui-style pixel rulers & draggable alignment guides */}
      {state.showRulers ? (
        <>
          {/* Draggable top horizontal ruler */}
          <div
            className="pointer-events-auto absolute inset-x-0 top-0 z-30 cursor-row-resize border-b border-border bg-background/95 shadow-2xs"
            style={{ height: DESIGN_MODE_RULER_SIZE }}
            onPointerDown={(event) => startGuideDrag(event, "horizontal", null)}
          >
            <svg className="pointer-events-none h-full w-full">
              {horizontalTicks.map((x) => {
                const isMajor = x % RULER_STEP_MAJOR === 0;
                const isHundred = x % 100 === 0;
                return (
                  <g key={x}>
                    <line
                      x1={x}
                      y1={isHundred ? 2 : isMajor ? 8 : 13}
                      x2={x}
                      y2={DESIGN_MODE_RULER_SIZE}
                      stroke="currentColor"
                      className={isMajor ? "text-foreground/75" : "text-muted-foreground/55"}
                      strokeWidth={1}
                    />
                    {isHundred && x > 0 ? (
                      <text x={x + 2} y={10} className="fill-foreground font-mono text-4xs">
                        {x}
                      </text>
                    ) : null}
                  </g>
                );
              })}
              {cursor ? (
                <line
                  x1={cursor.x}
                  y1={0}
                  x2={cursor.x}
                  y2={DESIGN_MODE_RULER_SIZE}
                  stroke="currentColor"
                  className="text-destructive"
                  strokeWidth={1.5}
                />
              ) : null}
            </svg>
          </div>

          {/* Draggable left vertical ruler */}
          <div
            className="pointer-events-auto absolute inset-y-0 left-0 z-30 cursor-col-resize border-r border-border bg-background/95 shadow-2xs"
            style={{ width: DESIGN_MODE_RULER_SIZE, top: DESIGN_MODE_RULER_SIZE }}
            onPointerDown={(event) => startGuideDrag(event, "vertical", null)}
          >
            <svg className="pointer-events-none h-full w-full">
              {verticalTicks.map((y) => {
                const adjustedY = y - DESIGN_MODE_RULER_SIZE;
                if (adjustedY < 0) return null;
                const isMajor = y % RULER_STEP_MAJOR === 0;
                const isHundred = y % 100 === 0;
                return (
                  <g key={y}>
                    <line
                      x1={isHundred ? 2 : isMajor ? 8 : 13}
                      y1={adjustedY}
                      x2={DESIGN_MODE_RULER_SIZE}
                      y2={adjustedY}
                      stroke="currentColor"
                      className={isMajor ? "text-foreground/75" : "text-muted-foreground/55"}
                      strokeWidth={1}
                    />
                    {isHundred && y > 0 ? (
                      <text x={2} y={adjustedY + 9} className="fill-foreground font-mono text-4xs">
                        {y}
                      </text>
                    ) : null}
                  </g>
                );
              })}
              {cursor && cursor.y >= DESIGN_MODE_RULER_SIZE ? (
                <line
                  x1={0}
                  y1={cursor.y - DESIGN_MODE_RULER_SIZE}
                  x2={DESIGN_MODE_RULER_SIZE}
                  y2={cursor.y - DESIGN_MODE_RULER_SIZE}
                  stroke="currentColor"
                  className="text-destructive"
                  strokeWidth={1.5}
                />
              ) : null}
            </svg>
          </div>

          {/* Corner badge */}
          <div
            className="pointer-events-none absolute top-0 left-0 z-30 flex items-center justify-center border-r border-b border-border bg-background font-mono text-4xs font-medium text-foreground"
            style={{ width: DESIGN_MODE_RULER_SIZE, height: DESIGN_MODE_RULER_SIZE }}
            aria-hidden
          >
            px
          </div>

          {/* Placed alignment guides (draggable to reposition, snap to elements, double-click or drag to ruler to remove) */}
          {guides.map((guide) => {
            const isDraggingThis = draftGuide?.existingId === guide.id;
            const scrollAxis = guide.axis === "horizontal" ? scrollOffset.y : scrollOffset.x;
            const pos = isDraggingThis ? draftGuide.position : guide.position - scrollAxis;
            const snappedEdge = isDraggingThis ? draftGuide.snappedEdge : null;
            const highlighted = state.hoveredItemId === guide.id || isDraggingThis;
            return guide.axis === "horizontal" ? (
              <div
                key={guide.id}
                onPointerDown={(event) => startGuideDrag(event, "horizontal", guide.id)}
                onDoubleClick={(event) => {
                  event.stopPropagation();
                  onRemoveGuide(guide.id);
                }}
                onPointerEnter={() => onHoverItem(guide.id)}
                onPointerLeave={() => onHoverItem(null)}
                className="pointer-events-auto absolute inset-x-0 z-20 -translate-y-1/2 cursor-row-resize py-1.5"
                style={{ top: pos }}
              >
                <div
                  className={cn(
                    "h-px w-full bg-destructive/85 transition-colors",
                    highlighted && "h-0.5 bg-destructive",
                  )}
                />
                {highlighted ? (
                  <span className="pointer-events-none absolute top-2 left-6 rounded bg-destructive px-1.5 py-0.5 font-mono text-4xs font-semibold text-white shadow-xs">
                    Y {pos}px{snappedEdge ? <> · {snappedEdge}</> : null}
                  </span>
                ) : null}
              </div>
            ) : (
              <div
                key={guide.id}
                onPointerDown={(event) => startGuideDrag(event, "vertical", guide.id)}
                onDoubleClick={(event) => {
                  event.stopPropagation();
                  onRemoveGuide(guide.id);
                }}
                onPointerEnter={() => onHoverItem(guide.id)}
                onPointerLeave={() => onHoverItem(null)}
                className="pointer-events-auto absolute inset-y-0 z-20 -translate-x-1/2 cursor-col-resize px-1.5"
                style={{ left: pos }}
              >
                <div
                  className={cn(
                    "h-full w-px bg-destructive/85 transition-colors",
                    highlighted && "w-0.5 bg-destructive",
                  )}
                />
                {highlighted ? (
                  <span className="pointer-events-none absolute top-6 left-2 rounded bg-destructive px-1.5 py-0.5 font-mono text-4xs font-semibold text-white shadow-xs">
                    X {pos}px{snappedEdge ? <> · {snappedEdge}</> : null}
                  </span>
                ) : null}
              </div>
            );
          })}

          {/* New guide being dragged out of the ruler or placed with ruler tool */}
          {draftGuide && draftGuide.existingId === null ? (
            draftGuide.axis === "horizontal" ? (
              <div
                className="pointer-events-none absolute inset-x-0 z-20 border-t-2 border-destructive"
                style={{ top: draftGuide.position }}
              >
                <span className="absolute top-1.5 left-6 rounded bg-destructive px-1.5 py-0.5 font-mono text-4xs font-semibold text-white shadow-xs">
                  Y {draftGuide.position}px
                  {draftGuide.snappedEdge ? <> · {draftGuide.snappedEdge}</> : null}
                </span>
              </div>
            ) : (
              <div
                className="pointer-events-none absolute inset-y-0 z-20 border-l-2 border-destructive"
                style={{ left: draftGuide.position }}
              >
                <span className="absolute top-6 left-1.5 rounded bg-destructive px-1.5 py-0.5 font-mono text-4xs font-semibold text-white shadow-xs">
                  X {draftGuide.position}px
                  {draftGuide.snappedEdge ? <> · {draftGuide.snappedEdge}</> : null}
                </span>
              </div>
            )
          ) : null}

          {/* Snapped element outline when placing or dragging a guide */}
          {activeSnapOutlineRect ? (
            <div
              className="pointer-events-none absolute z-20 rounded-xs border-2 border-info bg-info/12"
              style={{
                left: activeSnapOutlineRect.x,
                top: activeSnapOutlineRect.y,
                width: activeSnapOutlineRect.width,
                height: activeSnapOutlineRect.height,
              }}
            />
          ) : null}

          {/* Distance badge between dragged guide and nearest parallel guide */}
          {draftGuide && draftGuideNearest ? (
            draftGuide.axis === "horizontal" ? (
              <div
                className="pointer-events-none absolute left-1/2 z-20 -translate-x-1/2 border-l border-dashed border-destructive/80"
                style={{
                  top: Math.min(draftGuide.position, draftGuideNearest.target),
                  height: draftGuideNearest.delta,
                }}
              >
                <span className="absolute top-1/2 left-1.5 -translate-y-1/2 rounded bg-destructive px-1 py-0.5 font-mono text-4xs font-semibold text-white shadow-xs">
                  {draftGuideNearest.delta}px
                </span>
              </div>
            ) : (
              <div
                className="pointer-events-none absolute top-1/2 z-20 -translate-y-1/2 border-t border-dashed border-destructive/80"
                style={{
                  left: Math.min(draftGuide.position, draftGuideNearest.target),
                  width: draftGuideNearest.delta,
                }}
              >
                <span className="absolute top-1.5 left-1/2 -translate-x-1/2 rounded bg-destructive px-1 py-0.5 font-mono text-4xs font-semibold text-white shadow-xs">
                  {draftGuideNearest.delta}px
                </span>
              </div>
            )
          ) : null}

          {/* Live snapping preview guide line when Ruler tool is active */}
          {hoverGuideSnap && cursor ? (
            activePreviewGuideAxis === "horizontal" ? (
              <div
                className="pointer-events-none absolute inset-x-0 z-20 border-t border-dashed border-destructive/80"
                style={{ top: hoverGuideSnap.position }}
              >
                <span className="absolute top-1.5 left-6 rounded bg-popover px-1.5 py-0.5 font-mono text-4xs font-medium text-popover-foreground shadow-xs ring-1 ring-border">
                  Y {hoverGuideSnap.position}px
                  {hoverGuideSnap.snappedEdge ? <> · {hoverGuideSnap.snappedEdge}</> : null}
                </span>
              </div>
            ) : (
              <div
                className="pointer-events-none absolute inset-y-0 z-20 border-l border-dashed border-destructive/80"
                style={{ left: hoverGuideSnap.position }}
              >
                <span className="absolute top-6 left-1.5 rounded bg-popover px-1.5 py-0.5 font-mono text-4xs font-medium text-popover-foreground shadow-xs ring-1 ring-border">
                  X {hoverGuideSnap.position}px
                  {hoverGuideSnap.snappedEdge ? <> · {hoverGuideSnap.snappedEdge}</> : null}
                </span>
              </div>
            )
          ) : null}
        </>
      ) : null}

      {/* Isolated annotation layer stack below guides (z-20) and rulers (z-30) */}
      <div className="pointer-events-none absolute inset-0 z-10 isolate overflow-hidden">
        {/* Scroll-anchored document-space layer container */}
        <div
          className="pointer-events-none absolute inset-0"
          style={{ transform: `translate(${-scrollOffset.x}px, ${-scrollOffset.y}px)` }}
        >
          {/* SVG layer for saved pen strokes */}
          <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-visible">
            {strokes.map((stroke) => {
              const highlighted = state.hoveredItemId === stroke.id;
              return (
                <path
                  key={stroke.id}
                  d={strokePointsToSvgPath(stroke.points)}
                  fill="none"
                  stroke={stroke.color}
                  strokeWidth={highlighted ? stroke.width + 2 : stroke.width}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  opacity={highlighted ? 1 : 0.92}
                />
              );
            })}
          </svg>

          {/* Saved custom range selections */}
          {regions.map((region, index) => {
            const highlighted = state.hoveredItemId === region.id;
            return (
              <div
                key={region.id}
                onPointerEnter={() => onHoverItem(region.id)}
                onPointerLeave={() => onHoverItem(null)}
                className={cn(
                  "pointer-events-none absolute rounded-xs border-2 border-dashed border-info bg-info/10 transition-colors",
                  highlighted && "border-solid bg-info/20",
                )}
                style={{
                  left: region.rect.x,
                  top: region.rect.y,
                  width: region.rect.width,
                  height: region.rect.height,
                  zIndex: zIndexById.get(region.id),
                }}
              >
                <span className="absolute -top-2.5 -left-2.5 flex size-5 items-center justify-center rounded-full bg-info font-mono text-3xs font-semibold text-white shadow-xs">
                  {index + 1}
                </span>
                <span className="absolute right-1 bottom-1 rounded bg-info/90 px-1 py-0.5 font-mono text-4xs font-medium text-white">
                  {region.rect.width} × {region.rect.height}
                </span>
              </div>
            );
          })}

          {/* Saved element pins */}
          {elements.map((pin, index) => {
            const highlighted = state.hoveredItemId === pin.id;
            const hasBox = pin.rect.width > 2 && pin.rect.height > 2;
            return hasBox ? (
              <div
                key={pin.id}
                className={cn(
                  "pointer-events-none absolute rounded-xs border-2 border-primary bg-primary/12",
                  highlighted && "bg-primary/25",
                )}
                style={{
                  left: pin.rect.x,
                  top: pin.rect.y,
                  width: pin.rect.width,
                  height: pin.rect.height,
                  zIndex: zIndexById.get(pin.id),
                }}
              >
                <span className="absolute -top-2.5 -left-2.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 font-mono text-3xs font-semibold text-primary-foreground shadow-xs">
                  E{index + 1}
                </span>
              </div>
            ) : (
              <div
                key={pin.id}
                className={cn(
                  "pointer-events-none absolute -translate-x-1/2 -translate-y-1/2",
                  highlighted && "scale-115",
                )}
                style={{ left: pin.rect.x, top: pin.rect.y, zIndex: zIndexById.get(pin.id) }}
              >
                <span className="flex h-5 min-w-5 items-center justify-center rounded-full border border-background/80 bg-primary px-1 font-mono text-3xs font-semibold text-primary-foreground shadow-sm">
                  E{index + 1}
                </span>
              </div>
            );
          })}
        </div>

        {/* Viewport-space live draft pen stroke */}
        {draft?.kind === "pen" ? (
          <svg className="pointer-events-none absolute inset-0 h-full w-full">
            <path
              d={strokePointsToSvgPath(draft.points)}
              fill="none"
              stroke={state.penColor}
              strokeWidth={state.penWidth}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        ) : null}

        {/* Live drag range selection */}
        {draftRangeRect ? (
          <div
            className="pointer-events-none absolute rounded-xs border-2 border-dashed border-info bg-info/15"
            style={{
              left: draftRangeRect.x,
              top: draftRangeRect.y,
              width: draftRangeRect.width,
              height: draftRangeRect.height,
            }}
          >
            <span className="absolute right-1 bottom-1 rounded bg-info px-1 py-0.5 font-mono text-4xs font-medium text-white">
              {draftRangeRect.width} × {draftRangeRect.height}
            </span>
          </div>
        ) : null}

        {/* Live hovered DOM element highlight (usegui-style) */}
        {state.tool === "select" && hoveredElement?.element && hoveredOverlayRect ? (
          <div
            className="pointer-events-none absolute rounded-xs border-2 border-info bg-info/10"
            style={{
              left: hoveredOverlayRect.x,
              top: hoveredOverlayRect.y,
              width: hoveredOverlayRect.width,
              height: hoveredOverlayRect.height,
            }}
          >
            <div
              className={cn(
                "absolute left-0 flex items-center gap-1.5 rounded bg-info px-1.5 py-0.5 font-mono text-3xs whitespace-nowrap text-white shadow-sm",
                hoveredOverlayRect.y >= 26 ? "-top-6" : "top-1",
              )}
            >
              <span className="font-semibold">{hoveredElement.element.tagName}</span>
              {hoveredElement.element.componentName ? (
                <span className="opacity-95">{hoveredElement.element.componentName}</span>
              ) : null}
              <span className="opacity-85">
                {hoveredElement.element.rect.width} × {hoveredElement.element.rect.height}
              </span>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
