import { defineContentScript } from "wxt/utils/define-content-script";
import { MAX_SELECTION_LENGTH, selectionToMarkdown } from "../lib/capture";
import { t } from "../lib/i18n";
import { FOLIO_ORIGIN, selectionButtonEnabled, watchSelectionButton } from "../lib/selection-button";

function editable(node: EventTarget | null) {
  const element = node instanceof Element ? node : node instanceof Node ? node.parentElement : null;
  return element?.closest("input, textarea, [contenteditable]:not([contenteditable=false])")
    || (element instanceof HTMLElement && element.isContentEditable);
}

export function shouldShowButton(selection: Selection | null, target: EventTarget | null): selection is Selection {
  return !!selection && selection.rangeCount > 0 && !selection.isCollapsed
    && !editable(target) && !editable(document.activeElement)
    && !editable(selection.anchorNode) && !editable(selection.focusNode)
    && /\S\s*\S/u.test(selection.toString());
}

export function selectionRect(range: Range, backward: boolean) {
  const visible = (rect: DOMRect) => rect.width > 0 && rect.height > 0;
  const rects = Array.from(range.getClientRects()).filter(visible);
  const rect = rects[backward ? 0 : rects.length - 1] ?? range.getBoundingClientRect();
  return visible(rect) ? rect : undefined;
}

