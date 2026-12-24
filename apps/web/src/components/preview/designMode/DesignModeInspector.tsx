import {
  ChevronDown,
  ChevronUp,
  Crosshair,
  GripVertical,
  Layers,
  PenTool,
  Ruler,
  SquareDashedMousePointer,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { T, useGT } from "gt-react";

import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

import type { DesignModeLayer, DesignModeState } from "./designModeState";

interface Props {
  readonly state: DesignModeState;
  readonly expanded: boolean;
  readonly onToggleExpanded: () => void;
  readonly onHoverItem: (id: string | null) => void;
  readonly onRemoveLayer: (id: string) => void;
  readonly onReorderLayer: (sourceId: string, targetId: string) => void;
  readonly onClearLayers: () => void;
}

export function DesignModeInspector({
  state,
  expanded,
  onToggleExpanded,
  onHoverItem,
  onRemoveLayer,
  onReorderLayer,
  onClearLayers,
}: Props) {
  const gt = useGT();
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);

  const totalCount = state.layers.length;
  // Display top-most layer first (Figma/Photoshop convention).
  const displayLayers = [...state.layers].reverse();

  const countLabel = totalCount === 1 ? gt`1 layer` : gt`${totalCount} layers`;

  const renderLayerIcon = (layer: DesignModeLayer) => {
    switch (layer.kind) {
      case "element":
        return <Crosshair className="size-3.5 shrink-0 text-primary" />;
      case "region":
        return <SquareDashedMousePointer className="size-3.5 shrink-0 text-info" />;
      case "stroke":
        return <PenTool className="size-3.5 shrink-0" style={{ color: layer.stroke.color }} />;
      case "guide":
        return <Ruler className="size-3.5 shrink-0 text-destructive" />;
    }
  };

  const renderLayerTitle = (layer: DesignModeLayer, indexWithinKind: number) => {
    switch (layer.kind) {
      case "element":
        return (
          layer.pin.elementTarget?.element.componentName ??
          layer.pin.elementTarget?.element.tagName ??
          `E${indexWithinKind}`
        );
      case "region":
        return `${gt`Range`} #${indexWithinKind}`;
      case "stroke":
        return `${gt`Pen stroke`} #${indexWithinKind}`;
      case "guide":
        return `${layer.guide.axis === "horizontal" ? gt`Horizontal guide` : gt`Vertical guide`} #${indexWithinKind}`;
    }
  };

  const renderLayerSubtitle = (layer: DesignModeLayer) => {
    switch (layer.kind) {
      case "element":
        return layer.pin.rect.width > 0
          ? gt`${layer.pin.rect.width} × ${layer.pin.rect.height}px`
          : `${layer.pin.rect.x}, ${layer.pin.rect.y}`;
      case "region":
        return gt`${layer.region.rect.width} × ${layer.region.rect.height}px`;
      case "stroke":
        return gt`${layer.stroke.bounds.width} × ${layer.stroke.bounds.height}px · ${layer.stroke.width}px`;
      case "guide":
        return layer.guide.axis === "horizontal"
          ? gt`Y ${layer.guide.position}px`
          : gt`X ${layer.guide.position}px`;
    }
  };

  // Precompute 1-based ordinal per kind in bottom-to-top creation order.
  const ordinalById = new Map<string, number>();
  const kindCounts: Record<DesignModeLayer["kind"], number> = {
    element: 0,
    region: 0,
    stroke: 0,
    guide: 0,
  };
  for (const layer of state.layers) {
    kindCounts[layer.kind] += 1;
    ordinalById.set(layer.id, kindCounts[layer.kind]);
  }

  return (
    <div
      className="pointer-events-auto absolute right-3 bottom-3 z-40"
      data-design-mode-inspector
      onPointerDown={(event) => event.stopPropagation()}
      onPointerMove={(event) => event.stopPropagation()}
      onPointerUp={(event) => event.stopPropagation()}
    >
      {expanded ? (
        <aside
          className="flex max-h-80 w-64 flex-col overflow-hidden rounded-lg border border-border bg-popover shadow-lg ring-1 ring-foreground/15"
          aria-label={gt`Layers`}
        >
          <div className="flex w-full items-center justify-between gap-1 border-b border-border/60 px-2 py-1.5">
            <button
              type="button"
              onClick={onToggleExpanded}
              className="flex min-w-0 flex-1 items-center gap-1.5 rounded px-1 py-0.5 text-left text-xs font-medium text-popover-foreground transition-colors hover:bg-muted/60"
              aria-expanded="true"
            >
              <Layers className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate">{countLabel}</span>
              <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
            </button>
            {totalCount > 0 ? (
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label={gt`Clear all layers`}
                  onClick={onClearLayers}
                >
                  <Trash2 />
                </Button>
              </div>
            ) : null}
          </div>

          <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-1.5">
            {totalCount === 0 ? (
              <div className="px-3 py-5 text-center">
                <p className="text-xs font-medium text-foreground">
                  <T>No layers yet</T>
                </p>
                <p className="mt-1 text-2xs leading-relaxed text-muted-foreground">
                  <T>Select an element, drag a range, draw, or pull a ruler guide.</T>
                </p>
              </div>
            ) : (
              displayLayers.map((layer) => {
                const ordinal = ordinalById.get(layer.id) ?? 1;
                const isDragging = draggingId === layer.id;
                const isDropTarget = dragOverId === layer.id && draggingId !== layer.id;
                return (
                  <div
                    key={layer.id}
                    draggable
                    onDragStart={(event) => {
                      setDraggingId(layer.id);
                      event.dataTransfer.effectAllowed = "move";
                      event.dataTransfer.setData("text/plain", layer.id);
                    }}
                    onDragOver={(event) => {
                      event.preventDefault();
                      event.dataTransfer.dropEffect = "move";
                      if (dragOverId !== layer.id) setDragOverId(layer.id);
                    }}
                    onDragLeave={() => {
                      if (dragOverId === layer.id) setDragOverId(null);
                    }}
                    onDrop={(event) => {
                      event.preventDefault();
                      const sourceId = draggingId || event.dataTransfer.getData("text/plain");
                      if (sourceId && sourceId !== layer.id) {
                        onReorderLayer(sourceId, layer.id);
                      }
                      setDraggingId(null);
                      setDragOverId(null);
                    }}
                    onDragEnd={() => {
                      setDraggingId(null);
                      setDragOverId(null);
                    }}
                    onPointerEnter={() => onHoverItem(layer.id)}
                    onPointerLeave={() => onHoverItem(null)}
                    className={cn(
                      "group flex cursor-grab items-center justify-between gap-1.5 rounded-md border border-transparent px-1.5 py-1.5 text-xs transition-colors hover:border-border/60 hover:bg-muted/50 active:cursor-grabbing",
                      state.hoveredItemId === layer.id && "border-border/60 bg-muted/60",
                      isDragging && "opacity-40",
                      isDropTarget && "border-t-2 border-t-primary bg-muted/40",
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      <GripVertical className="size-3 shrink-0 text-muted-foreground/50 group-hover:text-muted-foreground" />
                      {renderLayerIcon(layer)}
                      <div className="min-w-0">
                        <div className="truncate font-medium text-foreground">
                          {renderLayerTitle(layer, ordinal)}
                        </div>
                        <div className="truncate font-mono text-3xs text-muted-foreground">
                          {renderLayerSubtitle(layer)}
                        </div>
                      </div>
                    </div>
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      aria-label={gt`Delete layer`}
                      onClick={() => onRemoveLayer(layer.id)}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                );
              })
            )}
          </div>
        </aside>
      ) : (
        <div className="flex items-center overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-lg ring-1 ring-foreground/20">
          <button
            type="button"
            onClick={onToggleExpanded}
            aria-expanded="false"
            aria-label={countLabel}
            className="flex items-center gap-2 px-3 py-1.5 text-xs font-medium transition-colors hover:bg-card"
          >
            <Layers className="size-3.5 text-muted-foreground" />
            <span>{countLabel}</span>
            <ChevronUp className="size-3.5 text-muted-foreground" />
          </button>
          {totalCount > 0 ? (
            <button
              type="button"
              onClick={onClearLayers}
              aria-label={gt`Clear all layers`}
              className="flex items-center justify-center border-l border-border px-2 py-1.5 text-muted-foreground transition-colors hover:bg-card hover:text-destructive"
            >
              <Trash2 className="size-3.5" />
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
}
