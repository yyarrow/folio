const KEY = "selection-button-enabled";
const ACCESS = { origins: ["<all_urls>"] };
const SCRIPT_ID = "folio-selection-button";
const FILE = "/content-scripts/selection-button.js";
export const FOLIO_ORIGIN = "https://folio.warmbeing.com";

export async function selectionButtonEnabled() {
  return (await browser.storage.local.get(KEY))[KEY] === true;
}

export function watchSelectionButton(onChange: (enabled: boolean) => void) {
  function listener(changes: Record<string, Browser.storage.StorageChange>, area: string) {
    const change = changes[KEY];
    if (area === "local" && change && change.oldValue !== change.newValue) {
      onChange(change.newValue === true);
    }
  }
  browser.storage.onChanged.addListener(listener);
  return () => browser.storage.onChanged.removeListener(listener);
}

// Called directly from the menu click. Request before yielding the user gesture.
export async function setSelectionButtonEnabled(enabled: boolean) {
  if (enabled && !await browser.permissions.request(ACCESS)) return;
  await browser.storage.local.set({ [KEY]: enabled });
  if (!enabled) await browser.permissions.remove(ACCESS);
}

const options = {
  matches: ACCESS.origins, excludeMatches: [FOLIO_ORIGIN + "/*"], allFrames: false, runAt: "document_idle" as const,
};

// WXT's browser types omit the Firefox-only MV2 contentScripts API.
type Registration = { unregister(): Promise<void> };
type Firefox = typeof browser & {
  contentScripts: { register(script: typeof options & { js: { file: string }[] }): Promise<Registration> };
};

async function injectOpenTabs() {
  const tabs = await browser.tabs.query({ currentWindow: true, url: ["http://*/*", "https://*/*"] });
  // A protected or closing tab must not prevent injection into the others.
  await Promise.allSettled(tabs.map(async ({ id, url }) => {
    if (id === undefined || url?.startsWith(FOLIO_ORIGIN + "/")) return;
    if (import.meta.env.FIREFOX) {
      await browser.tabs.executeScript(id, { file: FILE });
    } else {
      await browser.scripting.executeScript({ target: { tabId: id }, files: [FILE] });
    }
  }));
}

export function setupSelectionButton() {
  let registration: Registration | undefined;
  async function updateRegistration(granted: boolean) {
    if (import.meta.env.FIREFOX) {
      if (granted && !registration) {
        registration = await (browser as Firefox).contentScripts.register({ ...options, js: [{ file: FILE }] });
      } else if (!granted && registration) {
        await registration.unregister();
        registration = undefined;
      }
    } else {
      const filter = { ids: [SCRIPT_ID] };
      const registered = await browser.scripting.getRegisteredContentScripts(filter);
      if (granted && !registered.length) {
        await browser.scripting.registerContentScripts([{ id: SCRIPT_ID, ...options, js: [FILE] }]);
      } else if (!granted && registered.length) {
        await browser.scripting.unregisterContentScripts(filter);
      }
    }
  }

  async function reconcile(inject: boolean) {
    const enabled = await selectionButtonEnabled();
    const granted = enabled && await browser.permissions.contains(ACCESS);
    if (enabled && !granted) await browser.storage.local.set({ [KEY]: false });
    try {
      await updateRegistration(granted);
    } catch (error) {
      // Don't keep a new all-sites grant if the feature failed to install.
      if (inject && granted) await setSelectionButtonEnabled(false);
      throw error;
    }
    if (granted && inject) await injectOpenTabs();
  }

  // Startup, a toggle and onRemoved can overlap. Re-read the current setting in order.
  let pending = Promise.resolve();
  function refresh(inject = false) {
    pending = pending.then(() => reconcile(inject)).catch(console.error);
    return pending;
  }
  watchSelectionButton(refresh);
  browser.permissions.onRemoved.addListener(() => refresh());
  return refresh();
}
