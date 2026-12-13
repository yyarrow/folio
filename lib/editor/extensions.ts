import { Extension, InputRule, textblockTypeInputRule } from "@tiptap/core";
import { Code } from "@tiptap/extension-code";
import { Highlight } from "@tiptap/extension-highlight";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { TableKit } from "@tiptap/extension-table";
import { Slice } from "@tiptap/pm/model";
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

// The schema takes care of unsupported nodes, fonts, colors and sizes. Normalize
// clipboard conventions that don't have semantic HTML equivalents first.
export const clipboard: EditorProps = {
  clipboardTextParser(text, context) {
    const doc = context.doc.type.schema.nodeFromJSON(parseMarkdown(text));
    return Slice.maxOpen(doc.content);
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
      const color = span.style.backgroundColor;
      if (color && color !== "transparent" && color !== "rgba(0, 0, 0, 0)") {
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
