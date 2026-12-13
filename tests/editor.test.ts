// @vitest-environment happy-dom
import { Editor } from "@tiptap/core";
import { afterAll, describe, expect, test, vi } from "vitest";
import { clipboard, extensions } from "../lib/editor/extensions";
import { parseMarkdown, serializeMarkdown } from "../lib/editor/markdown";

const editor = new Editor({ extensions, editorProps: clipboard, enablePasteRules: false });
afterAll(() => editor.destroy());

function roundTrip(source: string) {
  // Go through the real schema, including mark ordering, attributes and text merging.
  editor.commands.setContent(parseMarkdown(source), { emitUpdate: false, errorOnInvalidContent: true });
  editor.state.doc.check();
  const result = serializeMarkdown(editor.getJSON());
  expect(serializeMarkdown(parseMarkdown(source))).toBe(result);
  return result;
}

describe("Folio Markdown round trip", () => {
  const unchanged = [
    "", "plain text", "one\ntwo\nthree", "one\n\ntwo", "one  \ntwo ", "  indented",
    "读书#标签 和 #笔记", "#标签\n#第二行", "#tag", "a #foo_bar #foo-2", "x#not_a_tag", "##not-heading",
    "https://example.org", "see https://a.co/a_b?q=1&y=2#anchor.", "http://a.co/x，中文",
    "[label](https://example.com/#a)", "[**bold**](mailto:a@b.co)", "[x](javascript:alert(1))",
    "# Heading", "## H2", "### H3", "#### H4", "##### H5", "###### H6",
    "***both***", "**outer *inner***", "**bold `code`**", "==highlight *italic*==", "[a *link*](https://a.co/q(1))",
    "- \\[ ] plain", "- [ ] one\n  next", "5. a\n  1. b\n6. c", "- [x] a\n  - b\n  - c",
    "| Code |\n| --- |\n| `a \\| b` |", "https://a.co/abc#tag", "\\**unformatted**",
    "# Heading #tag\n\nbody", "中文 **重点** 和 *强调*", "~~strike~~", "==highlight==",
    "**outer *inner* end**", "==a **bold** word==", "`**literal** #tag`", "**a** *b* ~~c~~ ==d==",
    "- first\n- second", "3. third\n4. fourth", "- a\n  - b\n    - c\n- d",
    "1. a\n  - b\n  - c\n2. d", "- [ ] todo\n- [x] done", "- [x] a\n  - [ ] b",
    "- a\n  1. b\n    - [ ] c", "> quote\n> **bold**", "> # Heading\n>\n> text",
    "```\n**literal** #tag\n```", "```ts\nconst x = 1;\n\n```", "---",
    "| A | B |\n| --- | --- |\n| **bold** | #tag |", "| a | b |\n| :--- | ---: |\n| x \\| y | z |",
    "unclosed **", "**unclosed", "2 * 3 * 4", "snake_case_words", "foo_bar_baz #baz",
    "a \\ path", "C:\\notes\\file", "[brackets]", "a+b - c = d", "<script>literal</script>",
    "literal \\*stars*", "\\# Heading", "1\\. literal", "\\> plain", "hello\n\\- literal",
  ];
  test.each(unchanged)("preserves %j", (md) => {
    expect(roundTrip(md)).toBe(md);
  });

  // Canonical forms after an edit only. Blank lines at the edges are removed,
  // blocks use one blank line, and CR/CRLF become LF. Preserve paragraph spaces.
  // Bullets use -, nesting uses two spaces, ordered markers count up from the
  // first with a dot, checks use x, rules use ---, emphasis uses * and **.
  // Quotes use one space, fences close, and pipe tables get padded cells, a
  // header and three-dash separators. Redundant punctuation escapes and link
  // labels equal to bare HTTP(S) URLs are removed. Fences use the shortest
  // safe backtick run (at least three), with a blank line for empty code.
  const normalized = [
    ["a\r\nb\rc", "a\nb\nc"], ["\n\na\n\n\n\nb\n", "a\n\nb"],
    ["# H\ntext\n- item", "# H\n\ntext\n\n- item"], ["* a\n+ b", "- a\n- b"],
    ["- a\n    - b", "- a\n  - b"], ["2) a\n2) b", "2. a\n3. b"],
    ["- [X] check", "- [x] check"], ["***", "---"], ["___", "---"],
    ["__b__ _i_", "**b** *i*"], [">no space", "> no space"],
    ["```js\na()", "```js\na()\n```"], ["A|B\n---|---\n1|2", "| A | B |\n| --- | --- |\n| 1 | 2 |"],
    ["[https://example.org](https://example.org)", "https://example.org"],
    ["````ts\ncode\n````", "```ts\ncode\n```"], ["```\n```", "```\n\n```"],
    ["a \\* and \\!", "a * and !"], ["\\* and \\!", "\\* and !"],
  ];
  test.each(normalized)("normalizes %j", (md, expected) => {
    expect(roundTrip(md!)).toBe(expected);
    expect(roundTrip(expected!)).toBe(expected);
  });

  test.each(["**bold**", "*italic*", "==hi==", "~~gone~~", "`code`", "[link](https://example.org)",
    "a *nested **bold** word*", "# Heading", "> quote", "- item", "1. list", "---", "a|b\n---|---",
  ])("a literal %j does not become markup on reload", text => {
    const content = text.split("\n").flatMap((line, i) => [
      ...(i ? [{ type: "hardBreak" }] : []), { type: "text", text: line },
    ]);
    const source = serializeMarkdown({ type: "paragraph", content });
    editor.commands.setContent(parseMarkdown(source));
    expect(editor.state.doc.firstChild!.type.name).toBe("paragraph");
    expect(editor.state.doc.firstChild!.textContent).toBe(text.replace(/\n/g, ""));
    expect(editor.state.doc.firstChild!.firstChild!.marks).toHaveLength(0);
  });

  test("initial content and external replacements never emit updates", () => {
    const onUpdate = vi.fn();
    const instance = new Editor({ extensions, content: parseMarkdown("* old\r\n+ list"), onUpdate });
    instance.commands.setContent(parseMarkdown("__b__"), { emitUpdate: false });
    expect(onUpdate).not.toHaveBeenCalled();
    instance.commands.insertContent("!");
    expect(onUpdate).toHaveBeenCalledTimes(1);
    instance.destroy();
  });
});

