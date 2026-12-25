import { msg } from "gt-react";
import type {
  PreviewAnnotationElementTarget,
  PreviewAnnotationPayload,
  PreviewAnnotationPoint,
  PreviewAnnotationRect,
  PreviewAnnotationRegionTarget,
  PreviewAnnotationScreenshot,
  PreviewAnnotationStrokeTarget,
} from "@t3tools/contracts/ipc";

export type DesignModeTool = "interact" | "select" | "range" | "pen" | "ruler";

export interface DesignModeElementPin {
  readonly id: string;
  readonly label: string;
  readonly rect: PreviewAnnotationRect;
  readonly elementTarget?: PreviewAnnotationElementTarget;
}

export interface DesignModeGuide {
  readonly id: string;
  readonly axis: "horizontal" | "vertical";
  readonly position: number;
}

export type DesignModeLayer =
  | {
      readonly kind: "element";
      readonly id: string;
      readonly viewKey?: string;
      readonly pin: DesignModeElementPin;
    }
  | {
      readonly kind: "region";
      readonly id: string;
      readonly viewKey?: string;
      readonly region: PreviewAnnotationRegionTarget;
    }
  | {
      readonly kind: "stroke";
      readonly id: string;
      readonly viewKey?: string;
      readonly stroke: PreviewAnnotationStrokeTarget;
    }
  | {
      readonly kind: "guide";
      readonly id: string;
      readonly viewKey?: string;
      readonly guide: DesignModeGuide;
    };

export function designModeViewKey(scroll: { readonly x: number; readonly y: number }): string {
  const bx = Math.round(scroll.x / 200) * 200;
  const by = Math.round(scroll.y / 200) * 200;
  return `${bx},${by}`;
}

export interface DesignModeState {
  readonly active: boolean;
  readonly tool: DesignModeTool;
  readonly showRulers: boolean;
  readonly showInspector: boolean;
  readonly penColor: string;
  readonly penWidth: number;
  /** Ordered bottom-to-top; last layer renders on top. */
  readonly layers: ReadonlyArray<DesignModeLayer>;
  readonly past: ReadonlyArray<ReadonlyArray<DesignModeLayer>>;
  readonly future: ReadonlyArray<ReadonlyArray<DesignModeLayer>>;
  readonly hoveredItemId: string | null;
}

const MAX_HISTORY_STEPS = 100;

export const DESIGN_MODE_PEN_COLORS = [
  { id: "red", label: msg("Red"), value: "#ef4444" },
  { id: "amber", label: msg("Amber"), value: "#f59e0b" },
  { id: "emerald", label: msg("Emerald"), value: "#10b981" },
  { id: "blue", label: msg("Blue"), value: "#3b82f6" },
  { id: "violet", label: msg("Violet"), value: "#8b5cf6" },
] as const;

export const DESIGN_MODE_PEN_WIDTHS = [2, 4, 8] as const;

export const DESIGN_MODE_RULER_SIZE = 20;

export function createInitialDesignModeState(): DesignModeState {
  return {
    active: false,
    tool: "select",
    showRulers: true,
    showInspector: false,
    penColor: DESIGN_MODE_PEN_COLORS[0].value,
    penWidth: 4,
    layers: [],
    past: [],
    future: [],
    hoveredItemId: null,
  };
}

export function commitDesignModeLayers(
  state: DesignModeState,
  nextLayers: ReadonlyArray<DesignModeLayer>,
): DesignModeState {
  const nextPast = [...state.past, state.layers].slice(-MAX_HISTORY_STEPS);
  return {
    ...state,
    layers: nextLayers,
    past: nextPast,
    future: [],
  };
}

export function undoDesignModeState(state: DesignModeState): DesignModeState {
  const previous = state.past[state.past.length - 1];
  if (!previous) return state;
  return {
    ...state,
    layers: previous,
    past: state.past.slice(0, -1),
    future: [state.layers, ...state.future].slice(0, MAX_HISTORY_STEPS),
    hoveredItemId: null,
  };
}

export function redoDesignModeState(state: DesignModeState): DesignModeState {
  const next = state.future[0];
  if (!next) return state;
  return {
    ...state,
    layers: next,
    past: [...state.past, state.layers].slice(-MAX_HISTORY_STEPS),
    future: state.future.slice(1),
    hoveredItemId: null,
  };
}

