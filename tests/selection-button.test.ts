// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ContentScriptContext } from "wxt/utils/content-script-context";
import contentScript, { selectionRect, shouldShowButton } from "../entrypoints/selection-button.content";
import { selectionButtonEnabled, setSelectionButtonEnabled, setupSelectionButton } from "../lib/selection-button";

afterEach(() => {
  document.body.replaceChildren();
  window.getSelection()?.removeAllRanges();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("selection button visibility", () => {
  function select(html: string) {
    document.body.innerHTML = html;
    const range = document.createRange();
    range.selectNodeContents(document.body.querySelector("span")!);
    const selection = window.getSelection()!;
    selection.addRange(range);
    return selection;
  }

  it("requires a range with at least two non-space characters", () => {
    expect(shouldShowButton(null, null)).toBe(false);
    const selection = select("<span>一   二</span>");
    expect(shouldShowButton(selection, document.body)).toBe(true);
    selection.collapseToStart();
    expect(shouldShowButton(selection, null)).toBe(false);
  });

  it.each(["  ", " x \n", " 🐈 "])("ignores short text %j", text => {
    expect(shouldShowButton(select(`<span>${text}</span>`), null)).toBe(false);
  });

  it.each(["input", "textarea", "div contenteditable", "div contenteditable=plaintext-only"])(
    "ignores selections in a %s target", element => {
      const selection = select(`<span>Text</span><${element}>`);
      expect(shouldShowButton(selection, document.body.lastElementChild)).toBe(false);
    },
  );

  it("checks selection endpoints even if the pointer ended outside an editor", () => {
    const selection = select('<div contenteditable="true"><span>Text</span></div>');
    expect(shouldShowButton(selection, document.body)).toBe(false);
  });

  it("skips empty rects in either direction and rejects an empty bounding box", () => {
    const range = document.createRange();
    const first = new DOMRect(50, 20, 10, 12);
    const last = new DOMRect(60, 40, 10, 12);
    const boxes = [new DOMRect(0, 0, 0, 20), first, last, new DOMRect(0, 0, 20, 0)];
    vi.spyOn(range, "getClientRects").mockReturnValue(Object.assign(boxes, { item: (i: number) => boxes[i] ?? null }));
    const bounds = vi.spyOn(range, "getBoundingClientRect").mockReturnValue(first);
    expect(selectionRect(range, true)).toBe(first);
    expect(selectionRect(range, false)).toBe(last);
    boxes.splice(1, 2);
    expect(selectionRect(range, false)).toBe(first);
    bounds.mockReturnValue(new DOMRect());
    expect(selectionRect(range, false)).toBeUndefined();
  });

  async function showButton(x = 5) {
    vi.useFakeTimers();
    const sendMessage = vi.fn().mockResolvedValue("one-time-token");
    vi.stubGlobal("browser", {
      storage: { local: { get: async () => ({ [key]: true }) }, onChanged: { addListener: vi.fn() } },
      runtime: { sendMessage, getURL: () => "about:blank" },
      i18n: { getMessage: (key: string) => key },
    });
    const events = new Map<string, (event: Event) => void>();
    const ctx = {
      onInvalidated: vi.fn(),
      addEventListener: (_: unknown, name: string, handler: (event: Event) => void) => events.set(name, handler),
    } as unknown as ContentScriptContext;
    const attach = vi.spyOn(Element.prototype, "attachShadow");
    // Keep a blank document in place of the extension page in happy-dom.
    const navigate = vi.spyOn(HTMLIFrameElement.prototype, "src", "set")
      .mockImplementation(function (this: HTMLIFrameElement) { this.srcdoc = ""; });
    vi.spyOn(CSSStyleSheet.prototype, "replaceSync").mockImplementationOnce(() => { throw new Error("unsupported"); });
    await contentScript.main(ctx);
    const root = attach.mock.results[0]!.value as ShadowRoot;
    expect(root.querySelector("style")?.textContent).toContain(":host");
    const selection = select("<span><b>Quote</b></span>");
    vi.spyOn(selection.getRangeAt(0), "getBoundingClientRect").mockReturnValue(new DOMRect(x, 5, 20, 10));
    events.get("mouseup")!(new MouseEvent("mouseup"));
    await vi.advanceTimersByTimeAsync(150);
    return { root, events, selection, sendMessage, navigate };
  }

  it("shows labelled icons without taking focus and preserves Markdown when Tab moves focus", async () => {
    const { root, selection, events, sendMessage } = await showButton();
    expect(document.activeElement).toBe(document.body);
    expect(selection.toString()).toBe("Quote");
    const buttons = Array.from(root.querySelectorAll("button"));
    expect(buttons.map(b => b.title)).toEqual(["saveToFolio", "addThought"]);
    for (const button of buttons) {
      expect(button.getAttribute("aria-label")).toBe(button.title);
      expect(button.textContent).toBe("");
      expect(button.querySelector("svg")).not.toBeNull();
    }
    expect(root.querySelector(".flip")).toBeNull();
    events.get("keydown")!(new KeyboardEvent("keydown", { key: "Tab", cancelable: true }));
    expect(root.activeElement).toBe(buttons[0]);
    selection.removeAllRanges();
    events.get("selectionchange")!(new Event("selectionchange"));
    buttons[0]!.click();
    expect(sendMessage).toHaveBeenCalledWith({ type: "capture-selection", selection: "**Quote**", fallback: false });
    expect(root.host.isConnected).toBe(false);
  });

  it("reveals the pencil to the left near the right edge", async () => {
    const { root } = await showButton(innerWidth - 24);
    expect(root.querySelector(".flip")).not.toBeNull();
  });

  it("uses a style fallback and saves the captured Markdown once if the iframe never responds", async () => {
    const { root, selection, events, sendMessage, navigate } = await showButton();
    root.querySelector<HTMLButtonElement>('button[aria-label="addThought"]')!.click();
    await vi.advanceTimersByTimeAsync(1);
    expect(navigate).toHaveBeenCalledWith("about:blank#one-time-token");
    expect(root.querySelector("textarea")).toBeNull();
    selection.removeAllRanges();
    events.get("scroll")!(new Event("scroll"));
    events.get("resize")!(new Event("resize"));
    expect(root.host.isConnected).toBe(true);
    await vi.advanceTimersByTimeAsync(800);
    expect(sendMessage.mock.calls).toEqual([
      [{ type: "prepare-thought", selection: "**Quote**" }],
      [{ type: "capture-selection", selection: "**Quote**", fallback: true }],
    ]);
    expect(root.host.isConnected).toBe(false);
  });
});

const access = { origins: ["<all_urls>"] };
const file = "/content-scripts/selection-button.js";
const id = "folio-selection-button";
const key = "selection-button-enabled";

async function start({ enabled = false, granted = false, registered = false } = {}) {
  const changed = vi.fn();
  const removed = vi.fn();
  const permissions = {
    request: vi.fn(async () => granted = true),
    contains: vi.fn(async () => granted),
    remove: vi.fn(async () => { granted = false; return true; }),
    onRemoved: { addListener: removed },
  };
  const storage = {
    onChanged: { addListener: changed },
    local: {
      get: async () => ({ [key]: enabled }),
      set: async (data: Record<string, boolean>) => {
        const oldValue = enabled;
        enabled = data[key]!;
        changed.mock.calls[0]![0]({ [key]: { oldValue, newValue: enabled } }, "local");
      },
    },
  };
  const scripting = {
    getRegisteredContentScripts: vi.fn(async () => registered ? [{ id }] : []),
    registerContentScripts: vi.fn(async () => { registered = true; }),
    unregisterContentScripts: vi.fn(async () => { registered = false; }),
    executeScript: vi.fn().mockRejectedValueOnce(new Error("Protected page")).mockResolvedValue([]),
  };
  const tabs = {
    query: vi.fn(async () => [{ id: 1 }, { id: 2 }, { id: 3, url: "https://folio.warmbeing.com/notes" }]),
    executeScript: vi.fn(),
  };
  const unregister = vi.fn();
  const register = vi.fn(async () => ({ unregister }));
  vi.stubGlobal("browser", { storage, permissions, scripting, tabs, contentScripts: { register } });
  await setupSelectionButton();
  return {
    permissions, scripting, tabs, register, unregister,
    revoke: () => { granted = false; return removed.mock.calls[0]![0](access); },
  };
}

describe("optional selection access", () => {
  it("starts off, requests permission immediately, registers and injects open tabs on enable", async () => {
    const { permissions, scripting, tabs } = await start();
    expect(await selectionButtonEnabled()).toBe(false);
    expect(permissions.request).not.toHaveBeenCalled();
    expect(scripting.registerContentScripts).not.toHaveBeenCalled();
    const enabling = setSelectionButtonEnabled(true);
    expect(permissions.request).toHaveBeenCalledWith(access);
    await enabling;
    expect(await selectionButtonEnabled()).toBe(true);
    await vi.waitFor(() => expect(scripting.executeScript).toHaveBeenCalledTimes(2));
    expect(scripting.registerContentScripts).toHaveBeenCalledWith([{
      id, matches: access.origins, excludeMatches: ["https://folio.warmbeing.com/*"],
      js: [file], runAt: "document_idle", allFrames: false,
    }]);
    expect(tabs.query).toHaveBeenCalledWith({ currentWindow: true, url: ["http://*/*", "https://*/*"] });
    expect(scripting.executeScript).toHaveBeenCalledWith({ target: { tabId: 2 }, files: [file] });
  });

  it("stays off when permission is denied", async () => {
    const { permissions, scripting } = await start();
    permissions.request.mockResolvedValueOnce(false);
    await setSelectionButtonEnabled(true);
    expect(await selectionButtonEnabled()).toBe(false);
    expect(scripting.registerContentScripts).not.toHaveBeenCalled();
    expect(scripting.executeScript).not.toHaveBeenCalled();
  });

  it("releases the grant when registration fails during activation", async () => {
    const { permissions, scripting, tabs } = await start();
    const error = new Error("Registration failed");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    scripting.registerContentScripts.mockRejectedValueOnce(error);
    await setSelectionButtonEnabled(true);
    await vi.waitFor(() => expect(log).toHaveBeenCalledWith(error));
    expect(await selectionButtonEnabled()).toBe(false);
    expect(permissions.remove).toHaveBeenCalledWith(access);
    expect(tabs.query).not.toHaveBeenCalled();
  });

  it("removes the grant and unregisters on disable", async () => {
    const { permissions, scripting } = await start({ enabled: true, granted: true, registered: true });
    expect(scripting.registerContentScripts).not.toHaveBeenCalled();
    await setSelectionButtonEnabled(false);
    expect(permissions.remove).toHaveBeenCalledWith(access);
    expect(await selectionButtonEnabled()).toBe(false);
    await vi.waitFor(() => expect(scripting.unregisterContentScripts).toHaveBeenCalledWith({ ids: [id] }));
  });

  it("turns off and unregisters when permission is revoked externally", async () => {
    const { scripting, revoke } = await start({ enabled: true, granted: true, registered: true });
    await revoke();
    expect(await selectionButtonEnabled()).toBe(false);
    expect(scripting.unregisterContentScripts).toHaveBeenCalledWith({ ids: [id] });
  });

  it("repairs missing registration on startup without reinjecting every tab", async () => {
    const { scripting, permissions, tabs } = await start({ enabled: true, granted: true });
    expect(permissions.contains).toHaveBeenCalledWith(access);
    expect(scripting.getRegisteredContentScripts).toHaveBeenCalledWith({ ids: [id] });
    expect(scripting.registerContentScripts).toHaveBeenCalledTimes(1);
    expect(tabs.query).not.toHaveBeenCalled();
  });

  it("clears stale state on startup without requesting access", async () => {
    const { permissions, scripting } = await start({ enabled: true, registered: true });
    expect(await selectionButtonEnabled()).toBe(false);
    expect(permissions.request).not.toHaveBeenCalled();
    expect(scripting.unregisterContentScripts).toHaveBeenCalledWith({ ids: [id] });
  });

  it("registers anew each Firefox startup and unregisters the returned handle", async () => {
    vi.stubEnv("FIREFOX", "true");
    const options = { enabled: true, granted: true };
    expect((await start(options)).register).toHaveBeenCalledTimes(1);
    const { register, unregister, scripting, tabs } = await start(options);
    expect(register).toHaveBeenCalledWith({
      matches: access.origins, excludeMatches: ["https://folio.warmbeing.com/*"],
      js: [{ file }], runAt: "document_idle", allFrames: false,
    });
    expect(scripting.getRegisteredContentScripts).not.toHaveBeenCalled();
    await setSelectionButtonEnabled(false);
    await vi.waitFor(() => expect(unregister).toHaveBeenCalledTimes(1));
    await setSelectionButtonEnabled(true);
    await vi.waitFor(() => expect(tabs.executeScript).toHaveBeenCalledWith(2, { file }));
  });
});
