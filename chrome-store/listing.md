# Folio Chrome Web Store listing

## Package

- Upload: `output/folio-0.6.0-chrome.zip`
- Manifest version: 3
- Version: 0.6.0
- Default locale: English
- Additional locale: Simplified Chinese (`zh_CN`)

## English listing

### Name

Folio

### Summary

Capture thoughts, selections, and pages without leaving your flow.

### Description

Folio is a quiet place to capture a thought without leaving what you are reading.

Open Folio from the Chrome toolbar or press Command+Shift+Y (Ctrl+Shift+Y on Windows and Linux). The side panel picks up the current page title, URL, and text you deliberately selected, so you can turn the moment into a useful note in seconds.

What you can do:

- Capture notes, selected passages, and source links. Selections keep their headings, lists, links, and code
- Right-click any selection, link, image, or page and choose "Save to Folio", or press Option+Shift+S (Alt+Shift+S) to save the current selection without opening the side panel. An Undo button appears right on the page
- Optionally turn on a small floating button that appears next to selected text, to save it or add a thought in place
- Write in a clean editor with headings, lists, checklists, quotes, code blocks, tables, and highlights. Type Markdown shortcuts like # or - [ ], or use the toolbar. Pasting from web pages, Notion, or Feishu keeps the structure and drops stray styling
- Open any note in a fullscreen editor that saves as you type
- Organize ideas with inline #tags, and tap a tag to filter your notes
- Search, edit, and delete notes, with undo for accidental deletes
- Export your complete library as Markdown or JSON
- Keep everything on your device by default
- Optionally connect Folio Cloud for cross-device sync with a one-time connection code from folio.warmbeing.com

Folio does not read complete web pages or monitor browsing in the background. It accesses the current tab only when you open the extension, use "Save to Folio" in the right-click menu, or press the save shortcut. The floating selection button is off by default; it asks for access to all sites only when you turn it on, and it sends nothing until you click Save. Cloud sync is optional and begins only after you explicitly connect an account.

English and Simplified Chinese interfaces are included automatically based on your browser language.

## 简体中文商店文案

### 名称

Folio

### 简短说明

边读边记，不打断思路。把想法、选中文本和来源链接收进侧边栏，默认保存在本地。

### 详细说明

读到一句想留下的话，或突然冒出一个念头时，不必再切到另一个应用。

Folio 常驻在 Chrome 侧边栏。点击工具栏图标，或按 Command+Shift+Y（Windows 和 Linux 为 Ctrl+Shift+Y），它会带入当前网页的标题、来源链接，以及你主动选中的文本。补上一句自己的想法，一条有上下文的笔记就完成了。

用 Folio，你可以：

- 一边阅读，一边记录，不离开当前网页
- 把选中文本、页面标题和来源链接一起保存
- 在网页上右键选中文字、链接、图片或页面，选择「保存到 Folio」；或选中文字后按 Option+Shift+S（Windows 为 Alt+Shift+S），不打开侧边栏也能保存，网页上直接显示「撤销」
- 保存的选中文本会保留标题、列表、链接和代码格式
- 可选开启划词浮动按钮：选中文字时旁边出现小按钮，一键保存或就地写下想法
- 所见即所得的编辑器：标题、列表、待办、引用、代码块、表格、高亮都能直接用，也可以敲 #、- [ ] 等快捷写法；从网页、飞书、Notion 粘贴会保留结构，去掉多余样式
- 点开任意笔记即可全屏编辑，边写边自动保存
- 用行内 #标签 整理灵感，点一下标签就能筛选
- 搜索、编辑和删除过去的笔记，误删可以撤销
- 将全部内容导出为 Markdown 或 JSON

笔记默认只保存在你的设备上。需要跨设备使用时，可以在 folio.warmbeing.com 登录并生成连接码，连接 Folio Cloud；云端同步不会自动开启。

Folio 不会读取完整网页，也不会在后台追踪浏览记录。它只会在你主动打开侧边栏、使用右键「保存到 Folio」或按保存快捷键时访问当前标签页，并且只读取你主动选中的文字。划词浮动按钮默认关闭，只有你在设置里打开时才会申请访问所有网站的权限，并且在你点击保存之前不会发送任何内容。

界面会自动跟随 Chrome，支持英文和简体中文。

## Privacy form

### Single purpose

Let users capture and manage notes about the page they are actively viewing from a browser side panel.

### Permission justifications

- `activeTab`: Reads the title and URL of the active page only after the user opens Folio, chooses "Save to Folio" in the context menu, or presses the save shortcut. It does not monitor tabs in the background.
- `scripting`: Reads only the text the user has deliberately selected on the active page, after one of those user actions, and shows the small "Saved · Undo" confirmation on the page. When the user turns on the optional selection button, it also registers that button's script.
- `contextMenus`: Adds a single "Save to Folio" item for selections, links, images, and pages.
- `sidePanel`: Provides Folio's primary note-taking interface alongside the page being read.
- `storage`: Stores notes, drafts, deletion markers, and the optional revocable cloud device token locally.
- Host access to `https://folio.warmbeing.com/*`: Connects only to Folio's own authentication and synchronization API after the user explicitly enables cloud sync.
- Optional host access to `<all_urls>`: Requested only when the user turns on the floating selection button in Folio's menu, and removed when it is turned off. The button's script shows a save button next to text the user selects and sends the selection only when the user clicks it. It is off by default and is not requested on install or update.

### Remote code

No. All executable extension code is included in the uploaded package.

### Data disclosures

Declare the following because Chrome requires disclosure even when data remains local:

- Personally identifiable information: email address, only when the user opts into Folio Cloud
- Authentication information: one-time pairing code and revocable device token for optional cloud sync
- Web history: title and URL of the page the user explicitly captures
- Website content: text the user explicitly selects for a note
- User-generated content: note text and tags

Data is used for the extension's single purpose, is not used for advertising or credit decisions, and is not sold. Cloud data is processed by Vercel, Neon, and the configured email delivery provider solely to operate Folio.

### Privacy policy

https://folio.warmbeing.com/privacy

## Distribution

- Visibility: Public
- Pricing: Free
- Regions: All regions supported by Chrome Web Store
- Mature content: No

## Test instructions

Core functionality does not require an account:

1. Open any ordinary `https://` page and select a short passage.
2. Click the Folio toolbar icon. The side panel should show the page title, URL, and selected passage.
3. Enter a note with a `#tag`, then click Save.
4. Search for the note, edit it, and export the library as Markdown or JSON from the menu.
5. Select text on a page, right-click, and choose "Save to Folio". A "Saved to Folio · Undo" message appears at the bottom right, and the note appears in the side panel. Pressing Option+Shift+S (Alt+Shift+S) with text selected does the same.
6. Optional: in the Folio menu, turn on "Floating save button on selection" and approve the site-access prompt. Select text on a page and use Save or Add thought from the small button that appears.
7. Cloud sync is optional. If reviewers need to test it, provide a temporary invitation code in the private reviewer notes; reviewers can use their own accessible email address for the magic-link sign-in.

## Assets

- Extension icon: bundled `icons/128.png`
- English screenshot: `chrome-store/assets/screenshot-en-1280x800.png`
- Simplified Chinese screenshot: `chrome-store/assets/screenshot-zh-CN-1280x800.png`
- Small promotional tile: `chrome-store/assets/promo-small-440x280.png`