export function reorderDesignModeLayers(
  layers: ReadonlyArray<DesignModeLayer>,
  sourceId: string,
  targetId: string,
): ReadonlyArray<DesignModeLayer> {
  if (sourceId === targetId) return layers;
  const fromIndex = layers.findIndex((layer) => layer.id === sourceId);
  const toIndex = layers.findIndex((layer) => layer.id === targetId);
  if (fromIndex === -1 || toIndex === -1) return layers;
  const next = [...layers];
  const [moved] = next.splice(fromIndex, 1);
  if (!moved) return layers;
  next.splice(toIndex, 0, moved);
  return next;
}

export function normalizeRect(
  start: PreviewAnnotationPoint,
  end: PreviewAnnotationPoint,
): PreviewAnnotationRect {
  const x = Math.round(Math.min(start.x, end.x));
  const y = Math.round(Math.min(start.y, end.y));
  const width = Math.round(Math.abs(end.x - start.x));
  const height = Math.round(Math.abs(end.y - start.y));
  return { x, y, width, height };
}

export function computeStrokeBounds(
  points: ReadonlyArray<PreviewAnnotationPoint>,
): PreviewAnnotationRect {
  if (points.length === 0) return { x: 0, y: 0, width: 0, height: 0 };
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const point of points) {
    if (point.x < minX) minX = point.x;
    if (point.y < minY) minY = point.y;
    if (point.x > maxX) maxX = point.x;
    if (point.y > maxY) maxY = point.y;
  }
  return {
    x: Math.round(minX),
    y: Math.round(minY),
    width: Math.max(1, Math.round(maxX - minX)),
    height: Math.max(1, Math.round(maxY - minY)),
  };
}

export function strokePointsToSvgPath(points: ReadonlyArray<PreviewAnnotationPoint>): string {
  if (points.length === 0) return "";
  const first = points[0];
  if (!first) return "";
  if (points.length === 1) {
    return `M ${first.x} ${first.y} L ${first.x + 0.1} ${first.y + 0.1}`;
  }
  const parts: string[] = [`M ${first.x} ${first.y}`];
  for (let index = 1; index < points.length; index += 1) {
    const point = points[index];
    if (point) parts.push(`L ${point.x} ${point.y}`);
  }
  return parts.join(" ");
}

export type DesignModeSnapEdge = "left" | "right" | "top" | "bottom" | "center";

/**
 * Picks vertical when the pointer is closer to the top/bottom edges of the preview,
 * and horizontal when closer to the left/right edges.
 */
export function inferGuideAxisFromPoint(
  point: PreviewAnnotationPoint,
  size: { readonly width: number; readonly height: number },
): "vertical" | "horizontal" {
  if (!(size.width > 0 && size.height > 0)) return "vertical";
  const distTopBottom = Math.min(point.y, Math.max(0, size.height - point.y));
  const distLeftRight = Math.min(point.x, Math.max(0, size.width - point.x));
  return distTopBottom <= distLeftRight ? "vertical" : "horizontal";
}

export function snapGuidePosition(
  axis: "horizontal" | "vertical",
  rawPosition: number,
  elementRect: PreviewAnnotationRect | null,
  threshold = 8,
): { readonly position: number; readonly snappedEdge: DesignModeSnapEdge | null } {
  if (!elementRect || elementRect.width <= 0 || elementRect.height <= 0) {
    return { position: Math.round(rawPosition), snappedEdge: null };
  }
  const candidates: ReadonlyArray<{
    readonly edge: DesignModeSnapEdge;
    readonly value: number;
  }> =
    axis === "vertical"
      ? [
          { edge: "left", value: elementRect.x },
          { edge: "center", value: Math.round(elementRect.x + elementRect.width / 2) },
          { edge: "right", value: elementRect.x + elementRect.width },
        ]
      : [
          { edge: "top", value: elementRect.y },
          { edge: "center", value: Math.round(elementRect.y + elementRect.height / 2) },
          { edge: "bottom", value: elementRect.y + elementRect.height },
        ];

  let best: {
    readonly edge: DesignModeSnapEdge;
    readonly value: number;
    readonly dist: number;
  } | null = null;
  for (const candidate of candidates) {
    const dist = Math.abs(rawPosition - candidate.value);
    if (dist <= threshold && (!best || dist < best.dist)) {
      best = { edge: candidate.edge, value: candidate.value, dist };
    }
  }
  return best
    ? { position: Math.round(best.value), snappedEdge: best.edge }
    : { position: Math.round(rawPosition), snappedEdge: null };
}

/**
 * Composites the live server-browser canvas (when available) with Design Mode
 * layers in exact stacking order into a PNG data URL.
 */