function iconButton(label: string, ...paths: string[]) {
  const button = document.createElement("button");
  button.title = label;
  button.setAttribute("aria-label", label);
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  for (const d of paths) {
    const path = document.createElementNS(svg.namespaceURI, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  button.append(svg);
  return button;
}

const styles = `
  :host {
    all: initial !important;
    position: fixed !important;
    width: max-content !important;
    left: var(--folio-x) !important;
    right: var(--folio-right) !important;
    top: var(--folio-y) !important;
    z-index: 2147483647 !important;
  }
  div {
    --surface: #fffdf8; --paper: #f1e5cc; --ink: #5f4c25; --accent: #9b7732;
    display: flex; direction: ltr; gap: 2px; padding: 2px;
    border-radius: 9px; background: var(--surface); color: var(--ink);
    box-shadow: 0 0 0 1px #3d352614, 0 3px 12px #2b251a24;
  }
  .flip { flex-direction: row-reverse; --slide: 5px; }
  button {
    display: grid; place-items: center; width: 28px; height: 28px; padding: 0;
    color: inherit; background: none; border: 0; border-radius: 7px; cursor: pointer;
  }
  button:first-child, button:hover { background: var(--paper); }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
  svg { width: 23px; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
  path:first-child:not(:only-child) { fill: var(--surface); }
  path + path { stroke: var(--accent); }
  button + button { display: none; }
  button + button svg { width: 18px; stroke-width: 2; }
  div:is(:hover, :focus-within) button + button { display: grid; animation: reveal 140ms ease-out; }
  @keyframes reveal { from { opacity: 0; transform: translateX(var(--slide, -5px)); } }
  @media (prefers-reduced-motion: reduce) { button { animation: none !important; } }
  .expanded { padding: 8px; border-radius: 14px; }
  iframe { border: 0; width: min(260px, 100vw - 32px); height: 110px; }
  @media (prefers-color-scheme: dark) {
    div { --surface: #24211c; --paper: #423725; --ink: #ece6da; --accent: #d4b06a;
      box-shadow: 0 0 0 1px #ece1c826, 0 3px 12px #0006; }
  }
`;

export default defineContentScript({
  // WXT adds entrypoint matches to required host permissions. Only match at runtime.
  registration: "runtime",
  noScriptStartedPostMessage: true,
  async main(ctx) {
    if (location.protocol.endsWith("-extension:") || location.origin === FOLIO_ORIGIN || window !== window.top) return;
    const unwatch = watchSelectionButton(enabled => { if (!enabled) ctx.abort(); });
    ctx.onInvalidated(unwatch);
    if (!await selectionButtonEnabled() || ctx.isInvalid) return ctx.abort();

    const host = document.createElement("div");
    host.dataset.folioSelection = "";
    const root = host.attachShadow({ mode: "closed" });
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(styles);
      root.adoptedStyleSheets = [sheet];
    } catch {
      const style = document.createElement("style");
      style.textContent = styles;
      root.append(style);
    }
    const pill = document.createElement("div");
    const save = iconButton(t("saveToFolio"),
      "M7 4h9a4 4 0 0 1 4 4v12H9a5 5 0 0 1-5-5V7a3 3 0 0 1 3-3Z",
      "M9 4v11a2.5 2.5 0 0 1-5 0M12 9h5m-5 3h5m-5 3h3.5");
    const add = iconButton(t("addThought"), "M4 20l1-4L17 4a2.12 2.12 0 0 1 3 3L8 19Z M14.5 6.5l3 3");
    root.append(pill);

    let timer: number | undefined;
    let keyboardSelection = "";
    let anchor: { x: number; top: number; bottom: number };
    let editor: { frame: HTMLIFrameElement; token: string; origin: string } | undefined;

    function hide() {
      clearTimeout(timer);
      keyboardSelection = "";
      host.remove();
      editor?.frame.remove();
      editor = undefined;
    }

    function position() {
      // Anchor the save icon, so revealing the pencil never moves the click target.
      const { width, height } = editor ? host.getBoundingClientRect() : { width: 32, height: 32 };
      const top = anchor.bottom + height + 16 <= innerHeight ? anchor.bottom + 8 : anchor.top - height - 8;
      const left = Math.max(8, Math.min(anchor.x - width / 2, innerWidth - width - 8));
      const right = innerWidth - left - width;
      const flip = !editor && right < 30 + 8;
      pill.classList.toggle("flip", flip);
      host.style.setProperty("--folio-x", flip ? "auto" : left + "px");
      host.style.setProperty("--folio-right", flip ? right + "px" : "auto");
      host.style.setProperty("--folio-y", Math.max(8, Math.min(top, innerHeight - height - 8)) + "px");
    }

    function schedule(event: MouseEvent | KeyboardEvent) {
      if (event.target === host || editor) return;
      hide();
      timer = window.setTimeout(() => {
        const selection = window.getSelection();
        if (ctx.isInvalid || !shouldShowButton(selection, event.target)) return;
        const range = selection.getRangeAt(0);
        const backward = selection.focusNode === range.startContainer && selection.focusOffset === range.startOffset;
        const rect = selectionRect(range, backward);
        if (!rect) return;
        anchor = { x: backward ? rect.left : rect.right, top: rect.top, bottom: rect.bottom };
        pill.className = "";
        pill.replaceChildren(save, add);
        document.documentElement.append(host);
        position();
      }, 150);
    }

    // Keep the page selection intact until the action has captured its Markdown.
    save.onmousedown = add.onmousedown = event => event.preventDefault();
    function saveSelection(selection: string, fallback = false) {
      if (selection) void browser.runtime.sendMessage({ type: "capture-selection", selection, fallback });
      hide();
    }
    const snapshot = () => keyboardSelection || selectionToMarkdown().slice(0, MAX_SELECTION_LENGTH);
    save.onclick = () => { if (!editor) saveSelection(snapshot()); };
    add.onclick = async () => {
      if (editor) return;
      const selection = snapshot();
      if (!selection) return hide();
      const frame = document.createElement("iframe");
      editor = { frame, token: "", origin: "" };
      const fallback = () => {
        if (editor?.frame === frame && !editor.origin) saveSelection(selection, true);
      };
      // A blocked iframe may fire load even though the extension document never ran.
      timer = window.setTimeout(fallback, 800);
      const token = await browser.runtime.sendMessage({ type: "prepare-thought", selection }).catch(() => null);
      if (editor?.frame !== frame) return;
      if (!token) return fallback();
      editor.token = token;
      frame.title = t("addThought");
      frame.onerror = fallback;
      frame.src = browser.runtime.getURL("/thought.html") + "#" + token;
      pill.className = "expanded";
      pill.replaceChildren(frame);
      position();
    };
    pill.onclick = event => event.stopPropagation();

    ctx.addEventListener(window, "message", event => {
      if (!editor?.token || !event.isTrusted || event.source !== editor.frame.contentWindow
        || event.data?.token !== editor.token) return;
      if (event.origin + "/" !== browser.runtime.getURL("/")
        && event.origin + "/thought.html" !== browser.runtime.getURL("/thought.html")) return;
      const { type, height } = event.data;
      if (type === "close") return hide();
      if (type !== "resize" || !Number.isFinite(height)) return;
      clearTimeout(timer);
      if (!editor.origin) {
        editor.origin = event.origin;
        editor.frame.contentWindow?.postMessage({ type: "ready", token: editor.token }, editor.origin);
      }
      editor.frame.style.height = Math.min(240, Math.max(80, height)) + "px";
      position();
    }, { capture: true });

    ctx.onInvalidated(hide);
    ctx.addEventListener(document, "mouseup", schedule, { capture: true });
    ctx.addEventListener(document, "keyup", event => {
      if (event.shiftKey || event.key === "Shift") schedule(event);
    });
    ctx.addEventListener(document, "keydown", event => {
      if (event.key === "Escape") return hide();
      if (event.key !== "Tab" || event.shiftKey || event.defaultPrevented || editor
        || !host.isConnected || event.target === host) return;
      // Moving focus with Tab can collapse the page selection.
      keyboardSelection = snapshot();
      event.preventDefault();
      save.focus({ preventScroll: true });
    });
    pill.addEventListener("focusout", event => {
      if (keyboardSelection && !editor && !pill.contains(event.relatedTarget as Node | null)) hide();
    });
    ctx.addEventListener(document, "mousedown", event => {
      if (event.target === host) return;
      if (!editor?.origin) return hide();
      // Only the iframe knows whether the draft is empty.
      editor.frame.contentWindow?.postMessage({ type: "outside", token: editor.token }, editor.origin);
    }, { capture: true });
    ctx.addEventListener(document, "selectionchange", () => {
      if (host.isConnected && !editor && !keyboardSelection && window.getSelection()?.isCollapsed) hide();
    });
    ctx.addEventListener(window, "scroll", () => { if (!editor) hide(); }, { capture: true });
    ctx.addEventListener(window, "resize", () => editor ? position() : hide());
  },
});
