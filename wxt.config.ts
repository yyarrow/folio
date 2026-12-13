import { defineConfig } from "wxt";

export default defineConfig({
  outDir: "output",
  modules: ["@wxt-dev/module-react", "@wxt-dev/auto-icons"],
  autoIcons: {
    baseIconPath: "assets/icon.svg",
    developmentIndicator: false,
  },
  manifest: ({ browser }) => ({
    default_locale: "en",
    name: "__MSG_extensionName__",
    short_name: "__MSG_extensionName__",
    description: "__MSG_extensionDescription__",
    version: "0.5.1",
    host_permissions: ["https://folio.warmbeing.com/*"],
    web_accessible_resources: [
      { resources: ["thought.html"], matches: ["<all_urls>"], use_dynamic_url: true },
    ],
    ...(browser === "firefox"
      ? { optional_permissions: ["<all_urls>"] }
      : { optional_host_permissions: ["<all_urls>"] }),
    permissions:
      browser === "firefox"
        ? ["activeTab", "storage", "contextMenus"]
        : ["activeTab", "scripting", "sidePanel", "storage", "contextMenus"],
    action: {
      default_title: "__MSG_openFolio__",
    },
    commands: {
      "save-selection": {
        suggested_key: { default: "Alt+Shift+S", mac: "Alt+Shift+S" },
        description: "__MSG_saveSelection__",
      },
      _execute_action: {
        suggested_key: {
          default: "Ctrl+Shift+Y",
          mac: "Command+Shift+Y",
        },
        description: "__MSG_openFolio__",
      },
    },
    ...(browser === "firefox"
      ? {
          browser_specific_settings: {
            gecko: {
              data_collection_permissions: { required: ["none"] },
            },
          },
        }
      : {}),
  }),
});