export function compositeDesignModeScreenshot(params: {
  readonly sourceCanvas: HTMLCanvasElement | null;
  readonly overlayWidth: number;
  readonly overlayHeight: number;
  readonly overlayRect?:
    | {
        readonly left: number;
        readonly top: number;
        readonly width: number;
        readonly height: number;
      }
    | null
    | undefined;
  readonly canvasImageRect?:
    | {
        readonly left: number;
        readonly top: number;
        readonly width: number;
        readonly height: number;
      }
    | null
    | undefined;
  readonly scrollOffset?: { readonly x: number; readonly y: number } | undefined;
  readonly layers: ReadonlyArray<DesignModeLayer>;
}): PreviewAnnotationScreenshot | null {
  const {
    sourceCanvas,
    overlayWidth,
    overlayHeight,
    overlayRect,
    canvasImageRect,
    scrollOffset,
    layers,
  } = params;
  const scrollX = scrollOffset?.x ?? 0;
  const scrollY = scrollOffset?.y ?? 0;
  if (!sourceCanvas || sourceCanvas.width === 0 || sourceCanvas.height === 0) {
    return null;
  }
  const hasMappedRects =
    overlayRect != null &&
    canvasImageRect != null &&
    canvasImageRect.width > 0 &&
    canvasImageRect.height > 0;
  const refWidth = hasMappedRects ? canvasImageRect.width : overlayWidth;
  const refHeight = hasMappedRects ? canvasImageRect.height : overlayHeight;
  if (refWidth <= 0 || refHeight <= 0) {
    return null;
  }
  try {
    const out = sourceCanvas.ownerDocument.createElement("canvas");
    out.width = sourceCanvas.width;
    out.height = sourceCanvas.height;
    const ctx = out.getContext("2d");
    if (!ctx) return null;

    ctx.drawImage(sourceCanvas, 0, 0);

    const offsetX = (hasMappedRects ? canvasImageRect.left - overlayRect.left : 0) + scrollX;
    const offsetY = (hasMappedRects ? canvasImageRect.top - overlayRect.top : 0) + scrollY;
    const scaleX = out.width / refWidth;
    const scaleY = out.height / refHeight;
    const scale = (scaleX + scaleY) / 2;

    let regionIndex = 0;
    let elementIndex = 0;

    for (const layer of layers) {
      if (layer.kind === "region") {
        regionIndex += 1;
        const { rect } = layer.region;
        const x = (rect.x - offsetX) * scaleX;
        const y = (rect.y - offsetY) * scaleY;
        const w = rect.width * scaleX;
        const h = rect.height * scaleY;
        ctx.save();
        ctx.fillStyle = "rgba(59, 130, 246, 0.12)";
        ctx.strokeStyle = "#3b82f6";
        ctx.lineWidth = Math.max(2, 2 * scale);
        ctx.setLineDash([6 * scale, 4 * scale]);
        ctx.fillRect(x, y, w, h);
        ctx.strokeRect(x, y, w, h);
        ctx.setLineDash([]);
        drawNumberBadge(ctx, x + 10 * scale, y + 10 * scale, String(regionIndex), "#3b82f6", scale);
        ctx.restore();
      } else if (layer.kind === "element") {
        elementIndex += 1;
        const { rect } = layer.pin;
        const x = (rect.x - offsetX) * scaleX;
        const y = (rect.y - offsetY) * scaleY;
        const w = rect.width * scaleX;
        const h = rect.height * scaleY;
        ctx.save();
        if (w > 2 && h > 2) {
          ctx.fillStyle = "rgba(139, 92, 246, 0.14)";
          ctx.strokeStyle = "#8b5cf6";
          ctx.lineWidth = Math.max(2, 2 * scale);
          ctx.fillRect(x, y, w, h);
          ctx.strokeRect(x, y, w, h);
        }
        drawNumberBadge(
          ctx,
          x + (w > 2 ? 10 * scale : 0),
          y + (h > 2 ? 10 * scale : 0),
          `E${elementIndex}`,
          "#8b5cf6",
          scale,
        );
        ctx.restore();
      } else if (layer.kind === "stroke") {
        const { stroke } = layer;
        if (stroke.points.length === 0) continue;
        ctx.save();
        ctx.strokeStyle = stroke.color;
        ctx.lineWidth = Math.max(1.5, stroke.width * scale);
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.beginPath();
        stroke.points.forEach((point, idx) => {
          const px = (point.x - offsetX) * scaleX;
          const py = (point.y - offsetY) * scaleY;
          if (idx === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.stroke();
        ctx.restore();
      } else if (layer.kind === "guide") {
        const { guide } = layer;
        ctx.save();
        ctx.strokeStyle = "#f43f5e";
        ctx.lineWidth = Math.max(1, 1.5 * scale);
        ctx.beginPath();
        if (guide.axis === "horizontal") {
          const y = (guide.position - offsetY) * scaleY;
          ctx.moveTo(0, y);
          ctx.lineTo(out.width, y);
        } else {
          const x = (guide.position - offsetX) * scaleX;
          ctx.moveTo(x, 0);
          ctx.lineTo(x, out.height);
        }
        ctx.stroke();
        ctx.restore();
      }
    }

    const dataUrl = out.toDataURL("image/png");
    return {
      dataUrl,
      width: out.width,
      height: out.height,
      cropRect: { x: 0, y: 0, width: Math.round(refWidth), height: Math.round(refHeight) },
    };
  } catch {
    return null;
  }
}

function drawNumberBadge(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  label: string,
  color: string,
  scale: number,
) {
  const radius = Math.max(10, 10 * scale);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.font = `600 ${Math.round(10 * scale)}px system-ui, -apple-system, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(label, x, y + 0.5 * scale);
}

export function buildDesignModeAnnotationPayload(params: {
  readonly id: string;
  readonly pageUrl: string;
  readonly pageTitle: string | null;
  readonly scrollOffset?: { readonly x: number; readonly y: number } | undefined;
  readonly layers: ReadonlyArray<DesignModeLayer>;
  readonly screenshot: PreviewAnnotationScreenshot | null;
}): PreviewAnnotationPayload {
  const { id, pageUrl, pageTitle, scrollOffset, layers, screenshot } = params;
  const now = new Date().toISOString();

  const elements: PreviewAnnotationElementTarget[] = [];
  const regions: PreviewAnnotationRegionTarget[] = [];
  const strokes: PreviewAnnotationStrokeTarget[] = [];
  const regionLines: string[] = [];
  const guideLines: string[] = [];

  for (const layer of layers) {
    if (layer.kind === "element") {
      const { pin } = layer;
      elements.push(
        pin.elementTarget
          ? pin.elementTarget
          : {
              id: pin.id,
              rect: pin.rect,
              element: {
                pageUrl,
                pageTitle,
                tagName: "target",
                selector: null,
                htmlPreview: `${pin.label} (${pin.rect.x}, ${pin.rect.y})`,
                componentName: null,
                source: null,
                stack: [],
                styles: "",
                pickedAt: now,
              },
            },
      );
    } else if (layer.kind === "region") {
      regions.push(layer.region);
      const { rect } = layer.region;
      regionLines.push(
        `R#${regions.length}: ${rect.width}x${rect.height}px @ (${rect.x},${rect.y})`,
      );
    } else if (layer.kind === "stroke") {
      strokes.push(layer.stroke);
    } else if (layer.kind === "guide") {
      const index = guideLines.length + 1;
      guideLines.push(
        layer.guide.axis === "horizontal"
          ? `H#${index}: y=${layer.guide.position}px`
          : `V#${index}: x=${layer.guide.position}px`,
      );
    }
  }

  const summaryParts: string[] = [];
  const countParts: string[] = [];
  if (elements.length > 0) {
    countParts.push(`${elements.length} ${elements.length === 1 ? "element" : "elements"}`);
  }
  if (regions.length > 0) {
    countParts.push(`${regions.length} ${regions.length === 1 ? "region" : "regions"}`);
  }
  if (strokes.length > 0) {
    countParts.push(`${strokes.length} ${strokes.length === 1 ? "drawing" : "drawings"}`);
  }
  if (guideLines.length > 0) {
    countParts.push(`${guideLines.length} ${guideLines.length === 1 ? "guide" : "guides"}`);
  }
  if (countParts.length > 0) {
    const contextTags: string[] = [];
    try {
      const pathname = new URL(pageUrl).pathname;
      if (pathname && pathname !== "/") {
        contextTags.push(pathname.length > 24 ? `${pathname.slice(0, 24)}…` : pathname);
      }
    } catch {
      // Ignore non-URL strings.
    }
    if (scrollOffset && (scrollOffset.y > 0 || scrollOffset.x > 0)) {
      contextTags.push(`y=${scrollOffset.y}px`);
    }
    const prefix = contextTags.length > 0 ? `Design (${contextTags.join(", ")})` : "Design";
    summaryParts.push(`${prefix} · ${countParts.join(", ")}`);
  }
  if (regionLines.length > 0) summaryParts.push(regionLines.join("\n"));
  if (guideLines.length > 0) summaryParts.push(guideLines.join("\n"));

  return {
    id,
    pageUrl,
    pageTitle,
    comment: summaryParts.join("\n\n"),
    elements,
    regions,
    strokes,
    styleChanges: [],
    screenshot,
    createdAt: now,
  };
}
