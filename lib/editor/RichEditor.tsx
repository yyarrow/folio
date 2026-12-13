"use client";

import { EditorContent, useEditor } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { clipboard, extensions } from "./extensions";
import { parseMarkdown, serializeMarkdown } from "./markdown";
import { Toolbar, type Translate } from "./Toolbar";

const touchMenu = { placement: "bottom", flip: false } as const;

export interface RichEditorProps {
  value: string;
  onChange(value: string): void;
  onSubmit?: () => void;
  placeholder: string;
  label: string;
  t: Translate;
  fullScreen?: boolean;
  // Increment to request focus, including before the lazy editor mounts.
  focusKey?: number;
  children?: ReactNode;
}

export function RichEditor({ value, onChange, onSubmit, placeholder, label, t, fullScreen, focusKey, children }: RichEditorProps) {
  const [initial] = useState(() => parseMarkdown(value));
  const current = useRef(value);
  const editorProps = useMemo(() => ({
    ...clipboard,
    attributes: {
      class: "note-md",
      role: "textbox",
      "aria-label": label,
      "aria-multiline": "true",
      "data-placeholder": placeholder,
    },
  }), [label, placeholder]);
  const editor = useEditor({
    immediatelyRender: false,
    shouldRerenderOnTransaction: true,
    extensions,
    editorProps,
    enablePasteRules: false,
    content: initial,
    onUpdate({ editor }) {
      current.current = serializeMarkdown(editor.getJSON());
      onChange(current.current);
    },
  });

  // Only replace external changes (restored draft, full-screen edits or reset).
  // Re-parsing our own updates would move the cursor and disrupt IME input.
  useEffect(() => {
    if (!editor || value === current.current) return;
    current.current = value;
    editor.chain().setMeta("addToHistory", false).setContent(parseMarkdown(value), { emitUpdate: false }).run();
  }, [editor, value]);

  const request = fullScreen ? 1 : focusKey;
  const lastRequest = useRef(0);
  useEffect(() => {
    if (!editor || !request || request === lastRequest.current) return;
    lastRequest.current = request;
    editor.commands.focus("end");
  }, [editor, request]);

  return (
    <>
      {editor && (fullScreen ? <Toolbar editor={editor} t={t} /> : (
        <BubbleMenu editor={editor} appendTo={document.body} updateDelay={80} className="format-bubble"
          options={matchMedia("(pointer: coarse)").matches ? touchMenu : undefined}>
          <Toolbar compact editor={editor} t={t} />
        </BubbleMenu>
      ))}
      <div className={fullScreen ? "editor-body" : "composer-body"}
        onKeyDownCapture={event => {
          if (onSubmit && !event.nativeEvent.isComposing && event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            event.stopPropagation();
            onSubmit();
          }
        }}>
        {children}
        <EditorContent editor={editor} className="rich-editor" />
      </div>
    </>
  );
}
