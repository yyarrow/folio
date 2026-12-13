import { lazy, Suspense } from "react";
import type { RichEditorProps } from "../../lib/editor/RichEditor";

export type { EditorHandle } from "../../lib/editor/RichEditor";

// Let the panel paint and start loading local notes while Tiptap loads.
const Editor = lazy(() => import("../../lib/editor/RichEditor").then(module => ({ default: module.RichEditor })));

export function RichEditor(props: RichEditorProps) {
  return (
    <Suspense fallback={<div className="note-md hint">{props.value || props.placeholder}</div>}>
      <Editor {...props} />
    </Suspense>
  );
}
