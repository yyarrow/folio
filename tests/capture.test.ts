// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { buildCaptureNote, MAX_SELECTION_LENGTH, selectionToMarkdown } from "../lib/capture";
import { notesToMarkdown } from "../lib/export";
import { renderMarkdown } from "../lib/markdown";

function select(html: string, adjust?: (range: Range) => void) {
  document.body.innerHTML = html;
  const range = document.createRange();
  range.selectNodeContents(document.body);
  adjust?.(range);
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  return selectionToMarkdown();
}

afterEach(() => {
  vi.restoreAllMocks();
  document.head.replaceChildren();
  document.body.replaceChildren();
  window.getSelection()?.removeAllRanges();
});

describe("selectionToMarkdown", () => {
  it("captures an article with headings, paragraphs, links and a list", () => {
    expect(select(`
      <article>
        <h2>Reading list</h2>
        <p>See <a href="https://example.com/books">these books</a>.</p>
        <ul><li>One</li><li><strong>Two</strong></li></ul>
      </article>`)).toBe("## Reading list\n\nSee [these books](https://example.com/books).\n\n- One\n- **Two**");
  });

  it("preserves CJK spacing and hard line breaks", () => {
    expect(select("<p>我爱<b>中文</b>，<i>你好</i>！<br>第二行</p><p>日本語</p>"))
      .toBe("我爱**中文**，*你好*！\n第二行\n\n日本語");
  });

  it("keeps inline code literal and nested marks readable", () => {
    expect(select("<p><strong>one <em>two</em> three</strong> <del>old</del> <code>a  &lt; b</code></p>"))
      .toBe("**one *two* three** ~~old~~ `a  < b`");
  });

  it("renders both marks when bold and italic share a boundary", () => {
    const markdown = select("<p><b><i>both</i></b> <em><strong>again</strong></em></p>");
    expect(renderToStaticMarkup(renderMarkdown(markdown))).toBe(
      "<p><strong><em>both</em></strong> <em><strong>again</strong></em></p>",
    );
  });

  it("preserves indentation and blank lines in highlighted code", () => {
    expect(select("<pre><code><span>if</span> (x) {\n  run();\n\n  next();\n}\n</code></pre>"))
      .toBe("```\nif (x) {\n  run();\n\n  next();\n}\n```");
  });

  it("pads inline code and uses a delimiter longer than any internal backticks", () => {
    expect(select("<p>Use <code>`one` and ``two``</code>.</p>"))
      .toBe("Use ``` `one` and ``two`` ```.");
    expect(select("<code>x`y</code>")).toBe("`` x`y ``");
  });

  it("keeps embedded fences inside a longer code fence", () => {
    expect(select("<pre><code>```js\nx\n```\n````</code></pre>"))
      .toBe("`````\n```js\nx\n```\n````\n`````");
  });

  it("retains ordered numbering and indents nested lists", () => {
    expect(select('<ol start="3"><li>First<ul><li>Child</li><li>More</li></ul></li><li>Last</li></ol>'))
      .toBe("3. First\n   - Child\n   - More\n4. Last");
  });

  it.each(["bad", "Infinity", "1e999"])("defaults a non-finite list start of %s to one", (start) => {
    expect(select(`<ol start="${start}"><li>One</li><li>Two</li></ol>`)).toBe("1. One\n2. Two");
  });

  it("separates header and body cells with pipes and rows with single newlines", () => {
    expect(select(`<p>Results</p><table>
      <thead><tr><th>Name</th><th>Value</th></tr></thead>
      <tbody><tr><td>苹果</td><td><b>3</b></td></tr>
      <tr><td>Orange<br>juice</td><td>5</td></tr></tbody>
    </table><p>End</p>`)).toBe("Results\n\nName | Value\n苹果 | **3**\nOrange juice | 5\n\nEnd");
  });

  it("quotes every line including paragraph breaks", () => {
    expect(select("<blockquote><p>One<br>two</p><p>Three</p></blockquote>"))
      .toBe("> One\n> two\n> \n> Three");
  });

  it("keeps the quote marker around a selection inside a single paragraph", () => {
    expect(select("<blockquote><p>Excerpt</p></blockquote>", (range) => {
      range.selectNodeContents(document.querySelector("p")!);
    })).toBe("> Excerpt");
  });

  it("resolves relative and mail links using the page base", () => {
    document.head.innerHTML = '<base href="https://example.org/docs/v1/">';
    expect(select('<a href="../post">Post</a> <a href="mailto:a@example.org">Mail</a>'))
      .toBe("[Post](https://example.org/docs/post) [Mail](mailto:a@example.org)");
  });

  it("escapes both brackets in Markdown and renders the original link label", () => {
    const markdown = select('<a href="https://example.org/guide">Read [v2]</a>');
    expect(markdown).toBe("[Read \\[v2\\]](https://example.org/guide)");
    const preview = document.createElement("div");
    preview.innerHTML = renderToStaticMarkup(renderMarkdown(markdown));
    expect(preview.textContent).toBe("Read [v2]");
    expect(preview.querySelector("a")?.href).toBe("https://example.org/guide");
  });

  it("flattens multi-block links without including heading markers or hidden text", () => {
    expect(select(`<a href="https://example.org/story">
      <h2>Title</h2><p>Summary<br>here<span hidden>secret</span></p>
    </a>`)).toBe("[Title Summary here](https://example.org/story)");
  });

  it("keeps partial selections inside a linked heading on one line", () => {
    expect(select('<a href="https://example.org/story"><h3>Title</h3><p>Summary</p></a>', (range) => {
      const text = document.querySelector("h3")!.firstChild!;
      range.setStart(text, 1);
      range.setEnd(text, 4);
    })).toBe("[itl](https://example.org/story)");
  });

  it("drops unsafe and invalid link targets but keeps their text", () => {
    expect(select('<a href="javascript:alert(1)">A</a><a href="data:,secret">B</a><a href="http://[">C</a>'))
      .toBe("ABC");
  });

  it("keeps parentheses in URLs from closing Markdown links early", () => {
    const md = select('<a href="https://example.com/story_(one)">Story</a>');
    expect(renderToStaticMarkup(renderMarkdown(md))).toContain('href="https://example.com/story_%28one%29"');
  });

  it("omits images, scripts, styles and hidden content", () => {
    expect(select(`<p>A<script>alert(1)</script><style>.hide {display:none}</style>
      <span class="hide">skip</span><b aria-hidden="true">skip</b><span hidden>skip</span>
      <i style="visibility: hidden">skip</i><img alt="skip">B</p>`)).toBe("A B");
  });

  it("collapses adjacent whitespace without trapping it in marks", () => {
    expect(select("<p>  Some&nbsp; <b>   bold  </b>    text\n\t here. </p>")).toBe("Some **bold** text here.");
  });

  it("clips text at both ends of a range spanning partial elements", () => {
    expect(select("<p>before <strong>hello</strong> and <em>world</em> after</p>", (range) => {
      range.setStart(document.querySelector("strong")!.firstChild!, 2);
      range.setEnd(document.querySelector("em")!.firstChild!, 3);
    })).toBe("**llo** and *wor*");
  });

  it("retains the surrounding link when both ends are inside one text node", () => {
    expect(select('<p>See <a href="https://example.com/">this page</a> now</p>', (range) => {
      const text = document.querySelector("a")!.firstChild!;
      range.setStart(text, 5);
      range.setEnd(text, 9);
    })).toBe("[page](https://example.com/)");
  });

  it("falls back to the browser's plain text if the range has no convertible content", () => {
    vi.spyOn(window.getSelection()!, "toString").mockReturnValue("  fallback  ");
    expect(select("<img>")).toBe("fallback");
  });

  it("handles an empty selection", () => {
    expect(selectionToMarkdown()).toBe("");
  });

  it("runs as serialized page code with no module bindings", () => {
    select("<p>Hello <i>again</i></p>");
    expect(window.eval(`(${selectionToMarkdown.toString()})()`)).toBe("Hello *again*");
  });

  it("still renders old plain selections with line breaks", () => {
    expect(renderToStaticMarkup(renderMarkdown("第一行\nsecond line"))).toBe("<p>第一行<br/>second line</p>");
  });
});

