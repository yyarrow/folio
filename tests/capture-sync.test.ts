import "fake-indexeddb/auto";
import { afterEach, expect, it, vi } from "vitest";
import { buildCaptureNote } from "../lib/capture";
import { getSyncState, removeNote, saveNote } from "../lib/db";
import { syncCloud } from "../lib/sync";
import type { SyncState } from "../lib/types";

afterEach(() => vi.unstubAllGlobals());

it("syncs an undo and a second capture made before the first save response", async () => {
  vi.stubGlobal("browser", {
    storage: { local: { get: async () => ({ "cloud-sync-settings": { deviceToken: "test", userId: "test" } }) } },
  });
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
