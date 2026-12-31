import type { MessageId } from "@t3tools/contracts/baseSchemas";

interface PendingSentMessageOrigin {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly expiresAt: number;
}

const ORIGIN_TTL_MS = 2_500;
const MIN_FLIGHT_DISTANCE_PX = 8;
const MIN_FLIGHT_DURATION_MS = 300;
const MAX_FLIGHT_DURATION_MS = 440;
const FLIGHT_EASING = "cubic-bezier(0.22, 1, 0.36, 1)";

const pendingOrigins = new Map<MessageId, PendingSentMessageOrigin>();

function pruneExpiredOrigins(now: number): void {
  for (const [id, entry] of pendingOrigins) {
    if (entry.expiresAt <= now) {
      pendingOrigins.delete(id);
    }
  }
}

export function readActiveComposerEditorRect(): DOMRect | null {
  if (typeof document === "undefined") return null;
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const activeStack = active?.closest<HTMLElement>('[data-chat-composer-stack="true"]');
  const scopedEditor =
    active?.closest<HTMLElement>('[data-testid="composer-editor"]') ??
    activeStack?.querySelector<HTMLElement>('[data-testid="composer-editor"]') ??
    activeStack;
  if (scopedEditor) {
    const rect = scopedEditor.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) return rect;
  }
  for (const editor of document.querySelectorAll<HTMLElement>('[data-testid="composer-editor"]')) {
    const rect = editor.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) return rect;
  }
  return null;
}

export function recordSentMessageOrigin(messageId: MessageId, rect: DOMRect | null): void {
  const now = performance.now();
  pruneExpiredOrigins(now);
  if (!rect || rect.width <= 0 || rect.height <= 0) return;
  pendingOrigins.set(messageId, {
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
    expiresAt: now + ORIGIN_TTL_MS,
  });
}

export function consumeSentMessageOrigin(messageId: MessageId): PendingSentMessageOrigin | null {
  const entry = pendingOrigins.get(messageId);
  if (!entry) return null;
  pendingOrigins.delete(messageId);
  return performance.now() <= entry.expiresAt ? entry : null;
}

export function animateSentMessageFromOrigin(
  bubbleEl: HTMLElement,
  origin: PendingSentMessageOrigin,
): () => void {
  const doc = bubbleEl.ownerDocument;
  const view = doc.defaultView;
  if (!view || view.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
    return () => {};
  }

  let cancelled = false;
  let frameId: number | null = null;
  let clone: HTMLElement | null = null;
  let animation: Animation | null = null;

  const restore = () => {
    bubbleEl.style.visibility = "";
    clone?.remove();
    clone = null;
    animation = null;
  };

  bubbleEl.style.visibility = "hidden";

  frameId = view.requestAnimationFrame(() => {
    frameId = null;
    if (cancelled || !bubbleEl.isConnected) {
      restore();
      return;
    }

    const targetRect = bubbleEl.getBoundingClientRect();
    if (
      targetRect.width <= 0 ||
      targetRect.height <= 0 ||
      targetRect.bottom < 0 ||
      targetRect.top > view.innerHeight
    ) {
      restore();
      return;
    }

    const dx = origin.left - targetRect.left;
    const dy = origin.top - targetRect.top;
    const distance = Math.hypot(dx, dy);
    if (distance < MIN_FLIGHT_DISTANCE_PX) {
      restore();
      return;
    }

    const floating = bubbleEl.cloneNode(true);
    if (!(floating instanceof HTMLElement) || typeof floating.animate !== "function") {
      restore();
      return;
    }

    floating.removeAttribute("id");
    for (const node of floating.querySelectorAll("[id]")) {
      node.removeAttribute("id");
    }
    floating.setAttribute("aria-hidden", "true");
    floating.style.position = "fixed";
    floating.style.left = `${targetRect.left}px`;
    floating.style.top = `${targetRect.top}px`;
    floating.style.width = `${targetRect.width}px`;
    floating.style.height = `${targetRect.height}px`;
    floating.style.margin = "0";
    floating.style.boxSizing = "border-box";
    floating.style.zIndex = "60";
    floating.style.pointerEvents = "none";
    floating.style.visibility = "visible";
    floating.style.transformOrigin = "top left";
    floating.style.willChange = "transform, opacity";

    doc.body.appendChild(floating);
    clone = floating;

    const duration = Math.min(
      MAX_FLIGHT_DURATION_MS,
      Math.max(MIN_FLIGHT_DURATION_MS, Math.round(280 + distance * 0.14)),
    );

    animation = floating.animate(
      [
        {
          transform: `translate3d(${dx}px, ${dy}px, 0) scale(0.95)`,
          opacity: 0.72,
          boxShadow: "0 12px 28px -8px rgb(0 0 0 / 0.28)",
        },
        {
          opacity: 1,
          boxShadow: "0 10px 24px -10px rgb(0 0 0 / 0.18)",
          offset: 0.65,
        },
        {
          transform: "translate3d(0, 0, 0) scale(1)",
          opacity: 1,
          boxShadow: "0 0 0 0 rgb(0 0 0 / 0)",
        },
      ],
      {
        duration,
        easing: FLIGHT_EASING,
        fill: "forwards",
      },
    );

    void animation.finished.then(
      () => {
        if (!cancelled) restore();
      },
      () => {
        if (!cancelled) restore();
      },
    );
  });

  return () => {
    cancelled = true;
    if (frameId !== null) {
      view.cancelAnimationFrame(frameId);
      frameId = null;
    }
    animation?.cancel();
    restore();
  };
}
