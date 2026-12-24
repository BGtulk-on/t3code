import {
  Crosshair,
  Grid2x2,
  Hand,
  PanelRight,
  PenTool,
  Redo2,
  Ruler,
  SquareDashedMousePointer,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { useGT, useMessages } from "gt-react";

import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { cn, isMacPlatform } from "~/lib/utils";

import {
  DESIGN_MODE_PEN_COLORS,
  DESIGN_MODE_PEN_WIDTHS,
  type DesignModeTool,
} from "./designModeState";

interface Props {
  readonly tool: DesignModeTool;
  readonly showRulers: boolean;
  readonly showInspector: boolean;
  readonly penColor: string;
  readonly penWidth: number;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly itemCount: number;
  readonly canNativePickElement: boolean;
  readonly onSelectTool: (tool: DesignModeTool) => void;
  readonly onTriggerNativePickElement?: (() => void) | undefined;
  readonly onToggleRulers: () => void;
  readonly onToggleInspector: () => void;
  readonly onPenColorChange: (color: string) => void;
  readonly onPenWidthChange: (width: number) => void;
  readonly onUndo: () => void;
  readonly onRedo: () => void;
  readonly onClear: () => void;
  readonly onClose: () => void;
}

export function DesignModeToolbar({
  tool,
  showRulers,
  showInspector,
  penColor,
  penWidth,
  canUndo,
  canRedo,
  itemCount,
  canNativePickElement,
  onSelectTool,
  onTriggerNativePickElement,
  onToggleRulers,
  onToggleInspector,
  onPenColorChange,
  onPenWidthChange,
  onUndo,
  onRedo,
  onClear,
  onClose,
}: Props) {
  const gt = useGT();
  const m = useMessages();
  const isMac = typeof navigator !== "undefined" && isMacPlatform(navigator.platform);

  const tools: ReadonlyArray<{
    readonly id: DesignModeTool;
    readonly label: string;
    readonly shortcut: string;
    readonly icon: typeof Hand;
  }> = [
    { id: "interact", label: gt`Interact with page`, shortcut: "V", icon: Hand },
    { id: "select", label: gt`Select element`, shortcut: "E", icon: Crosshair },
    { id: "range", label: gt`Custom range select`, shortcut: "R", icon: SquareDashedMousePointer },
    { id: "pen", label: gt`Draw`, shortcut: "P", icon: PenTool },
    { id: "ruler", label: gt`Alignment guides`, shortcut: "M", icon: Ruler },
  ];

  return (
    <div
      className="flex h-9 min-h-9 shrink-0 items-center justify-between gap-2 border-b border-border/60 bg-muted/40 px-2"
      data-design-mode-toolbar
      role="toolbar"
      aria-label={gt`Design Mode tools`}
    >
      <div className="flex min-w-0 items-center gap-1 overflow-x-auto">
        <div
          className="flex items-center gap-0.5 rounded-md border border-border/60 bg-background/80 p-0.5"
          role="group"
          aria-label={gt`Drawing and inspection tools`}
        >
          {tools.map((entry) => {
            const Icon = entry.icon;
            const active = tool === entry.id;
            return (
              <SharedTooltipTrigger
                key={entry.id}
                render={
                  <Button
                    type="button"
                    size="icon-xs"
                    variant={active ? "secondary" : "ghost"}
                    aria-label={entry.label}
                    aria-pressed={active ? "true" : "false"}
                    onClick={() => onSelectTool(entry.id)}
                  />
                }
                label={`${entry.label} (${entry.shortcut})`}
              >
                <Icon className={cn(active && "text-primary")} />
              </SharedTooltipTrigger>
            );
          })}
        </div>

        {tool === "select" && canNativePickElement && onTriggerNativePickElement ? (
          <Button type="button" size="xs" variant="outline" onClick={onTriggerNativePickElement}>
            {gt`DOM Pick`}
          </Button>
        ) : null}

        {tool === "pen" ? (
          <div
            className="flex items-center gap-1.5 border-l border-border/60 pl-2"
            role="group"
            aria-label={gt`Pen options`}
          >
            <div className="flex items-center gap-1">
              {DESIGN_MODE_PEN_COLORS.map((swatch) => {
                const selected = penColor === swatch.value;
                return (
                  <button
                    key={swatch.id}
                    type="button"
                    aria-label={m(swatch.label)}
                    aria-pressed={selected}
                    onClick={() => onPenColorChange(swatch.value)}
                    className={cn(
                      "size-4 rounded-full border transition-transform hover:scale-110",
                      selected
                        ? "border-foreground ring-2 ring-ring/50"
                        : "border-background/80 opacity-85",
                    )}
                    style={{ backgroundColor: swatch.value }}
                  />
                );
              })}
            </div>
            <div className="flex items-center gap-0.5 border-l border-border/60 pl-1.5">
              {DESIGN_MODE_PEN_WIDTHS.map((width) => {
                const selected = penWidth === width;
                return (
                  <Button
                    key={width}
                    type="button"
                    size="icon-xs"
                    variant={selected ? "secondary" : "ghost"}
                    aria-label={`${width}px`}
                    aria-pressed={selected ? "true" : "false"}
                    onClick={() => onPenWidthChange(width)}
                  >
                    <span
                      className="rounded-full bg-current"
                      style={{ width: width + 2, height: width + 2 }}
                    />
                  </Button>
                );
              })}
            </div>
          </div>
        ) : null}
      </div>

      <div className="flex shrink-0 items-center gap-0.5">
        <SharedTooltipTrigger
          render={
            <Button
              type="button"
              size="icon-xs"
              variant={showRulers ? "secondary" : "ghost"}
              aria-label={gt`Toggle pixel rulers`}
              aria-pressed={showRulers ? "true" : "false"}
              onClick={onToggleRulers}
            />
          }
          label={showRulers ? gt`Hide pixel rulers` : gt`Show pixel rulers`}
        >
          <Grid2x2 className={cn(showRulers && "text-primary")} />
        </SharedTooltipTrigger>

        <SharedTooltipTrigger
          render={
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={gt`Undo last action`}
              disabled={!canUndo}
              onClick={onUndo}
            />
          }
          label={isMac ? gt`Undo (⌘Z)` : gt`Undo (Ctrl+Z)`}
        >
          <Undo2 />
        </SharedTooltipTrigger>

        <SharedTooltipTrigger
          render={
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={gt`Redo last action`}
              disabled={!canRedo}
              onClick={onRedo}
            />
          }
          label={isMac ? gt`Redo (⇧⌘Z)` : gt`Redo (Ctrl+Y)`}
        >
          <Redo2 />
        </SharedTooltipTrigger>

        <SharedTooltipTrigger
          render={
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={gt`Clear all annotations`}
              disabled={itemCount === 0}
              onClick={onClear}
            />
          }
          label={gt`Clear all`}
        >
          <Trash2 />
        </SharedTooltipTrigger>

        <SharedTooltipTrigger
          render={
            <Button
              type="button"
              size="icon-xs"
              variant={showInspector ? "secondary" : "ghost"}
              aria-label={showInspector ? gt`Hide inspector` : gt`Show inspector`}
              aria-pressed={showInspector ? "true" : "false"}
              onClick={onToggleInspector}
            />
          }
          label={showInspector ? gt`Hide inspector` : gt`Show inspector`}
        >
          <PanelRight className={cn(showInspector && "text-primary")} />
        </SharedTooltipTrigger>

        <SharedTooltipTrigger
          render={
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={gt`Exit Design Mode`}
              onClick={onClose}
            />
          }
          label={gt`Exit Design Mode`}
        >
          <X />
        </SharedTooltipTrigger>
      </div>
    </div>
  );
}
