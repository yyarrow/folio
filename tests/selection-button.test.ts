// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { shouldShowButton } from "../entrypoints/selection-button.content";
import { selectionButtonEnabled, setSelectionButtonEnabled, setupSelectionButton } from "../lib/selection-button";

afterEach(() => {
  document.body.replaceChildren();
  window.getSelection()?.removeAllRanges();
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
  const tabs = { query: vi.fn(async () => [{ id: 1 }, { id: 2 }]), executeScript: vi.fn() };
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
      id, matches: access.origins, js: [file], runAt: "document_idle", allFrames: false,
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
      matches: access.origins, js: [{ file }], runAt: "document_idle", allFrames: false,
    });
    expect(scripting.getRegisteredContentScripts).not.toHaveBeenCalled();
    await setSelectionButtonEnabled(false);
    await vi.waitFor(() => expect(unregister).toHaveBeenCalledTimes(1));
    await setSelectionButtonEnabled(true);
    await vi.waitFor(() => expect(tabs.executeScript).toHaveBeenCalledWith(2, { file }));
  });
});
