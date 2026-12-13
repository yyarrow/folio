import { defineContentScript } from "wxt/utils/define-content-script";
import { MAX_SELECTION_LENGTH, selectionToMarkdown } from "../lib/capture";
import { t } from "../lib/i18n";
import { selectionButtonEnabled, watchSelectionButton } from "../lib/selection-button";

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

const styles = `
  :host {
    all: initial !important;
    position: fixed !important;
    width: max-content !important;
    left: var(--folio-x) !important;
    top: var(--folio-y) !important;
    z-index: 2147483647 !important;
  }
  div {
    --surface: #fffdf8; --ink: #302d27; --accent: #8f6f2f; --hover: #f2e8d3;
    display: flex; align-items: center; gap: 2px; padding: 4px;
    font: 500 13px/1.5 Inter, system-ui, sans-serif;
    border-radius: 999px; background: var(--surface); color: var(--ink);
    box-shadow: 0 0 0 1px #3d352614, 0 12px 32px #2b251a24;
  }
  button {
    font: inherit; color: inherit; background: none; border: 0; border-radius: 999px;
    padding: 5px 11px; cursor: pointer; white-space: nowrap;
  }
  button:hover { background: var(--hover); }
  button:first-of-type { color: var(--surface); background: var(--ink); }
  button:first-of-type:hover { opacity: .86; }
  .expanded { flex-direction: column; align-items: end; padding: 8px; gap: 8px; border-radius: 14px; }
  textarea {
    font: inherit; color: inherit; background: none; padding: 6px; resize: none;
    border: 1px solid var(--accent); border-radius: 8px; outline: none;
    box-sizing: border-box; width: min(260px, 100vw - 32px);
  }
  @media (prefers-color-scheme: dark) {
    div { --surface: #24211c; --ink: #ece6da; --accent: #d4b06a; --hover: #d4b06a24;
      box-shadow: 0 0 0 1px #ece1c814, 0 14px 36px #0007; }
  }
`;

export default defineContentScript({
  // WXT adds entrypoint matches to required host permissions. Only match at runtime.
  registration: "runtime",
  noScriptStartedPostMessage: true,
  async main(ctx) {
    if (location.protocol.endsWith("-extension:") || window !== window.top) return;
    const unwatch = watchSelectionButton(enabled => { if (!enabled) ctx.abort(); });
    ctx.onInvalidated(unwatch);
    if (!await selectionButtonEnabled() || ctx.isInvalid) return ctx.abort();

    const host = document.createElement("div");
    host.dataset.folioSelection = "";
    const root = host.attachShadow({ mode: "closed" });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(styles);
    root.adoptedStyleSheets = [sheet];
    const pill = document.createElement("div");
    const save = document.createElement("button");
    const add = document.createElement("button");
    save.textContent = t("save");
    add.textContent = t("addThought");
    root.append(pill);

    let timer: number | undefined;
    let anchor: { x: number; top: number; bottom: number };
    let thought: HTMLTextAreaElement | undefined;
    let markdown = "";

    function hide() {
      clearTimeout(timer);
      host.remove();
      thought?.remove();
      thought = undefined;
      markdown = "";
    }

    function position() {
      const { width, height } = host.getBoundingClientRect();
      const top = anchor.bottom + height + 16 <= innerHeight ? anchor.bottom + 8 : anchor.top - height - 8;
      const left = anchor.x - width / 2;
      host.style.setProperty("--folio-x", Math.max(8, Math.min(left, innerWidth - width - 8)) + "px");
      host.style.setProperty("--folio-y", Math.max(8, Math.min(top, innerHeight - height - 8)) + "px");
    }

    function schedule(event: MouseEvent | KeyboardEvent) {
      if (event.target === host || thought) return;
      hide();
      timer = window.setTimeout(() => {
        const selection = window.getSelection();
        if (ctx.isInvalid || !shouldShowButton(selection, event.target)) return;
        const range = selection.getRangeAt(0);
        const rects = range.getClientRects();
        const backward = selection.focusNode === range.startContainer && selection.focusOffset === range.startOffset;
        const rect = rects[backward ? 0 : rects.length - 1] ?? range.getBoundingClientRect();
        anchor = { x: backward ? rect.left : rect.right, top: rect.top, bottom: rect.bottom };
        pill.className = "";
        pill.replaceChildren(save, add);
        document.documentElement.append(host);
        position();
      }, 150);
    }

    // Keep the page selection intact until the action has captured its Markdown.
    save.onmousedown = add.onmousedown = event => event.preventDefault();
    add.onclick = () => {
      markdown = selectionToMarkdown().slice(0, MAX_SELECTION_LENGTH);
      if (!markdown) return hide();
      thought = document.createElement("textarea");
      thought.placeholder = t("thoughtPlaceholder");
      thought.setAttribute("aria-label", t("addThought"));
      thought.rows = 3;
      pill.className = "expanded";
      pill.replaceChildren(thought, save);
      position();
      thought.focus({ preventScroll: true });
    };
    function submit() {
      const selection = markdown || selectionToMarkdown().slice(0, MAX_SELECTION_LENGTH);
      if (selection) {
        void browser.runtime.sendMessage({
          type: thought ? "capture-thought" : "capture-selection", selection, thought: thought?.value,
        });
      }
      hide();
    }
    save.onclick = submit;
    pill.onkeydown = event => {
      event.stopPropagation();
      if (event.isComposing) return;
      if (event.key === "Escape") hide();
      if (thought && event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        submit();
      }
    };
    for (const type of ["keyup", "keypress", "click"]) {
      pill.addEventListener(type, event => event.stopPropagation());
    }

    ctx.onInvalidated(hide);
    ctx.addEventListener(document, "mouseup", schedule, { capture: true });
    ctx.addEventListener(document, "keyup", event => {
      if (event.shiftKey || event.key === "Shift") schedule(event);
    });
    ctx.addEventListener(document, "keydown", event => { if (event.key === "Escape") hide(); });
    ctx.addEventListener(document, "mousedown", event => {
      if (event.target !== host) hide();
    }, { capture: true });
    ctx.addEventListener(document, "selectionchange", () => {
      if (host.isConnected && !thought && window.getSelection()?.isCollapsed) hide();
    });
    ctx.addEventListener(window, "scroll", hide, { capture: true });
    ctx.addEventListener(window, "resize", hide);
  },
});
