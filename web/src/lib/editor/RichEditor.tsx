"use client";

import { EditorContent, useEditor } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import { type ReactNode, type Ref, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { clipboard, extensions } from "./extensions";
import { parseMarkdown, serializeMarkdown } from "./markdown";
import { Toolbar, type Translate } from "./Toolbar";

export interface EditorHandle {
  focus(): void;
}

export interface RichEditorProps {
  ref?: Ref<EditorHandle>;
  value: string;
  onChange(value: string): void;
  onSubmit?: () => void;
  placeholder: string;
  label: string;
  t: Translate;
  fullScreen?: boolean;
  autoFocus?: boolean;
  children?: ReactNode;
}

export function RichEditor({ ref, value, onChange, onSubmit, placeholder, label, t, fullScreen, autoFocus, children }: RichEditorProps) {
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
    autofocus: fullScreen || autoFocus ? "end" : false,
    onUpdate({ editor }) {
      current.current = serializeMarkdown(editor.getJSON());
      onChange(current.current);
    },
  });

  useImperativeHandle(ref, () => ({ focus: () => editor?.commands.focus("end") }), [editor]);

  // Only replace external changes (restored draft, full-screen edits or reset).
  // Re-parsing our own updates would move the cursor and disrupt IME input.
  useEffect(() => {
    if (!editor || value === current.current) return;
    current.current = value;
    editor.chain().setMeta("addToHistory", false).setContent(parseMarkdown(value), { emitUpdate: false }).run();
  }, [editor, value]);

  return (
    <>
      {editor && (fullScreen ? <Toolbar editor={editor} t={t} /> : (
        <BubbleMenu editor={editor} appendTo={document.body} updateDelay={80} className="format-bubble">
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
