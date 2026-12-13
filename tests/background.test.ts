import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { defineBackground } from "wxt/utils/define-background";
import { applySyncState, getSyncState, saveNote } from "../lib/db";

const tab = { id: 7, url: "https://example.org/story" };
const sender = { id: "folio", tab };

async function startBackground() {
  vi.resetModules();
  const installed = vi.fn();
  const command = vi.fn();
  const message = vi.fn();
  const removeAll = vi.fn(async () => {});
  const create = vi.fn();
  const notify = vi.fn(async () => {});
  vi.stubGlobal("defineBackground", defineBackground);
  vi.stubGlobal("browser", {
    runtime: {
      id: sender.id, onInstalled: { addListener: installed }, onMessage: { addListener: message }, sendMessage: notify,
    },
    contextMenus: { removeAll, create, onClicked: { addListener: vi.fn() } },
    commands: { onCommand: { addListener: command } },
    storage: { local: { get: async () => ({}) } },
    i18n: { getMessage: (key: string) => key },
    scripting: { executeScript: async () => [{ result: "Quote" }] },
  });
  const { default: background } = await import("../entrypoints/background");
  background.main();
  return {
    create, removeAll, notify,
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
