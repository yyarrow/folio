import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { buildCaptureNote } from "../lib/capture";
import { applySyncState, getSyncState, removeNote, saveNote } from "../lib/db";
import { syncCloud } from "../lib/sync";
import type { SyncState } from "../lib/types";

beforeEach(async () => {
  await applySyncState({ notes: [], deletions: [] }, await getSyncState());
  vi.stubGlobal("browser", {
    storage: { local: { get: async () => ({ "cloud-sync-settings": { deviceToken: "test", userId: "test" } }) } },
  });
});

afterEach(() => vi.unstubAllGlobals());

it("keeps device-only sources across sync without sending paths or overriding cloud URLs", async () => {
  const now = "2026-07-01T00:00:00.000Z";
  const file = buildCaptureNote({ url: "file:///private/doc.pdf", selection: "Quote" }, "file", now, "Image");
  const internal = { ...file, id: "settings", url: "chrome://settings", content: "Comment", selection: undefined };
  const localPage = { ...internal, id: "empty", content: "" };
  const replaced = { ...file, id: "replaced" };
  const removed = { ...file, id: "removed" };
  const page = { ...file, id: "page", url: "https://example.org/" };
  for (const note of [file, internal, localPage, replaced, removed, page]) await saveNote(note);

  let sent: SyncState | undefined;
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    sent = JSON.parse(String(init.body)) as SyncState;
    return Response.json({
      notes: sent.notes.filter(note => note.id !== removed.id).map(note =>
        note.id === replaced.id ? { ...note, url: "https://example.org/new" } : note),
      deletions: [{ id: removed.id, deletedAt: now }],
    });
  });

  await syncCloud();
  expect(sent?.notes.map(note => note.id)).toEqual(["file", "page", "removed", "replaced", "settings"]);
  expect(sent?.notes.map(note => note.url)).toEqual([undefined, page.url, undefined, undefined, undefined]);
  const local = await getSyncState();
  expect(local.notes).toEqual([localPage, file, page, { ...replaced, url: "https://example.org/new" }, internal]);
  expect(local.deletions).toEqual([{ id: removed.id, deletedAt: now }]);
});

it("syncs an undo and a second capture made before the first save response", async () => {
  const now = "2026-07-01T00:00:00.000Z";
  const page = buildCaptureNote({ url: "https://example.com/" }, "page", now, "Image");
  const next = { ...page, id: "next", selection: "**second**" };
  const internal = { ...page, id: "internal", url: "chrome://settings" };
  await saveNote(page);
  await saveNote(internal);

  const requests: SyncState[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    const state = JSON.parse(String(init.body)) as SyncState;
    requests.push(state);
    if (requests.length === 1) {
      await removeNote(page.id);
      await saveNote(next);
    }
    return Response.json(state);
  });

  await syncCloud();
  expect(requests).toHaveLength(2);
  expect(requests[0]?.notes.map((note) => note.id)).toEqual(["page"]);
  expect(requests[1]?.notes.map((note) => note.id)).toEqual(["next"]);
  expect(requests[1]?.deletions[0]?.id).toBe("page");
  const local = await getSyncState();
  expect(local.notes.map((note) => note.id)).toEqual(["internal", "next"]);
  expect(local.deletions).toEqual(requests[1]?.deletions);
});

it("stops after three stale responses without applying any of them", async () => {
  const captures = ["a", "b", "c"].map((id) =>
    buildCaptureNote({ url: "https://example.com/" }, id, "2026-07-01T00:00:00.000Z", "Image"));
  let attempt = 0;
  const fetchMock = vi.fn(async () => {
    const capture = captures[attempt++];
    if (!capture) throw new Error("Unexpected fourth request");
    await saveNote(capture);
    return Response.json({ notes: [], deletions: [] });
  });
  vi.stubGlobal("fetch", fetchMock);

  await syncCloud();
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(await getSyncState()).toEqual({ notes: captures, deletions: [] });
});
