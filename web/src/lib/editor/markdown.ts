import type { JSONContent } from "@tiptap/core";
import { parseInline, serializeInline } from "./inline";

const FENCE = /^\s{0,3}(`{3,})(.*)$/;
const HR = /^\s{0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*)$/;
const QUOTE = /^\s{0,3}>\s?(.*)$/;
const LIST = /^(\s*)(?:[-*+]|(\d{1,9})[.)])\s+(.*)$/;
const TASK = /^\[([ xX]?)\](?:\s+|$)/;

function startsBlock(line: string) {
  return FENCE.test(line) || HR.test(line) || HEADING.test(line) || QUOTE.test(line) || LIST.test(line);
}

function cells(line: string) {
  return line.trim().replace(/^\||(?<!\\)\|$/g, "").split(/(?<!\\)\|/).map(cell => cell.trim().replace(/\\\|/g, "|"));
}

function tableHeader(line: string, next?: string) {
  if (!next || !line.includes("|") || !next.includes("|")) return;
  const separators = cells(next);
  if (!separators.every(s => /^:?-+:?$/.test(s)) || cells(line).length !== separators.length) return;
  return separators.map(s => s.startsWith(":") ? s.endsWith(":") ? "center" : "left" : s.endsWith(":") ? "right" : null);
}

function listMarker(line: string) {
  const match = LIST.exec(line);
  if (!match) return;
  const [, indent, number, rest] = match;
  const task = number ? null : TASK.exec(rest!);
  return {
    indent: indent!.length,
    type: number ? "orderedList" : task ? "taskList" : "bulletList",
    start: Number(number),
    checked: task?.[1]?.toLowerCase() === "x",
    text: rest!.slice(task?.[0].length ?? 0),
  };
}

function blocks(lines: string[], tags: boolean, depth = 0): JSONContent[] {
  const out: JSONContent[] = [];
  function paragraph(rows: string[]): JSONContent {
    const content: JSONContent[] = [];
    rows.forEach((row, i) => {
      if (i) content.push({ type: "hardBreak" });
      content.push(...parseInline(row, tags));
    });
    return { type: "paragraph", content };
  }
  // Put an upper bound on recursion for hostile or accidentally huge pastes.
  if (depth > 32) return [paragraph(lines)];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i++]!;
    if (!line.trim()) continue;
    const fence = FENCE.exec(line);
    const heading = HEADING.exec(line);
    const first = listMarker(line);
    const align = tableHeader(line, lines[i]);
    if (fence) {
      const code = [];
      const close = new RegExp("^\\s*`{" + fence[1]!.length + ",}\\s*$");
      while (i < lines.length && !close.test(lines[i]!)) code.push(lines[i++]!);
      i++;
      const text = code.join("\n");
      out.push({
        type: "codeBlock", attrs: { language: fence[2]!.trim() || null },
        content: text ? [{ type: "text", text }] : [],
      });
    } else if (HR.test(line)) {
      out.push({ type: "horizontalRule" });
    } else if (heading) {
      out.push({ type: "heading", attrs: { level: heading[1]!.length }, content: parseInline(heading[2]!, tags) });
    } else if (QUOTE.test(line)) {
      const quoted = [line.replace(QUOTE, "$1")];
      while (i < lines.length && QUOTE.test(lines[i]!)) quoted.push(lines[i++]!.replace(QUOTE, "$1"));
      out.push({ type: "blockquote", content: blocks(quoted, tags, depth + 1) });
    } else if (first) {
      const items: JSONContent[] = [];
      let marker = first;
      while (true) {
        const continuation: string[] = [];
        while (i < lines.length && lines[i]!.trim() && lines[i]!.search(/\S/) > first.indent) {
          continuation.push(lines[i++]!.replace(/^\s{1,2}/, ""));
        }
        const content = [paragraph([marker.text])];
        if (continuation.length) {
          const children = blocks(continuation, tags, depth + 1);
          if (children[0]?.type === "paragraph") {
            content[0]!.content!.push({ type: "hardBreak" }, ...children.shift()!.content!);
          }
          content.push(...children);
        }
        const task = first.type === "taskList";
        items.push({
          type: task ? "taskItem" : "listItem", attrs: task ? { checked: marker.checked } : undefined, content,
        });
        const next = lines[i] && listMarker(lines[i]!);
        if (!next || next.indent !== first.indent || next.type !== first.type) break;
        marker = next;
        i++;
      }
      out.push({
        type: first.type, attrs: first.type === "orderedList" ? { start: first.start } : undefined, content: items,
      });
    } else if (align) {
      i++;
      const rows = [cells(line)];
      while (i < lines.length && lines[i]!.includes("|") && !startsBlock(lines[i]!)) rows.push(cells(lines[i++]!));
      out.push({
        type: "table",
        content: rows.map((row, index) => ({
          type: "tableRow",
          content: align.map((value, col) => ({
            type: index ? "tableCell" : "tableHeader", attrs: { align: value },
            content: [paragraph([row[col] ?? ""])],
          })),
        })),
      });
    } else {
      const para = [line];
      while (i < lines.length && lines[i]!.trim() && !startsBlock(lines[i]!) && !tableHeader(lines[i]!, lines[i + 1])) {
        para.push(lines[i++]!);
      }
      out.push(paragraph(para));
    }
  }
  return out.length ? out : [paragraph([])];
}

