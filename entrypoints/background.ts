import { buildCaptureNote, type Capture, executeInPage, readSelection } from "../lib/capture";
import { removeNote, saveNote } from "../lib/db";
import { t } from "../lib/i18n";
import { selectionButtonEnabled, setupSelectionButton } from "../lib/selection-button";
import { syncCloud } from "../lib/sync";

const MENU_ID = "save-to-folio";
const UNDO_WINDOW = 60_000;
const startedAt = Date.now();
const recentCaptures = new Map<string, number>();
const pendingThoughts = new Map<string, { tabId: number; selection: string }>();

// Startup and onInstalled can overlap when the extension is installed or updated.
let registering = false;
async function registerMenu() {
  if (registering) return;
  registering = true;
  try {
    await browser.contextMenus.removeAll();
    browser.contextMenus.create({
      id: MENU_ID,
      title: t("saveToFolio"),
      contexts: ["selection", "link", "image", "page"],
    });
  } finally {
    registering = false;
  }
}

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
  const css = `
    :host { all: initial !important; position: fixed !important; right: 18px !important;
      bottom: 18px !important; z-index: 2147483647 !important; }
    div { background: #302d27; color: #fffdf8; padding: 12px 18px; border-radius: 999px;
      font: 500 13px/1.5 Inter, system-ui, sans-serif; box-shadow: 0 12px 32px #2b251a24; }
    button { font: inherit; font-weight: 600; color: inherit; padding: 0; cursor: pointer;
      border: none; background: none; }
    button:hover { text-decoration: underline; }
    @media (prefers-color-scheme: dark) { div { background: #ece6da; color: #1b1915; } }
  `;
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    root.adoptedStyleSheets = [sheet];
  } catch {
    const style = document.createElement("style");
    style.textContent = css;
    root.append(style);
  }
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
  root.append(toast);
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
  await saveCapture(tab.id, { title: tab.title, url: tab.url ?? info?.pageUrl, selection, linkUrl, srcUrl, label });
}

async function saveCapture(tabId: number, data: Capture, toast = t("savedToFolio")) {
  const id = crypto.randomUUID();
  const note = buildCaptureNote(data, id, new Date().toISOString(), t("image"));
  await saveNote(note);
  recentCaptures.set(id, tabId);
  setTimeout(() => recentCaptures.delete(id), UNDO_WINDOW);
  void notesChanged();
  await executeInPage(tabId, showToast, [toast, t("undo"), id]);
}

async function handleSelection(
  message: { type: string; token?: string; selection?: string; thought?: string; fallback?: boolean },
  sender: Browser.runtime.MessageSender,
) {
  if (sender.tab?.id === undefined || !await selectionButtonEnabled()) return;
  const { id, title, url } = sender.tab;
  const { type, token, selection, thought } = message;
  if (type === "claim-thought" || type === "capture-thought") {
    // Chrome redirects dynamic resource URLs to the canonical extension origin.
    const page = sender.url?.split("#")[0];
    if (!sender.frameId || (page !== browser.runtime.getURL("/thought.html")
      && page !== browser.runtime.getURL("/") + "thought.html")) return;
    if (type === "claim-thought") {
      const pending = token && pendingThoughts.get(token);
      if (!pending || pending.tabId !== id) return;
      pendingThoughts.delete(token);
      return pending.selection;
    }
    if (typeof thought !== "string") return;
  } else if (sender.frameId !== 0) return;
  if (typeof selection !== "string" || !selection.trim()) return;
  if (type === "prepare-thought") {
    // Short handoff only. Once claimed, the iframe survives a background restart.
    const ticket = crypto.randomUUID();
    pendingThoughts.set(ticket, { tabId: id, selection });
    setTimeout(() => pendingThoughts.delete(ticket), 2000);
    return ticket;
  }
  await saveCapture(id, { title, url, selection, thought: type === "capture-thought" ? thought : undefined },
    message.fallback ? t("thoughtFallback") : t("savedToFolio"));
  return true;
}

async function undoCapture(id: string, tab: Browser.tabs.Tab) {
  const tabId = recentCaptures.get(id);
  if (tabId !== undefined && tabId !== tab.id) return;
  const removed = await removeNote(id, (note) => {
    const createdAt = Date.parse(note.createdAt);
    const age = Date.now() - createdAt;
    if (!(age >= 0 && age < UNDO_WINDOW)) return false;
    // A restarted worker has no map entry for an earlier capture.
    return tabId !== undefined || (createdAt < startedAt && !!note.url && note.url === tab.url);
  });
  if (removed) {
    recentCaptures.delete(id);
    await notesChanged();
  }
}

export default defineBackground(() => {
  if (import.meta.env.CHROME) {
    void browser.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  }

  browser.runtime.onInstalled.addListener(registerMenu);
  void registerMenu();
  void setupSelectionButton();
  browser.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId === MENU_ID && tab) void capture(tab, info);
  });
  browser.commands.onCommand.addListener(async (command, tab) => {
    if (command !== "save-selection") return;
    const active = tab ?? (await browser.tabs.query({ active: true, currentWindow: true }))[0];
    if (active) await capture(active);
  });
  browser.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== browser.runtime.id || sender.tab?.id === undefined) return;
    if (message?.type === "undo-capture" && typeof message.id === "string") {
      return undoCapture(message.id, sender.tab);
    }
    if (!["capture-selection", "prepare-thought", "claim-thought", "capture-thought"].includes(message?.type)) return;
    void handleSelection(message, sender).then(respond, () => respond(false));
    return true;
  });
});
