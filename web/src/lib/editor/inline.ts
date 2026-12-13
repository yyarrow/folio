import type { JSONContent } from "@tiptap/core";

type Mark = NonNullable<JSONContent["marks"]>[number];
const TAG_AT = /(?<![\p{Script=Latin}\p{N}_&/#])#([\p{L}\p{N}_-]+)/guy;
const WORD = /[\p{L}\p{N}_]/u;
const URL_END = /[\s<>。，；：！？）（」「、\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const PUNCT = /[!-/:-@[-`{-~]/;
const marks: Record<string, string> = {
  "**": "bold", "__": "bold", "*": "italic", "_": "italic", "~~": "strike", "==": "highlight",
};

export function safeUrl(raw: string): boolean {
  try {
    return ["http:", "https:", "mailto:"].includes(new URL(raw).protocol);
  } catch {
    return false;
  }
}

function bareUrlEnd(text: string, from = 0) {
  let end = from;
  let open = 0;
  for (let i = from; i < text.length && !URL_END.test(text[i]!); i++) {
    const char = text[i]!;
    if (char === "(") open++;
    if (char === ")" && open) open--;
    else if (/[.,;:!?)]/.test(char)) continue;
    end = i + 1;
  }
  return end;
}

// Code span padding is significant when the content consists entirely of spaces.
function paddedCode(text: string) {
  return text.startsWith(" ") && text.endsWith(" ") && /[^ ]/.test(text);
}

// Keep balanced URL parentheses readable. An unmatched one can end a link
// destination too soon or swallow the closing parenthesis.
function linkTarget(href: string) {
  let depth = 0;
  for (const char of href) {
    if (char === "(") depth++;
    if (char === ")" && --depth < 0) break;
  }
  return depth === 0 ? href : href.replace(/\(/g, "%28").replace(/\)/g, "%29");
}

function escaped(text: string, pos: number) {
  let start = pos;
  while (text[start - 1] === "\\") start--;
  return (pos - start) % 2 !== 0;
}

// The list renderer and editor share the tokenizer. Only the list needs tag
// buttons, so keep #tags as ordinary editable text in ProseMirror.
export function parseInline(text: string, tags = false, active: Mark[] = [], literals?: Set<number>): JSONContent[] {
  const out: JSONContent[] = [];
  let plain = 0;
  const flush = (end: number) => {
    if (plain >= end) return;
    const last = out[out.length - 1];
    if (last?.marks === active) last.text += text.slice(plain, end);
    else out.push({ type: "text", text: text.slice(plain, end), marks: active });
  };
  const bodyEnd = literals ? text.trimEnd().length : 0;
  const noLink = active.some(mark => mark.type === "link");
  // Don't rescan the rest of a long note for every unclosed marker.
  const exhausted = new Set<string>();
  function closer(marker: string, start: number): number {
    if (exhausted.has(marker)) return -1;
    let pos = start;
    while ((pos = text.indexOf(marker, pos)) >= 0) {
      const before = text[pos - 1]!;
      const after = text[pos + marker.length];
      if (pos > start && !/\s/.test(before) && !escaped(text, pos)
        && !(marker[0] === "_" && after && WORD.test(after))
        && !(marker.length === 1 && ((before === marker && !escaped(text, pos - 1)) || after === marker))) {
        // In **bold *italic*** the first of the three stars closes the italic.
        if (marker === "**" && after === "*" && text.slice(start, pos).includes("*")) return pos + 1;
        return pos;
      }
      pos++;
    }
    exhausted.add(marker);
    return -1;
  }

  for (let i = 0; i < text.length;) {
    const c = text[i]!;
    const prev = text[i - 1];
    // When checking literal text, continue from the escaped character so
    // nested syntax exposed by removing an outer delimiter is checked too.
    if (c === "\\" && text[i + 1] && PUNCT.test(text[i + 1]!)) {
      if (literals) { literals.add(i++); continue; }
      flush(i);
      plain = ++i;
      i++;
      continue;
    }
    if (c === "`") {
      let size = 1;
      while (text[i + size] === c) size++;
      const end = text.indexOf(c.repeat(size), i + size);
      if (end > i + size) {
        if (literals) { literals.add(i++); continue; }
        let code = text.slice(i + size, end);
        if (paddedCode(code)) code = code.slice(1, -1);
        if (code) {
          flush(i);
          out.push({ type: "text", text: code, marks: [...active, { type: "code" }] });
          plain = end + size;
        }
        i = end + size;
      } else i += size;
      continue;
    }
    if ("*_~=".includes(c) && active.length < 8) {
      // A character at the edge can combine with the closing delimiter.
      if (literals && active.some(mark => {
        const delimiter = delimiters[mark.type];
        if (delimiter?.[0] !== c) return false;
        if (text[i + 1] === c || i + 1 === bodyEnd) return true;
        // A spare star in a bold delimiter can start or end italic text.
        return prev === "*" && c === "*" || delimiter.length === 1 && (!prev || !/\s/.test(prev));
      })) {
        literals.add(i++);
        continue;
      }
      const marker = text[i + 1] === c ? c + c : c;
      const start = i + marker.length;
      if (marks[marker] && text[start] && !/\s/.test(text[start]!) && !(c === "_" && prev && WORD.test(prev))) {
        const end = closer(marker, start);
        if (end !== -1) {
          if (literals) { literals.add(i++); continue; }
          flush(i);
          const inner = text.slice(start, end);
          const nested = [...active, { type: marks[marker]! }];
          if (marker === "**" && inner.startsWith("*") && text[end + 2] === "*") {
            out.push(...parseInline(inner.slice(1), tags, [...nested, { type: "italic" }]));
            i = plain = end + 3;
          } else {
            out.push(...parseInline(inner, tags, nested));
            i = plain = end + marker.length;
          }
          continue;
        }
      }
      i += marker.length;
      continue;
    }
    if (c === "[" && !noLink && !exhausted.has("]")) {
      let close = text.indexOf("]", i + 1);
      while (close >= 0 && escaped(text, close)) close = text.indexOf("]", close + 1);
      if (close === -1) exhausted.add("]");
      else if (close > i + 1 && text[close + 1] === "(") {
        let end = close + 2;
        let depth = 1;
        while (end < text.length) {
          if (text[end] === "(") depth++;
          if (text[end] === ")" && --depth === 0) break;
          end++;
        }
        const href = text.slice(close + 2, end).trim();
        if (end < text.length && safeUrl(href)) {
          if (literals) { literals.add(i++); continue; }
          flush(i);
          out.push(...parseInline(text.slice(i + 1, close), tags, [...active, { type: "link", attrs: { href } }]));
          i = plain = end + 1;
          continue;
        }
      }
    } else if (c === "h" && !noLink && !(prev && WORD.test(prev)) && /^https?:\/\//.test(text.slice(i, i + 8))) {
      const end = bareUrlEnd(text, i);
      const href = text.slice(i, end);
      if (href.length > 8 && safeUrl(href)) {
        flush(i);
        out.push({ type: "text", text: href, marks: [...active, { type: "link", attrs: { href } }] });
        i = plain = end;
        continue;
      }
    } else if (tags && c === "#") {
      TAG_AT.lastIndex = i;
      const tag = TAG_AT.exec(text);
      if (tag) {
        flush(i);
        out.push({ type: "text", text: tag[0], marks: [...active, { type: "tag" }] });
        i = plain = TAG_AT.lastIndex;
        continue;
      }
    }
    i++;
  }
  flush(text.length);
  return out;
}

// Escape actual syntax openers, not every occurrence of *, _, #, etc.
function literal(text: string, active: Mark[]) {
  if (!/[\\*_:~`=\[]/.test(text)) return text;
  const positions = new Set<number>();
  parseInline(text, false, active, positions);
  let result = "";
  let from = 0;
  for (const pos of positions) {
    result += text.slice(from, pos) + "\\";
    from = pos;
  }
  return result + text.slice(from);
}

const delimiters: Record<string, string> = { bold: "**", italic: "*", highlight: "==", strike: "~~" };

export function serializeInline(nodes: JSONContent[], active: Mark[] = []): string {
  // Group a continuous mark across changes to other marks. Start with the
  // longest run so e.g. ==a **bold** word== gets a single pair of ==.
  let result = "";
  for (let i = 0; i < nodes.length;) {
    const node = nodes[i]!;
    if (node.type === "hardBreak") {
      result += "\n";
      i++;
      continue;
    }
    const text = node.text ?? "";
    let outer: Mark | undefined;
    let end = i;
    for (const mark of node.marks ?? []) {
      // Code is always innermost. Formatting changes inside it must not be lost.
      if (mark.type === "code" && node.marks!.length > 1) continue;
      let j = i + 1;
      while (mark.type !== "code" && nodes[j]?.type === "text" && nodes[j]!.marks?.some(m =>
        m.type === mark.type && m.attrs?.href === mark.attrs?.href)) j++;
      if (j > end || (j === end && mark.type === "bold" && outer?.type !== "link")) {
        outer = mark;
        end = j;
      }
    }
    if (!outer) {
      result += literal(text, active);
      i++;
      continue;
    }
    if (outer.type === "code") {
      const width = Math.max(0, ...Array.from(text.matchAll(/`+/g), m => m[0].length)) + 1;
      const ticks = "`".repeat(width);
      result += ticks + (width > 1 || paddedCode(text) ? " " + text + " " : text) + ticks;
    } else {
      const inner = serializeInline(nodes.slice(i, end).map(n => ({
        ...n, marks: n.marks?.filter(m => m.type !== outer!.type),
      })), [...active, outer]);
      if (outer.type === "link") {
        const href = linkTarget(outer.attrs!.href);
        const next = nodes[end];
        const bare = inner === href && /^https?:\/\//.test(href) && !WORD.test(result.slice(-1))
          && !next?.marks?.length && bareUrlEnd(href + (next?.text ?? "")) === href.length;
        result += bare ? href : "[" + inner.replace(/\]/g, "\\]") + "](" + href + ")";
      } else {
        const marker = delimiters[outer.type]!;
        const body = inner.trim();
        result += body ? inner.replace(body, () => marker + body + marker) : inner;
      }
    }
    i = end;
  }
  return result;
}
