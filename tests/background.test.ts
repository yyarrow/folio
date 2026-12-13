// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { defineBackground } from "wxt/utils/define-background";
import { applySyncState, getSyncState, saveNote } from "../lib/db";

const tab = { id: 7, url: "https://example.org/story" };
const sender = { id: "folio", tab, frameId: 0 };
const iframe = { ...sender, frameId: 2, url: "chrome-extension://folio/thought.html#token" };

async function startBackground(selectionButton = false) {
  vi.resetModules();
  const installed = vi.fn();
  const command = vi.fn();
  const message = vi.fn();
  const removeAll = vi.fn(async () => {});
  const create = vi.fn();
  const notify = vi.fn(async () => {});
  const executeScript = vi.fn(async (_script: { func: (...args: string[]) => void; args: string[] }) => [{ result: "Quote" }]);
  vi.stubGlobal("defineBackground", defineBackground);
  vi.stubGlobal("browser", {
    runtime: {
      id: sender.id, onInstalled: { addListener: installed }, onMessage: { addListener: message }, sendMessage: notify,
      getURL: (path: string) => "chrome-extension://folio" + path,
    },
    contextMenus: { removeAll, create, onClicked: { addListener: vi.fn() } },
    commands: { onCommand: { addListener: command } },
    storage: {
      local: { get: async () => ({ "selection-button-enabled": selectionButton }) },
      onChanged: { addListener: vi.fn() },
    },
    permissions: { contains: async () => true, onRemoved: { addListener: vi.fn() } },
    i18n: { getMessage: (key: string) => key },
    scripting: { executeScript, getRegisteredContentScripts: async () => selectionButton ? [{}] : [] },
  });
  const { default: background } = await import("../entrypoints/background");
  background.main();
  return {
    create, removeAll, notify, executeScript,
    receive: (data: unknown, from: unknown) => new Promise(resolve => {
      const result = message.mock.calls[0]![0](data, from, resolve);
      if (result !== true) resolve(result);
    }),
    install: installed.mock.calls[0]![0],
    capture: async () => {
      await command.mock.calls[0]![0]("save-selection", tab);
      return (await getSyncState()).notes[0]!;
    },
    undo: (id: string, from: { id?: string; tab?: Partial<Browser.tabs.Tab> } = sender) =>
      message.mock.calls[0]![0]({ type: "undo-capture", id }, from),
  };
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  await applySyncState({ notes: [], deletions: [] }, await getSyncState());
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each([
  { type: "capture-selection", thought: undefined, content: "", tags: [] },
  { type: "capture-thought", thought: "  My #Idea  ", content: "My #Idea", tags: ["idea"] },
])("saves $type with the original Markdown and an undoable toast", async ({ type, thought, content, tags }) => {
  const { receive, executeScript, notify, undo } = await startBackground(true);
  const from = thought ? iframe : sender;
  expect(await receive({ type, selection: "**Quote**", thought, url: "https://ignored.org" }, from)).toBe(true);
  const [note] = (await getSyncState()).notes;
  expect(note).toMatchObject({ url: tab.url, content, selection: "**Quote**", tags });
  expect(notify).toHaveBeenCalledWith({ type: "notes-changed" });
  expect(executeScript).toHaveBeenCalledTimes(1);
  expect(executeScript).toHaveBeenCalledWith(expect.objectContaining({
    target: { tabId: tab.id, frameIds: [0] }, args: ["savedToFolio", "undo", note!.id],
  }));
  await undo(note!.id, { ...sender, tab: { ...tab, id: 8 } });
  expect((await getSyncState()).notes).toEqual([note]);
  await undo(note!.id);
  expect((await getSyncState()).notes).toEqual([]);
});

it("hands off the selection only once to Folio's iframe in the originating tab", async () => {
  const { receive } = await startBackground(true);
  const prepare = { type: "prepare-thought", selection: "**Quote**" };
  const token = await receive(prepare, sender);
  expect(token).toEqual(expect.any(String));
  const claim = { type: "claim-thought", token };
  expect(await receive(claim, sender)).toBeUndefined();
  expect(await receive(claim, { ...iframe, url: "https://example.org/thought.html" })).toBeUndefined();
  expect(await receive(claim, { ...iframe, tab: { id: 8 } })).toBeUndefined();
  expect(await receive(claim, iframe)).toBe(prepare.selection);
  expect(await receive(claim, iframe)).toBeUndefined();
  const stale = await receive(prepare, sender);
  vi.advanceTimersByTime(2_000);
  expect(await receive({ ...claim, token: stale }, iframe)).toBeUndefined();
  expect((await getSyncState()).notes).toEqual([]);
});

it("saves only the selection with a panel hint if the editor cannot load", async () => {
  const { receive, executeScript } = await startBackground(true);
  await receive({ type: "capture-selection", selection: "Quote", fallback: true, thought: "ignored" }, sender);
  const [note] = (await getSyncState()).notes;
  expect(note).toMatchObject({ content: "", selection: "Quote" });
  expect(executeScript).toHaveBeenCalledWith(expect.objectContaining({
    args: ["thoughtFallback", "undo", note!.id],
  }));
});

it("styles the injected toast even if constructing a stylesheet throws", async () => {
  const { receive, executeScript } = await startBackground(true);
  await receive({ type: "capture-selection", selection: "Quote" }, sender);
  const { func, args } = executeScript.mock.calls[0]![0];
  const attach = vi.spyOn(Element.prototype, "attachShadow");
  vi.stubGlobal("CSSStyleSheet", class { constructor() { throw new Error("unsupported"); } });
  func(...args);
  const root = attach.mock.results[0]!.value as ShadowRoot;
  expect(root.querySelector("style")?.textContent).toContain(":host");
  expect(root.querySelector("button")?.textContent).toBe("undo");
  root.host.remove();
});

it("ignores disabled, malformed, or foreign selection captures", async () => {
  const message = { type: "capture-selection", selection: "Quote" };
  await (await startBackground()).receive(message, sender);
  const { receive } = await startBackground(true);
  await receive(message, { ...sender, id: "other" });
  await receive(message, { ...sender, frameId: 1 });
  await receive(message, { id: sender.id });
  await receive({ ...message, selection: "  " }, sender);
  await receive({ ...message, type: "capture-thought", thought: 42 }, iframe);
  await receive({ ...message, type: "capture-thought", thought: "invalid" }, sender);
  await receive({ ...message, type: "capture-thought", thought: "invalid" }, { ...iframe, url: tab.url });
  expect((await getSyncState()).notes).toEqual([]);
});

it("replaces the menu on startup and install, coalescing overlapping registrations", async () => {
  const { create, removeAll, install } = await startBackground();
  expect(create).toHaveBeenCalledTimes(1);
  expect(removeAll).toHaveBeenCalledBefore(create);
  await Promise.all([install(), install()]);
  expect(removeAll).toHaveBeenCalledTimes(2);
  expect(create).toHaveBeenCalledTimes(2);
  expect(removeAll.mock.invocationCallOrder[1]).toBeLessThan(create.mock.invocationCallOrder[1]!);
});

it("only lets this extension undo a capture in its original tab, once", async () => {
  const { capture, undo, notify } = await startBackground();
  const note = await capture();
  await undo(note.id, { ...sender, id: "other" });
  await undo(note.id, { id: sender.id });
  await undo(note.id, { ...sender, tab: { ...tab, id: 8 } });
  await undo("unknown");
  await saveNote({ ...note, id: "not-captured" });
  await undo("not-captured");
  expect((await getSyncState()).notes).toHaveLength(2);
  expect((await getSyncState()).deletions).toEqual([]);
  await Promise.all([undo(note.id), undo(note.id)]);
  const state = await getSyncState();
  expect(state.notes.map(item => item.id)).toEqual(["not-captured"]);
  expect(state.deletions.map(item => item.id)).toEqual([note.id]);
  expect(notify).toHaveBeenCalledTimes(2);
});

it("rejects a capture at the one-minute cutoff", async () => {
  const { capture, undo } = await startBackground();
  const note = await capture();
  vi.advanceTimersByTime(60_000);
  await undo(note.id);
  expect((await getSyncState()).notes).toEqual([note]);
});

it("recovers a recent capture after restart only when the tab URL matches", async () => {
  const note = await (await startBackground()).capture();
  vi.advanceTimersByTime(1_000);
  const { undo } = await startBackground();
  await undo(note.id, { ...sender, tab: { ...tab, url: "https://other.example/" } });
  await undo(note.id, { ...sender, tab: { id: tab.id } });
  expect((await getSyncState()).notes).toEqual([note]);
  await undo(note.id);
  expect((await getSyncState()).deletions.map(item => item.id)).toEqual([note.id]);
});

it("rejects expired captures even if the worker restarted at the same URL", async () => {
  const note = await (await startBackground()).capture();
  vi.advanceTimersByTime(60_000);
  await (await startBackground()).undo(note.id);
  expect((await getSyncState()).notes).toEqual([note]);
});
