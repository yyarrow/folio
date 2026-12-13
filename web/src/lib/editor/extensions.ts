import { Extension, InputRule, textblockTypeInputRule } from "@tiptap/core";
import { Code } from "@tiptap/extension-code";
import { Highlight } from "@tiptap/extension-highlight";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { TableKit } from "@tiptap/extension-table";
import { Fragment, type Schema, Slice } from "@tiptap/pm/model";
import type { EditorProps } from "@tiptap/pm/view";
import { StarterKit } from "@tiptap/starter-kit";
import { safeUrl } from "./inline";
import { parseMarkdown } from "./markdown";

export const extensions = [
  StarterKit.configure({
    code: false,
    underline: false,
    trailingNode: false,
    link: { openOnClick: false, autolink: false, linkOnPaste: false, isAllowedUri: safeUrl },
  }),
  // Old notes can contain inline code inside other marks.
  Code.extend({ excludes: "code" }),
  Highlight,
  TaskList,
  TaskItem.configure({ nested: true }),
  TableKit,
  Extension.create({
    name: "folioInput",
    priority: 1100,
    addKeyboardShortcuts() {
      return { "Shift-Enter": () => this.editor.isActive("heading") };
    },
    addInputRules() {
      return [
        textblockTypeInputRule({ find: /^```$/, type: this.editor.schema.nodes.codeBlock! }),
        // "- " has already created a bullet by the time "[ ] " arrives.
        new InputRule({
          find: /^\[([ xX]?)\]\s$/,
          handler: ({ state, range, chain, match }) => {
            if (state.selection.$from.node(-1).type.name !== "listItem") return null;
            chain().deleteRange(range).toggleTaskList()
              .updateAttributes("taskItem", { checked: match[1]?.toLowerCase() === "x" }).run();
          },
        }),
      ];
    },
  }),
];

// CSSOM normally supplies rgb(a). Also accept hex and common named highlighters.
function isHighlight(color: string) {
  const hex = /^#([\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.exec(color)?.[1];
  let channels: number[];
  if (hex) {
    const expanded = hex.length < 5 ? hex.replace(/./g, "$&$&") : hex;
    channels = expanded.match(/../g)!.map(pair => parseInt(pair, 16));
    if (channels.length === 4) channels[3] = channels[3]! / 255;
  } else if (/^rgba?\(/i.test(color)) {
    channels = (color.match(/[\d.]+%?/g) ?? []).map((value, i) =>
      value.endsWith("%") ? parseFloat(value) * (i === 3 ? 0.01 : 2.55) : Number(value));
  } else {
    return /^(yellow|gold|lime|cyan|aqua|magenta|orange|pink|lightyellow|lightgreen|lightskyblue)$/i.test(color);
  }
  const rgb = channels.slice(0, 3);
  const alpha = channels[3] ?? 1;
  const max = Math.max(...rgb);
  const min = Math.min(...rgb);
  const chroma = max - min;
  const saturation = chroma / (255 - Math.abs(max + min - 255));
  // Keep pastel highlighters while rejecting dark surfaces and near-neutrals.
  return alpha >= 0.3 && max >= 70 && chroma >= 16 && saturation >= 0.2;
}

export function plainParagraphs(schema: Schema, text: string) {
  return Fragment.fromArray(text.split(/\r\n?|\n/).map(line =>
    schema.nodes.paragraph!.create(null, line ? schema.text(line) : null)));
}

// The schema takes care of unsupported nodes, fonts, colors and sizes. Normalize
// clipboard conventions that don't have semantic HTML equivalents first.
export const clipboard: EditorProps = {
  clipboardTextParser(text, context) {
    const { schema } = context.doc.type;
    try {
      const doc = schema.nodeFromJSON(parseMarkdown(text));
      doc.check();
      return Slice.maxOpen(doc.content);
    } catch {
      return Slice.maxOpen(plainParagraphs(schema, text));
    }
  },
  transformPastedHTML(html) {
    const template = document.createElement("template");
    template.innerHTML = html;
    const root = template.content;
    for (const item of root.querySelectorAll("ul > li")) {
      const box = item.querySelector('input[type="checkbox"], [role="checkbox"], .checkbox-on, .checkbox-off');
      const ownBox = box?.closest("li") === item ? box : null;
      if (!ownBox && !item.hasAttribute("data-checked")) continue;
      item.parentElement!.setAttribute("data-type", "taskList");
      item.setAttribute("data-type", "taskItem");
      if (ownBox) {
        item.setAttribute("data-checked", String(ownBox.matches("[checked], [aria-checked=true], .checkbox-on")));
        ownBox.replaceWith(...ownBox.childNodes);
      }
      // TaskItem reads only its first div. Include sibling lists and labels.
      const body = document.createElement("div");
      body.append(...item.childNodes);
      item.append(body);
    }
    for (const span of root.querySelectorAll("span")) {
      if (isHighlight(span.style.backgroundColor)) {
        const mark = document.createElement("mark");
        mark.append(...span.childNodes);
        span.append(mark);
      }
    }
    for (const link of root.querySelectorAll("a")) {
      for (const name of link.getAttributeNames()) if (name !== "href") link.removeAttribute(name);
    }
    return template.innerHTML;
  },
};
