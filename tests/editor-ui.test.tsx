// @vitest-environment happy-dom
import type { Editor } from "@tiptap/core";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import NoteEditor from "../entrypoints/sidepanel/NoteEditor";
import * as markdown from "../lib/editor/markdown";
import { RichEditor } from "../lib/editor/RichEditor";

vi.mock("../lib/i18n", () => ({ t: (key: string) => key }));
// Test the placement passed to Floating UI without depending on DOM geometry.
vi.mock("@tiptap/react/menus", () => ({
  BubbleMenu: ({ children, options }: { children: ReactNode; options?: { placement: string } }) =>
    <div data-placement={options?.placement ?? "top"}>{children}</div>,
}));

let root: Root;
let host: HTMLDivElement;
const props = { value: "draft", placeholder: "Write", label: "Note", t: (key: string) => key, onChange: vi.fn() };
const editor = () => host.querySelector<HTMLElement & { editor: Editor }>(".tiptap")!.editor;
const frame = () => act(async () => { await new Promise(requestAnimationFrame); });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

test("focus follows readiness and moves to the end of the restored draft", async () => {
  act(() => root.render(<RichEditor {...props} />));
  await frame();
  expect(editor().isFocused).toBe(false);
  act(() => root.render(<RichEditor {...props} focusKey={1} value="restored" />));
  await frame();
  expect(document.activeElement).toBe(editor().view.dom);
  expect(editor().state.selection.$from.parentOffset).toBe("restored".length);
  expect(props.onChange).not.toHaveBeenCalled();
});

test("a queued focus request runs once, even across unrelated renders", async () => {
  act(() => root.render(<RichEditor {...props} focusKey={1} />));
  await frame();
  expect(document.activeElement).toBe(editor().view.dom);
  const other = document.body.appendChild(document.createElement("button"));
  act(() => other.focus());
  act(() => root.render(<RichEditor {...props} focusKey={1} label="Another label" />));
  await frame();
  expect(document.activeElement).toBe(other);
  act(() => root.render(<RichEditor {...props} focusKey={2} />));
  await frame();
  expect(document.activeElement).toBe(editor().view.dom);
  other.remove();
});

test.each([true, false])("bubble respects coarse pointer = %s", coarse => {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(pointer: coarse)" && coarse }));
  act(() => root.render(<RichEditor {...props} />));
  expect(host.querySelector("[data-placement]")?.getAttribute("data-placement")).toBe(coarse ? "bottom" : "top");
});

function openLink() {
  act(() => host.querySelector<HTMLButtonElement>('button[aria-label="formatLink"]')!.click());
  return host.querySelector<HTMLInputElement>(".format-bar input")!;
}

function key(input: HTMLElement, key: string) {
  act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
}

test("the fullscreen toolbar closes its overflow before the editor and applies formatting", async () => {
  const close = vi.fn();
  const remove = vi.fn();
  await act(async () => root.render(<NoteEditor {...props} heading="Edit" onClose={close} onDelete={remove} />));
  await frame();
  const more = host.querySelector<HTMLButtonElement>('[aria-label="formatMore"]')!;
  act(() => more.click());
  expect(more.getAttribute("aria-expanded")).toBe("true");
  key(more, "Escape");
  expect(more.getAttribute("aria-expanded")).toBe("false");
  expect(close).not.toHaveBeenCalled();
  act(() => more.click());
  act(() => host.querySelector<HTMLButtonElement>('.format-options [aria-label="formatHeading3"]')!.click());
  expect(more.getAttribute("aria-expanded")).toBe("false");
  expect(props.onChange).toHaveBeenCalledWith("### draft");
  expect(host.querySelector(".editor-footer .hint")).toBeNull();
  expect(host.querySelector(".editor-count")?.textContent).toBe("editorCount");
  const back = host.querySelector<HTMLButtonElement>(".editor-close")!;
  expect(back.textContent).toBe("editorBack");
  act(() => back.click());
  expect(close).toHaveBeenCalledOnce();
  act(() => host.querySelector<HTMLButtonElement>('.editor-delete[aria-label="delete"]')!.click());
  expect(remove).toHaveBeenCalledOnce();
});

test("the selection menu validates a URL, adds HTTPS and keeps the selected text", () => {
  act(() => root.render(<RichEditor {...props} />));
  act(() => { editor().commands.setTextSelection({ from: 1, to: 6 }); });
  const input = openLink();
  expect(document.activeElement).toBe(input);
  input.value = "javascript:alert(1)";
  key(input, "Enter");
  expect(host.querySelector('[role="alert"]')?.textContent).toBe("formatLinkError");
  expect(props.onChange).not.toHaveBeenCalled();
  input.value = "github.com/foo";
  key(input, "Enter");
  expect(props.onChange).toHaveBeenCalledWith("[draft](https://github.com/foo)");
});

test("Escape cancels only the link field, and an empty value unlinks", async () => {
  const close = vi.fn();
  act(() => root.render(<NoteEditor {...props} heading="Edit" value="[draft](https://example.com)" onClose={close} />));
  await frame();
  act(() => { editor().commands.setTextSelection(3); });
  const input = openLink();
  expect(input.value).toBe("https://example.com");
  input.value = "example.net";
  key(input, "Escape");
  expect(close).not.toHaveBeenCalled();
  expect(props.onChange).not.toHaveBeenCalled();
  const again = openLink();
  expect(again.value).toBe("https://example.com");
  again.value = "";
  key(again, "Enter");
  expect(props.onChange).toHaveBeenCalledWith("draft");
});

test("invalid editor JSON loads as literal paragraphs and stays clean until a user edit", () => {
  const invalid = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "" }] }] };
  const parser = vi.spyOn(markdown, "parseMarkdown").mockReturnValueOnce(invalid);
  try {
    act(() => root.render(<RichEditor {...props} value={"# Title\n\n**body**"} />));
    expect(editor().getHTML()).toBe("<p># Title</p><p></p><p>**body**</p>");
    parser.mockReturnValueOnce(invalid);
    act(() => root.render(<RichEditor {...props} value={"## Updated\n<literal>"} />));
    expect(editor().getHTML()).toBe("<p>## Updated</p><p>&lt;literal&gt;</p>");
    expect(props.onChange).not.toHaveBeenCalled();
    act(() => { editor().commands.insertContent("!"); });
    expect(props.onChange).toHaveBeenCalledTimes(1);
  } finally {
    parser.mockRestore();
  }
});