export function parseMarkdown(source: string, tags = false): JSONContent {
  return { type: "doc", content: blocks(source.replace(/\r\n?/g, "\n").split("\n"), tags) };
}

function escapeBlock(line: string, i: number, lines: string[]) {
  if (i && tableHeader(lines[i - 1]!, line)) return line.replace("-", "\\-");
  return startsBlock(line) ? line.replace(/^(\s*\d*)/, "$1\\") : line;
}

function table(rows: JSONContent[]) {
  // GFM has no merged cells. Reserve every covered slot, retaining text only
  // in the top-left cell of each span.
  const grid: (JSONContent | null)[][] = rows.map(() => []);
  let width = 0;
  rows.forEach((row, r) => {
    let col = 0;
    for (const cell of row.content ?? []) {
      while (grid[r]![col] !== undefined) col++;
      const across = Math.max(1, Number(cell.attrs?.colspan) || 1);
      const down = Math.max(1, Number(cell.attrs?.rowspan) || 1);
      for (let y = r; y < Math.min(rows.length, r + down); y++) {
        for (let x = col; x < col + across; x++) grid[y]![x] = null;
      }
      grid[r]![col] = cell;
      col += across;
      width = Math.max(width, col);
    }
  });

  const line = (value: (column: number) => string) =>
    "| " + Array.from({ length: width }, (_, i) => value(i)).join(" | ") + " |";
  const lines = grid.map(row => line(i => {
    const cell = row[i];
    return cell ? serializeMarkdown(cell).replace(/\n+/g, " ").replace(/\|/g, "\\|") : "";
  }));
  lines.splice(1, 0, line(i => {
    const align = grid[0]![i]?.attrs?.align;
    return (align === "left" || align === "center" ? ":" : "") + "---"
      + (align === "right" || align === "center" ? ":" : "");
  }));
  return lines.join("\n");
}

export function serializeMarkdown(node: JSONContent): string {
  const children = node.content ?? [];
  switch (node.type) {
    case "paragraph":
      return serializeInline(children).split("\n").map(escapeBlock).join("\n");
    case "heading":
      return "#".repeat(node.attrs!.level) + " " + serializeInline(children).replace(/\n/g, " ");
    case "horizontalRule":
      return "---";
    case "codeBlock": {
      const value = children[0]?.text ?? "";
      const width = Math.max(3, ...Array.from(value.matchAll(/^\s*(`+)\s*$/gm), m => m[1]!.length + 1));
      const fence = "`".repeat(width);
      return fence + (node.attrs?.language || "") + "\n" + value + "\n" + fence;
    }
    case "blockquote":
      return children.map(serializeMarkdown).join("\n\n").split("\n").map(line => line ? "> " + line : ">").join("\n");
    case "bulletList":
    case "orderedList":
    case "taskList":
      return children.map((item, index) => {
        const marker = node.type === "orderedList" ? (node.attrs!.start + index) + ". "
          : item.type === "taskItem" ? (item.attrs?.checked ? "- [x] " : "- [ ] ") : "- ";
        const body = item.content!.map(serializeMarkdown).join("\n");
        const prefix = node.type === "bulletList" && TASK.test(body) ? "- \\" : marker;
        return prefix + body.replace(/\n/g, "\n  ");
      }).join("\n");
    case "table":
      return table(children);
    default:
      return children.map(serializeMarkdown).filter(block => block.trim()).join("\n\n");
  }
}