describe("buildCaptureNote", () => {
  const page = { title: "Page", url: "https://example.org/article" };
  const now = "2026-12-12T12:00:00.000Z";
  const build = (extra: Parameters<typeof buildCaptureNote>[0] = {}) =>
    buildCaptureNote({ ...page, ...extra }, "note-id", now, "图片");

  it("creates a page note with empty content and tab metadata", () => {
    expect(build()).toEqual({
      ...page, id: "note-id", createdAt: now, updatedAt: now, tags: [], content: "", selection: undefined,
    });
  });

  it("prefers selection over a link and exports every selected line in the quote", () => {
    const note = build({ selection: "**Selected**\n\n- one\n- two", linkUrl: page.url });
    expect(note.content).toBe("");
    expect(notesToMarkdown([note])).toContain("> **Selected**\n> \n> - one\n> - two");
  });

  it("limits even a plain selection supplied by the context menu", () => {
    expect(build({ selection: "字".repeat(15_000) }).selection).toHaveLength(MAX_SELECTION_LENGTH);
  });

  it("uses link text and extracts tags from the note content", () => {
    const link = build({ linkUrl: "https://example.org/books", label: "See #Books" });
    expect(link.content).toBe("[See #Books](https://example.org/books)");
    expect(link.tags).toEqual(["books"]);
  });

  it("falls back to the bare URL when link text is unavailable", () => {
    expect(build({ linkUrl: page.url }).content).toBe(page.url);
  });

  it("saves an image link, using localized alt text or a filename without the query", () => {
    const srcUrl = "https://example.org/cat.png?w=200";
    expect(build({ srcUrl, label: "猫", linkUrl: page.url }).content).toBe(`[图片: 猫](${srcUrl})`);
    expect(build({ srcUrl }).content).toBe(`[图片: cat.png](${srcUrl})`);
  });

  it("escapes brackets in link and image labels", () => {
    expect(build({ linkUrl: page.url, label: "[Docs] guide" }).content)
      .toBe(`[\\[Docs\\] guide](${page.url})`);
    expect(build({ srcUrl: page.url, label: "猫 [1]" }).content)
      .toBe(`[图片: 猫 \\[1\\]](${page.url})`);
  });

  it("decodes localized image filenames before escaping their brackets", () => {
    const srcUrl = "https://example.org/%E7%8C%AB%20%5B1%5D.png?w=123";
    expect(build({ srcUrl }).content).toBe(`[图片: 猫 \\[1\\].png](${srcUrl})`);
  });

  it("guards invalid filename encodings and malformed image URLs", () => {
    const srcUrl = "https://example.org/cat%XX.png";
    expect(build({ srcUrl }).content).toBe(`[图片: cat%XX.png](${srcUrl})`);
    expect(build({ srcUrl: "https://[" }).content).toBe("[图片](https://[)");
  });

  it("saves only the page for an inline image, including inside a link", () => {
    expect(build({ srcUrl: "data:image/png;base64,AAAA", linkUrl: page.url })).toEqual(build());
  });
});
