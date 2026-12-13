import { useEffect, useEffectEvent, useState } from "react";
import { extractTags } from "../notes";
import type { Note } from "../types";

export function useNoteDraft(note: Note | undefined, persist: (note: Note) => Promise<void>) {
  // A clean editor reads the current note directly, including changes from sync.
  // Only a user edit (or a recovered unsaved draft) creates a local copy.
  const [edit, setEdit] = useState<{ value: string } | null>(null);
  const dirty = edit !== null;
  const value = edit?.value ?? note?.content ?? "";
  const content = value.trim();
  const status = !dirty || !note || value === note.content || content === note.content
    ? "saved" : !content && !note.selection && !note.url ? "empty" : "pending";

  function onChange(value: string) {
    setEdit(value === note?.content ? null : { value });
  }

  async function flush() {
    if (!note || status !== "pending") return false;
    await persist({ ...note, content, tags: extractTags(content), updatedAt: new Date().toISOString() });
    // A save may finish after another edit or after opening another note.
    setEdit(current => current === edit ? null : current);
    return true;
  }

  const flushLatest = useEffectEvent(flush);
  useEffect(() => {
    if (status !== "pending") return;
    const timer = window.setTimeout(() => void flushLatest(), 700);
    const onHidden = () => { if (document.visibilityState === "hidden") void flushLatest(); };
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onHidden);
    };
  }, [edit, status]);

  return { value, status, onChange, flush, reset: () => setEdit(null) };
}
