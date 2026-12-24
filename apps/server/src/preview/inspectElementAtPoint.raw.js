// oxlint-disable-next-line no-unused-vars -- Chrome evaluates this function in the page.
function inspectElementAtPoint(x, y, includeSnap) {
  let snapX = null;
  let snapY = null;

  if (includeSnap === true) {
    const SNAP_THRESHOLD = 14;
    const vw = window.innerWidth || 0;
    const vh = window.innerHeight || 0;
    let bestDistX = SNAP_THRESHOLD + 1;
    let bestDistY = SNAP_THRESHOLD + 1;

    try {
      const nodes = document.querySelectorAll(
        "h1,h2,h3,h4,h5,h6,p,a,button,input,textarea,select,img,svg,section,article,header,footer,nav,main,aside,form,ul,ol,li,div,span,label,table,figure",
      );
      const limit = Math.min(nodes.length, 1500);
      for (let i = 0; i < limit; i += 1) {
        const node = nodes[i];
        if (!node || node === document.body || node === document.documentElement) continue;
        const r = node.getBoundingClientRect();
        if (!(r.width >= 4 && r.height >= 4)) continue;
        if (r.right < 0 || r.left > vw || r.bottom < 0 || r.top > vh) continue;
        // Skip full-viewport wrapper divs that match the entire screen width & height.
        if (r.width >= vw - 2 && r.height >= vh - 2) continue;

        const left = Math.round(r.left);
        const right = Math.round(r.right);
        const centerX = Math.round(r.left + r.width / 2);
        const top = Math.round(r.top);
        const bottom = Math.round(r.bottom);
        const centerY = Math.round(r.top + r.height / 2);

        const xCandidates = [
          ["left", left],
          ["center", centerX],
          ["right", right],
        ];
        for (let j = 0; j < xCandidates.length; j += 1) {
          const dist = Math.abs(x - xCandidates[j][1]);
          if (dist < bestDistX) {
            bestDistX = dist;
            snapX = {
              edge: xCandidates[j][0],
              value: xCandidates[j][1],
              rect: { x: left, y: top, width: Math.round(r.width), height: Math.round(r.height) },
            };
          }
        }

        const yCandidates = [
          ["top", top],
          ["center", centerY],
          ["bottom", bottom],
        ];
        for (let j = 0; j < yCandidates.length; j += 1) {
          const dist = Math.abs(y - yCandidates[j][1]);
          if (dist < bestDistY) {
            bestDistY = dist;
            snapY = {
              edge: yCandidates[j][0],
              value: yCandidates[j][1],
              rect: { x: left, y: top, width: Math.round(r.width), height: Math.round(r.height) },
            };
          }
        }
      }
    } catch {
      // Ignore DOM scan failures.
    }
  }

  let element = document.elementFromPoint(x, y);
  while (element && element.shadowRoot) {
    const inner = element.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === element) break;
    element = inner;
  }
  if (!element || element === document.documentElement) {
    return { element: null, snapX, snapY };
  }

  const rect = element.getBoundingClientRect();
  if (!(rect.width > 0 && rect.height > 0)) {
    return { element: null, snapX, snapY };
  }

  const tagName = element.tagName.toLowerCase();

  let componentName = null;
  let source = null;
  try {
    const keys = Object.keys(element);
    let fiberKey = null;
    for (let i = 0; i < keys.length; i += 1) {
      const key = keys[i];
      if (key.startsWith("__reactFiber$") || key.startsWith("__reactInternalInstance$")) {
        fiberKey = key;
        break;
      }
    }
    let fiber = fiberKey ? element[fiberKey] : null;
    let steps = 0;
    const ignored = {
      Fragment: true,
      Suspense: true,
      StrictMode: true,
      Profiler: true,
      Provider: true,
      Consumer: true,
      Context: true,
    };
    while (fiber && steps < 40) {
      steps += 1;
      const type = fiber.type;
      if (type && typeof type !== "string") {
        const name =
          type.displayName ||
          type.name ||
          (type.render && (type.render.displayName || type.render.name)) ||
          (type.type && (type.type.displayName || type.type.name)) ||
          null;
        if (
          typeof name === "string" &&
          name.length > 1 &&
          !name.startsWith("_") &&
          !ignored[name] &&
          !componentName
        ) {
          componentName = name;
        }
      }
      if (!source && fiber._debugSource && typeof fiber._debugSource.fileName === "string") {
        source = {
          fileName: fiber._debugSource.fileName,
          lineNumber:
            typeof fiber._debugSource.lineNumber === "number"
              ? fiber._debugSource.lineNumber
              : null,
          columnNumber:
            typeof fiber._debugSource.columnNumber === "number"
              ? fiber._debugSource.columnNumber
              : null,
        };
      }
      if (componentName && source) break;
      fiber = fiber.return;
    }
  } catch {
    // Ignore cross-realm or inaccessible fiber properties.
  }

  let selector = tagName;
  if (element.id) {
    selector = `#${element.id}`;
  } else if (typeof element.className === "string" && element.className.trim().length > 0) {
    const classes = element.className
      .trim()
      .split(/\s+/)
      .filter((c) => c.length > 0 && !c.includes(":") && !c.includes("["))
      .slice(0, 2);
    if (classes.length > 0) {
      selector = `${tagName}.${classes.join(".")}`;
    }
  }

  let htmlPreview = "";
  try {
    const outer = element.outerHTML || "";
    htmlPreview = outer.length > 240 ? `${outer.slice(0, 240)}...` : outer;
  } catch {
    htmlPreview = `<${tagName}>`;
  }

  let styles = "";
  try {
    const computed = window.getComputedStyle(element);
    const props = [
      "display",
      "position",
      "padding",
      "margin",
      "font-size",
      "color",
      "background-color",
      "border-radius",
    ];
    const parts = [];
    for (let i = 0; i < props.length; i += 1) {
      const prop = props[i];
      const val = computed.getPropertyValue(prop);
      if (val && val !== "none" && val !== "0px" && val !== "rgba(0, 0, 0, 0)") {
        parts.push(`${prop}: ${val}`);
      }
    }
    styles = parts.join("; ");
  } catch {
    styles = "";
  }

  return {
    element: {
      tagName,
      componentName,
      selector,
      htmlPreview,
      styles,
      source,
      rect: {
        x: Math.round(rect.left),
        y: Math.round(rect.top),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      },
    },
    snapX,
    snapY,
  };
}
