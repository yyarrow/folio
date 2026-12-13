"use client";

import { useEffect } from "react";
import { RichEditor } from "@/lib/editor/RichEditor";
import { renderMarkdown } from "@/lib/markdown";
import { displayDomain, extractTags } from "@/lib/notes";
import type { PageContext } from "@/lib/types";
import { useI18n } from "./i18n-provider";

interface NoteEditorProps {
  heading: string;
  status?: string;
  value: string;
  context?: PageContext;
  placeholder: string;
  onChange(value: string): void;
  onClose(): void;
  onSubmit?: () => void;
  submitLabel?: string;
  submitDisabled?: boolean;
  onDelete?: () => void;
}

export default function NoteEditor({
  heading,
  status,
  value,
  context,
  placeholder,
  onChange,
  onClose,
  onSubmit,
  submitLabel,
  submitDisabled,
  onDelete,
}: NoteEditorProps) {
  const { t } = useI18n();
  const tags = extractTags(value);
  const characters = Array.from(value.trim()).length;

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previousOverflow; };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || (event.target instanceof Element && event.target.closest(".format-link, .format-more.open"))) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        event.stopPropagation();
        if (onSubmit && !submitDisabled) onSubmit();
        else onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose, onSubmit, submitDisabled]);

  const hasContext = Boolean(context?.url || context?.title || context?.selection);

  return (
    <div className="editor-sheet" role="dialog" aria-modal="true" aria-label={heading}>
      <header className="editor-bar">
        <button className="editor-close" onClick={onClose}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m15 5-7 7 7 7" />
          </svg>
          {t("editorBack")}
        </button>
        <div className="editor-title">
          <strong>{heading}</strong>
          {status && <span role="status">{status}</span>}
        </div>
        <div className="editor-actions">
          {onDelete && (
            <button className="editor-delete" title={t("delete")} aria-label={t("delete")} onClick={onDelete}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7" />
              </svg>
            </button>
          )}
          {onSubmit && (
            <button className="save-button" disabled={submitDisabled} onClick={onSubmit}>{submitLabel}</button>
          )}
        </div>
      </header>

      <RichEditor
        fullScreen
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        label={t("noteText")}
        t={t}
      >
        {hasContext && (
          <div className="editor-context">
            {context?.selection && <blockquote className="note-md">{renderMarkdown(context.selection)}</blockquote>}
            {context?.url ? (
              <a href={context.url} target="_blank" rel="noreferrer">
                ↗ {context.title || displayDomain(context.url)}
              </a>
            ) : context?.title ? <span>{context.title}</span> : null}
          </div>
        )}
      </RichEditor>

      <footer className="editor-footer">
        <div className="tag-preview">
          {tags.slice(0, 6).map((tag) => <span key={tag}>#{tag}</span>)}
          {!tags.length && <span className="hint">{t("tagHint")}</span>}
        </div>
        <span className="editor-count">{t("charCount", { count: characters })}</span>
      </footer>
    </div>
  );
}
