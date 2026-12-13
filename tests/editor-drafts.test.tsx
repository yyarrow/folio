// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import App from "../entrypoints/sidepanel/App";
import type { RichEditorProps } from "../lib/editor/RichEditor";
import { listNotes, saveNote } from "../lib/db";
import { clearDraft, persistDraft } from "../lib/draft";

vi.mock("../lib/db", () => ({ listNotes: vi.fn(), saveNote: vi.fn() }));
vi.mock("../lib/draft", () => ({ loadDraft: vi.fn(), clearDraft: vi.fn(), persistDraft: vi.fn() }));
vi.mock("../lib/sync", () => ({ isCloudConnected: async () => true, syncCloud: async () => true }));
vi.mock("../lib/i18n", () => ({ t: (key: string) => key }));
vi.mock("../entrypoints/sidepanel/RichEditor", () => ({
  RichEditor: ({ value, onChange }: RichEditorProps) =>
    <input value={value} onInput={event => onChange(event.currentTarget.value)} readOnly />,
}));

const original = { id: "one", content: "old", tags: [], createdAt: "2026-01-01", updatedAt: "2026-01-01" };
let root: Root;
let host: HTMLDivElement;
const field = (selector: string) => host.querySelector<HTMLInputElement>(selector + " input")!;
const click = (selector: string) => act(async () => host.querySelector<HTMLButtonElement>(selector)!.click());
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
function edit(selector: string, content: string) {
  act(() => {
    const input = field(selector);
    input.value = content;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("browser", {
    tabs: { query: async () => [] },
    runtime: { onMessage: { addListener: vi.fn(), removeListener: vi.fn() } },
  });
  vi.mocked(listNotes).mockResolvedValue([original]);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root.render(<App />));
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function refresh(content: string) {
  vi.mocked(listNotes).mockResolvedValue([{ ...original, content }]);
  await act(async () => { window.dispatchEvent(new Event("online")); });
}

test("search replaces the note count with Clear, and tag chips follow the draft", async () => {
  expect(host.querySelector(".search-field small")?.textContent).toBe("1");
  const search = field(".search-field");
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "absent");
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(host.querySelector(".search-field small, .note-card")).toBeNull();
  await click('.search-field [aria-label="clearSearch"]');
  expect(search.value).toBe("");
  expect(host.querySelector(".search-field small")?.textContent).toBe("1");
  expect(host.querySelector(".composer .tag-preview")?.textContent).toBe("");
  edit(".composer", "bookshop #walk");
  expect(host.querySelector(".composer .tag-preview")?.textContent).toBe("#walk");
  await click(".expand-button");
  expect(host.querySelector(".editor-footer .tag-preview")?.textContent).toBe("#walk");
  expect(host.querySelector(".editor-actions .save-button")).not.toBeNull();
});

test("unmodified open notes follow refresh without autosaving or flushing a stale draft", async () => {
  await click(".note-actions button");
  await refresh("remote");
  expect(field(".editor-sheet").value).toBe("remote");
  await advance(750);
  await click(".editor-close");
  expect(saveNote).not.toHaveBeenCalled();
});

test("clearing a bookmark comment keeps the URL and restores the bookmark card", async () => {
  const bookmark = { ...original, url: "https://example.org/story", title: "Story" };
  vi.mocked(listNotes).mockResolvedValue([bookmark]);
  await act(async () => { window.dispatchEvent(new Event("online")); });
  await click(".note-actions button");
  edit(".editor-sheet", "");
  vi.mocked(listNotes).mockResolvedValue([{ ...bookmark, content: "" }]);
  await click(".editor-close");
  expect(saveNote).toHaveBeenCalledWith(expect.objectContaining({ url: bookmark.url, content: "" }));
  expect(host.querySelector(".bookmark-title")?.textContent).toBe("Story");
});

test("clearing a note without a selection or URL still prevents an empty save", async () => {
  await click(".note-actions button");
  edit(".editor-sheet", "  ");
  await click(".editor-close");
  expect(saveNote).not.toHaveBeenCalled();
});

test("local edits survive refresh, then follow remote changes again after save", async () => {
  await click(".note-actions button");
  edit(".editor-sheet", "local edit");
  await refresh("remote");
  expect(field(".editor-sheet").value).toBe("local edit");
  vi.mocked(listNotes).mockResolvedValue([{ ...original, content: "local edit" }]);
  await advance(750);
  expect(saveNote).toHaveBeenCalledWith(expect.objectContaining({ content: "local edit" }));
  await refresh("newer remote");
  expect(field(".editor-sheet").value).toBe("newer remote");
  await click(".editor-close");
  expect(saveNote).toHaveBeenCalledTimes(1);
});

test("finishing an autosave keeps a newer edit dirty for the close flush", async () => {
  let finish!: () => void;
  vi.mocked(saveNote).mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
  await click(".note-actions button");
  edit(".editor-sheet", "first");
  await advance(750);
  expect(saveNote).toHaveBeenCalledTimes(1);
  edit(".editor-sheet", "second");
  vi.mocked(listNotes).mockResolvedValue([{ ...original, content: "first" }]);
  await act(async () => finish());
  expect(field(".editor-sheet").value).toBe("second");
  await click(".editor-close");
  expect(saveNote).toHaveBeenLastCalledWith(expect.objectContaining({ content: "second" }));
});

test("a new composer draft survives a delayed reset after save", async () => {
  edit(".composer", "saved");
  await click(".composer .save-button");
  await advance(100);
  edit(".composer", "next draft");
  await advance(600);
  expect(field(".composer").value).toBe("next draft");
  expect(persistDraft).toHaveBeenLastCalledWith(expect.objectContaining({ content: "next draft" }));
  expect(clearDraft).toHaveBeenCalledTimes(1);
});

test("the composer still resets when the saved content is unchanged", async () => {
  edit(".composer", "saved");
  await click(".composer .save-button");
  await advance(500);
  expect(field(".composer").value).toBe("");
});
