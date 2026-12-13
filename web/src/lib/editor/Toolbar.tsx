import type { Editor } from "@tiptap/core";
import { safeUrl } from "./inline";

const icons = {
  bold: "M6 4h7a4 4 0 0 1 0 8H6zm0 8h8a4 4 0 0 1 0 8H6z",
  italic: "M10 4h9M5 20h9M14.5 4l-5 16",
  strike: "M18 7C16 2 6 3 6 8c0 2 2 3 6 4m3 1c7 4-1 11-9 5M3 12h18",
  highlight: "m5 14 10-11 6 6-11 10zM7 16l-3 4h5l1-1M14 21h7",
  link: "m10 14 4-4m-5-1 4-4a4.25 4.25 0 0 1 6 6l-3 3m-1 1-4 4a4.25 4.25 0 0 1-6-6l3-3",
  code: "m7 7-5 5 5 5m10-10 5 5-5 5m-3-13-4 16",
  bulletList: "M9 5h12M9 12h12M9 19h12M3 5h1m-1 7h1m-1 7h1",
  orderedList: "M10 6h11M10 12h11M10 18h11M3 5l2-1v5m-2 6a2 2 0 1 1 4 0l-4 5h4",
  taskList: "M10 6h11M10 17h11M2 6l2 2 3-4M2 15h5v5H2z",
  blockquote: "M4 12h6v7H4v-7q0-6 6-7m4 7h6v7h-6v-7q0-6 6-7",
  codeBlock: "M3 4h18v16H3zM7 9l3 3-3 3m6 0h4",
  horizontalRule: "M3 12h18",
  table: "M3 4h18v16H3zM3 9h18M3 14h18M12 9v11",
  addRow: "M3 4h18v6H3zm9 9v8m-4-4h8",
  addColumn: "M4 3h6v18H4zm9 9h8m-4-4v8",
  deleteTable: "M3 4h18v7M3 4v16h8M3 9h18M10 9v11m5-6 6 6m-6 0 6-6",
};

type Action = keyof typeof icons | "heading1" | "heading2" | "heading3";
export type Translate = (key: `format${Capitalize<Action>}` | "formatLinkPrompt" | "formatToolbar") => string;

interface ToolbarProps {
  editor: Editor;
  compact?: boolean;
  t: Translate;
}

export function Toolbar({ editor, compact, t }: ToolbarProps) {
  const chain = () => editor.chain().focus();

  function link() {
    const old = editor.getAttributes("link").href;
    const input = window.prompt(t("formatLinkPrompt"), old ?? "https://")?.trim();
    if (input === undefined) return;
    if (!input) return chain().extendMarkRange("link").unsetLink().run();
    if (!safeUrl(input)) return;
    if (!old && editor.state.selection.empty) {
      return chain().insertContent({ type: "text", text: input, marks: [{ type: "link", attrs: { href: input } }] }).run();
    }
    return chain().extendMarkRange("link").setLink({ href: input }).run();
  }

  function button(action: Action, run: () => void, active = editor.isActive(action)) {
    const key = ("format" + action[0]!.toUpperCase() + action.slice(1)) as Parameters<Translate>[0];
    const label = t(key);
    return (
      <button type="button" key={action} title={label} aria-label={label} aria-pressed={active}
        onMouseDown={event => event.preventDefault()} onClick={run}>
        {action in icons ? (
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth={action === "bold" ? 2.6 : 1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d={icons[action as keyof typeof icons]} />
          </svg>
        ) : "H" + action.slice(-1)}
      </button>
    );
  }

  return (
    <div role="toolbar" aria-label={t("formatToolbar")} className={compact ? "format-bar compact" : "format-bar"}>
      {button("bold", () => chain().toggleBold().run())}
      {button("italic", () => chain().toggleItalic().run())}
      {button("strike", () => chain().toggleStrike().run())}
      {button("highlight", () => chain().toggleHighlight().run())}
      {button("link", link)}
      {!compact && button("code", () => chain().toggleCode().run())}
      <i />
      {([1, 2, 3] as const).map(level => (!compact || level === 1) &&
        button(`heading${level}`, () => chain().toggleHeading({ level }).run(), editor.isActive("heading", { level })))}
      {button("bulletList", () => chain().toggleBulletList().run())}
      {!compact && <>
        {button("orderedList", () => chain().toggleOrderedList().run())}
        {button("taskList", () => chain().toggleTaskList().run())}
        <i />
        {button("blockquote", () => chain().toggleBlockquote().run())}
        {button("codeBlock", () => chain().toggleCodeBlock().run())}
        {button("horizontalRule", () => chain().setHorizontalRule().run())}
        {button("table", () => chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run())}
        {editor.isActive("table") && <>
          {button("addRow", () => chain().addRowAfter().run())}
          {button("addColumn", () => chain().addColumnAfter().run())}
          {button("deleteTable", () => chain().deleteTable().run())}
        </>}
      </>}
    </div>
  );
}
