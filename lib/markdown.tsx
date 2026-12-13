import type { JSONContent } from "@tiptap/core";
import { Fragment, type ReactNode } from "react";
import { parseMarkdown } from "./editor/markdown";

export interface MarkdownOptions {
  onTagClick?: (tag: string) => void;
}

export function renderMarkdown(source: string, { onTagClick }: MarkdownOptions = {}): ReactNode {
  if (!source?.trim()) return null;

  function render(node: JSONContent, key: number): ReactNode {
    const children = node.content ?? [];
    const attrs = node.attrs;
    switch (node.type) {
      case "text": {
        let result: ReactNode = node.text;
        for (const mark of [...(node.marks ?? [])].reverse()) {
          switch (mark.type) {
            case "code": result = <code>{result}</code>; break;
            case "bold": result = <strong>{result}</strong>; break;
            case "italic": result = <em>{result}</em>; break;
            case "strike": result = <del>{result}</del>; break;
            case "highlight": result = <mark>{result}</mark>; break;
            case "link":
              result = <a href={mark.attrs!.href} target="_blank" rel="noreferrer noopener">{result}</a>;
              break;
            case "tag":
              result = onTagClick ? (
                <button type="button" className="md-tag" onClick={event => {
                  event.stopPropagation();
                  onTagClick(node.text!.slice(1).toLocaleLowerCase());
                }}>{result}</button>
              ) : <span className="md-tag">{result}</span>;
              break;
          }
        }
        return <Fragment key={key}>{result}</Fragment>;
      }
      case "hardBreak": return <br key={key} />;
      case "horizontalRule": return <hr key={key} />;
      case "heading": return <p key={key} className={"md-h md-h" + attrs!.level}>{children.map(render)}</p>;
      case "paragraph": return <p key={key}>{children.map(render)}</p>;
      case "codeBlock":
        return <pre key={key}><code className={attrs?.language ? "language-" + attrs.language : undefined}>{children[0]?.text}</code></pre>;
      case "blockquote": return <blockquote key={key}>{body(children)}</blockquote>;
      case "bulletList": return <ul key={key}>{children.map(render)}</ul>;
      case "orderedList": return <ol key={key} start={attrs?.start === 1 ? undefined : attrs?.start}>{children.map(render)}</ol>;
      case "listItem": return <li key={key}>{body(children)}</li>;
      case "taskList": return <ul key={key} data-type="taskList">{children.map(render)}</ul>;
      case "taskItem":
        return (
          <li key={key} data-checked={attrs?.checked}>
            <input type="checkbox" checked={attrs?.checked} disabled />
            <div>{body(children)}</div>
          </li>
        );
      case "table":
        return (
          <table key={key}>
            <thead>{render(children[0]!, 0)}</thead>
            <tbody>{children.slice(1).map(render)}</tbody>
          </table>
        );
      case "tableRow": return <tr key={key}>{children.map(render)}</tr>;
      case "tableHeader":
      case "tableCell": {
        const Cell = node.type === "tableHeader" ? "th" : "td";
        return <Cell key={key} style={{ textAlign: attrs?.align ?? undefined }}>{body(children)}</Cell>;
      }
    }
  }

  function body(children: JSONContent[]) {
    return children.length === 1 && children[0]!.type === "paragraph"
      ? children[0]!.content?.map(render) : children.map(render);
  }

  return parseMarkdown(source, true).content!.map(render);
}
