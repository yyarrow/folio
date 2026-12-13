import { buildCaptureNote, executeInPage, readSelection } from "../lib/capture";
import { removeNote, saveNote } from "../lib/db";
import { t } from "../lib/i18n";
import { syncCloud } from "../lib/sync";

const MENU_ID = "save-to-folio";

// Chrome doesn't supply link text or image alt text in the click event.
function targetLabel(url: string, image: boolean): string {
  const targets = image ? document.images : document.links;
  let fallback = "";
  for (const target of targets) {
    const isImage = target instanceof HTMLImageElement;
    if (isImage ? target.currentSrc !== url && target.src !== url : target.href !== url) continue;
    const text = (isImage ? target.alt : target.innerText).replace(/\s+/g, " ").trim();
    if (target.matches(":hover, :focus")) return text;
    fallback ||= text;
  }
  return fallback;
}

// Use the content script global, since WXT's imported browser isn't in the page.
declare const chrome: typeof browser;

function showToast(message: string, undo: string, id?: string) {
  document.querySelector(":root > div[data-folio-toast]")?.remove();
  const host = document.createElement("div");
  host.dataset.folioToast = "";
  const root = host.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  style.textContent = `
    :host { all: initial !important; position: fixed !important; right: 18px !important;
      bottom: 18px !important; z-index: 2147483647 !important; }
    div { background: #302d27; color: #fffdf8; padding: 12px 18px; border-radius: 999px;
      font: 500 13px/1.5 Inter, system-ui, sans-serif; box-shadow: 0 12px 32px #2b251a24; }
    button { font: inherit; font-weight: 600; color: inherit; padding: 0; cursor: pointer;
      border: none; background: none; }
    button:hover { text-decoration: underline; }
    @media (prefers-color-scheme: dark) { div { background: #ece6da; color: #1b1915; } }
  `;
  const toast = document.createElement("div");
  toast.setAttribute("role", "status");
  toast.textContent = message;
  if (id) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = undo;
    button.onclick = () => {
      host.remove();
      void chrome.runtime.sendMessage({ type: "undo-capture", id });
    };
    toast.append(" · ", button);
  }
  root.append(style, toast);
  document.documentElement.append(host);
  window.setTimeout(() => host.remove(), 4000);
}

async function notesChanged() {
  const notify = () => browser.runtime.sendMessage({ type: "notes-changed" }).catch(() => {});
  void notify();
  // syncCloud checks for a connection. Offline changes stay in IndexedDB.
  if (await syncCloud().catch(() => false)) void notify();
}

async function capture(
  tab: Browser.tabs.Tab,
  info?: Browser.contextMenus.OnClickData & { linkText?: string },
) {
  if (tab.id === undefined) return;
  const srcUrl = info?.mediaType === "image" ? info.srcUrl : undefined;
  const linkUrl = info?.linkUrl;
  const target = srcUrl || linkUrl;
  let selection: string | undefined;
  let label = srcUrl ? undefined : info?.linkText;
  if (!info || info.selectionText) {
    selection = await readSelection(tab.id, info?.frameId) || info?.selectionText;
    if (!selection) {
      await executeInPage(tab.id, showToast, [t("nothingSelected"), ""]);
      return;
    }
  } else if (target && !label && !/^data:/i.test(target)) {
    label = await executeInPage(tab.id, targetLabel, [target, Boolean(srcUrl)], info.frameId);
  }
  const note = buildCaptureNote(
    { title: tab.title, url: tab.url ?? info?.pageUrl, selection, linkUrl, srcUrl, label },
    crypto.randomUUID(), new Date().toISOString(), t("image"),
  );
  await saveNote(note);
  void notesChanged();
  await executeInPage(tab.id, showToast, [t("savedToFolio"), t("undo"), note.id]);
}

export default defineBackground(() => {
  if (import.meta.env.CHROME) {
    void browser.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  }

  browser.runtime.onInstalled.addListener(async () => {
    await browser.contextMenus.removeAll();
    browser.contextMenus.create({
      id: MENU_ID,
      title: t("saveToFolio"),
      contexts: ["selection", "link", "image", "page"],
    });
  });
  browser.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId === MENU_ID && tab) void capture(tab, info);
  });
  browser.commands.onCommand.addListener(async (command, tab) => {
    if (command !== "save-selection") return;
    const active = tab ?? (await browser.tabs.query({ active: true, currentWindow: true }))[0];
    if (active) await capture(active);
  });
  browser.runtime.onMessage.addListener((message) => {
    if (message?.type === "undo-capture" && typeof message.id === "string") {
      void removeNote(message.id).then(notesChanged);
    }
  });
});
