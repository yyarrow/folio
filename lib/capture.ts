import { extractTags } from "./notes";
import type { Note, PageContext } from "./types";

export const MAX_SELECTION_LENGTH = 12_000;

// Injected by value in both browsers. Keep all conversion helpers inside this function.
export function selectionToMarkdown(): string {
  const selection = window.getSelection();
  if (!selection) return "";
  const plain = () => selection.toString().trim();
  if (!selection.rangeCount || selection.isCollapsed) return plain();

  const range = selection.getRangeAt(0);
  const block = /^(ARTICLE|ASIDE|BLOCKQUOTE|BODY|DIV|FIGCAPTION|FIGURE|FOOTER|H[1-6]|HEADER|MAIN|NAV|OL|P|PRE|SECTION|TABLE|TBODY|TFOOT|THEAD|TR|UL)$/;
  // Traverse the live range so partially selected marks and CSS visibility survive.
  let root = range.commonAncestorContainer;
  while (root.parentElement && !block.test(root.nodeName)) root = root.parentElement;
  if (root instanceof Element) root = root.closest("a[href], blockquote, ol, ul, pre") ?? root;

  function render(node: Node, literal = false): string {
    if (!range.intersectsNode(node)) return "";
    if (node.nodeType === Node.TEXT_NODE) {
      const text = (node.nodeValue ?? "").slice(
        node === range.startContainer ? range.startOffset : 0,
        node === range.endContainer ? range.endOffset : undefined,
      );
      return literal ? text : text.replace(/\s+/g, " ");
    }
    if (!(node instanceof Element)) return "";
    if (node.matches("script, style, noscript, template, img, [hidden], [aria-hidden=true]")) return "";
    const style = getComputedStyle(node);
    if (style.display === "none" || style.visibility === "hidden" || style.contentVisibility === "hidden") return "";

    const tag = node.tagName;
    if (tag === "BR") return "\n";
    if (!literal && tag === "TR") {
      return Array.from(node.children)
        .filter((cell) => cell.matches("td, th") && range.intersectsNode(cell))
        .map((cell) => render(cell).trim().replace(/\s*\n\s*/g, " "))
        .join(" | ");
    }
    if (!literal && (tag === "UL" || tag === "OL")) {
      let start = Number(node.getAttribute("start")?.trim() || 1);
      if (!Number.isFinite(start)) start = 1;
      const items: string[] = [];
      for (const [index, child] of Array.from(node.children).entries()) {
        const item = render(child).trim();
        if (!item) continue;
        const prefix = tag === "UL" ? "- " : `${start + index}. `;
        items.push(prefix + item.replace(/\n/g, "\n" + " ".repeat(prefix.length)));
      }
      return items.join("\n");
    }

    const verbatim = literal || tag === "PRE" || tag === "CODE";
    let value = "";
    let afterBlock = false;
    for (const child of node.childNodes) {
      const part = render(child, verbatim);
      if (!part) continue;
      if (verbatim) {
        value += part;
        continue;
      }
      const isBlock = block.test(child.nodeName);
      if (isBlock || afterBlock) {
        if (!part.trim()) continue;
        const gap = tag === "LI" || tag === "TABLE" || child.nodeName === "TR" ? "\n" : "\n\n";
        value = value.trimEnd();
        value += (value ? gap : "") + part.trimStart();
      } else if (part === "\n") {
        value = value.replace(/ +$/, "") + "\n";
      } else {
        value += /[ \n]$/.test(value) ? part.trimStart() : part;
      }
      afterBlock = isBlock;
    }
    if (literal) return value;
    const text = value.trim();
    if (!text) return value;
    if (tag === "PRE" || tag === "CODE") {
      let width = tag === "PRE" ? 3 : 1;
      for (const run of value.matchAll(/`+/g)) width = Math.max(width, run[0].length + 1);
      const fence = "`".repeat(width);
      if (tag === "PRE") return fence + "\n" + value.replace(/\n$/, "") + "\n" + fence;
      const pad = width > 1 || (value.startsWith(" ") && value.endsWith(" ")) ? " " : "";
      return fence + pad + value + pad + fence;
    }
    if (/^H[1-6]$/.test(tag)) return "#".repeat(Number(tag[1])) + " " + text;
    if (tag === "BLOCKQUOTE") return text.replace(/^/gm, "> ");

    const wrap = (start: string, end = start, content = text) =>
      (value.startsWith(" ") ? " " : "") + start + content + end + (value.endsWith(" ") ? " " : "");
    // Keep nested emphasis delimiters distinct at a shared boundary.
    if (tag === "B" || tag === "STRONG") return wrap(text.endsWith("*") ? "__" : "**");
    if (tag === "I" || tag === "EM") return wrap(text.startsWith("**") || text.endsWith("**") ? "_" : "*");
    if (tag === "DEL" || tag === "S" || tag === "STRIKE") return wrap("~~");
    if (tag === "A" && node.hasAttribute("href")) {
      try {
        const url = new URL(node.getAttribute("href")!, document.baseURI);
        if (["http:", "https:", "mailto:"].includes(url.protocol)) {
          const href = url.href.replaceAll("(", "%28").replaceAll(")", "%29");
          const label = text.replace(/^#{1,6} +/gm, "").replace(/\s+/g, " ").replace(/[\[\]]/g, "\\$&");
          return wrap("[", "](" + href + ")", label);
        }
      } catch {
        // Malformed destinations still have readable link text.
      }
    }
    return value;
  }

  return render(root).trim() || plain();
}

// Protected pages and cross-origin frames may deny activeTab access.
export async function executeInPage<Args extends unknown[], Result>(
  tabId: number, func: (...args: Args) => Result, args: Args, frameId = 0,
): Promise<Result | undefined> {
  try {
    if (import.meta.env.FIREFOX) {
      const code = `(${func.toString()})(...${JSON.stringify(args)})`;
      const results = await browser.tabs.executeScript(tabId, { code, frameId });
      return results?.[0];
    }
    const results = await browser.scripting.executeScript({
      target: { tabId, frameIds: [frameId] }, func, args,
    });
    return results[0]?.result;
  } catch {
    return undefined;
  }
}

export async function readSelection(tabId: number, frameId?: number): Promise<string | undefined> {
  const text = await executeInPage(tabId, selectionToMarkdown, [], frameId);
  return text?.slice(0, MAX_SELECTION_LENGTH) || undefined;
}

export interface Capture extends PageContext {
  thought?: string;
  linkUrl?: string;
  srcUrl?: string;
  label?: string;
}

export function buildCaptureNote(
  { title, url, selection, thought, linkUrl, srcUrl, label }: Capture,
  id: string, now: string, imageLabel: string,
): Note {
  const selected = selection?.trim().slice(0, MAX_SELECTION_LENGTH) || undefined;
  const link = (text: string, href: string) => {
    const escaped = text.replace(/\s+/g, " ").replace(/[\[\]]/g, "\\$&");
    return `[${escaped}](${href.replaceAll("(", "%28").replaceAll(")", "%29")})`;
  };
  let content = thought?.trim() ?? "";
  if (!selected && srcUrl && /^https?:/i.test(srcUrl)) {
    let name = label?.trim();
    if (!name) {
      try {
        name = new URL(srcUrl).pathname.split("/").pop();
        if (name) name = decodeURIComponent(name);
      } catch {
        // Keep a malformed filename as-is, or just the image label if the URL is invalid.
      }
    }
    content = link(name ? imageLabel + ": " + name : imageLabel, srcUrl);
  } else if (!selected && !srcUrl && linkUrl && /^(https?|mailto):/i.test(linkUrl)) {
    content = label?.trim() ? link(label.trim(), linkUrl) : linkUrl;
  }
  return {
    id, title, url, content, selection: selected, tags: extractTags(content),
    createdAt: now, updatedAt: now,
  };
}