describe("typing", () => {
  function type(text: string) {
    const { view } = editor;
    for (const char of text) {
      const { from, to } = view.state.selection;
      const insert = () => view.state.tr.insertText(char, from, to);
      if (!view.someProp("handleTextInput", handler => handler(view, from, to, char, insert))) {
        view.dispatch(insert());
      }
    }
  }

  test.each([
    ["# ", "heading"], ["## ", "heading"], ["- ", "bulletList"], ["1. ", "orderedList"],
    ["[] ", "taskList"], ["[ ] ", "taskList"], ["- [ ] ", "taskList"], ["> ", "blockquote"],
    ["```", "codeBlock"], ["---", "horizontalRule"],
  ])("converts %j", (text, expected) => {
    editor.commands.clearContent();
    type(text!);
    expect(editor.getJSON().content![0]!.type).toBe(expected);
  });

  test.each([["**x**", "bold"], ["==x==", "highlight"], ["~~x~~", "strike"]])("marks %j", (text, expected) => {
    editor.commands.clearContent();
    type(text!);
    expect(editor.getJSON().content![0]!.content![0]!.marks?.[0]?.type).toBe(expected);
  });
});

describe("clipboard", () => {
  function paste(html: string) {
    editor.commands.clearContent();
    editor.view.pasteHTML(html);
    return serializeMarkdown(editor.getJSON());
  }

  test("Notion lists and checkboxes", () => {
    expect(paste(`<h2 class="notion-h">Plan</h2>
      <ul class="to-do-list"><li><span class="checkbox checkbox-on"></span><b>Done</b></li>
      <li><input type="checkbox">Next</li></ul>`)).toBe("## Plan\n\n- [x] **Done**\n- [ ] Next");
  });

  test("Feishu spans retain marks but discard images and styling", () => {
    expect(paste(`<div class="lark"><p><span style="font-weight:700;color:red">中文</span>
      <span style="font-style:italic;font-size:25px">i</span>
      <span style="text-decoration:line-through">s</span>
      <span style="background-color:yellow">h</span><img src="data:,"></p></div>`))
      .toBe("**中文** *i* ~~s~~ ==h==");
    expect(editor.getHTML()).not.toMatch(/style=|class=|<img/);
  });

  test("Google Docs links, quotes, tables and code", () => {
    expect(paste(`<b style="font-weight:normal" id="docs-internal-guid"><blockquote><p>
      <a href="https://example.org" class="blue">visit</a>
      <a href="/local">local</a> <a href="javascript:bad()">unsafe</a></p></blockquote>
      <table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table>
      <pre><code class="language-js">foo()</code></pre></b>`))
      .toBe("> [visit](https://example.org) local unsafe\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n```js\nfoo()\n```");
    expect(editor.getHTML()).not.toMatch(/javascript:|class="blue"/);
  });

  test("keeps task labels and nested lists wrapped in divs", () => {
    expect(paste(`<ul><li><div role="checkbox" aria-checked="true"></div><div>Parent</div>
      <ul><li>Nested</li></ul></li></ul>`)).toBe("- [x] Parent\n  - Nested");
  });

  test.each(["# Heading", "- [ ] todo", "- a\n  - b", "1. a\n2. b", "> quote", "```py\ncode\n```"])(
    "pasting %j preserves the first block",
    md => {
      editor.commands.clearContent();
      editor.view.pasteText(md);
      expect(serializeMarkdown(editor.getJSON())).toBe(md);
    },
  );

  test("plain Markdown paste uses the same dialect as stored notes", () => {
    editor.commands.clearContent();
    const md = "# Title\n\none\ntwo ==mark==\n\n- [x] task";
    editor.view.pasteText(md);
    expect(serializeMarkdown(editor.getJSON())).toBe(md);
    expect(editor.getHTML()).toContain("<mark>mark</mark>");
  });
});
