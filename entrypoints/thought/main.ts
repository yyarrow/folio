import { getUILanguage, t } from "../../lib/i18n";

async function init() {
  const token = location.hash.slice(1);
  if (window.parent === window || !token) return;
  const selection = await browser.runtime.sendMessage({ type: "claim-thought", token });
  if (!selection) return;

  document.documentElement.lang = getUILanguage();
  const form = document.querySelector("form")!;
  const input = document.querySelector("textarea")!;
  const cancel = document.querySelector("button")!;
  const save = document.querySelector<HTMLButtonElement>("button[type=submit]")!;
  const status = document.querySelector("span")!;
  input.placeholder = t("thoughtPlaceholder");
  input.setAttribute("aria-label", t("addThought"));
  cancel.textContent = t("cancel");
  save.textContent = t("save");

  // The embedding page sees these messages. The token has already been redeemed.
  const resize = () => parent.postMessage({ type: "resize", token, height: form.offsetHeight }, "*");
  const close = () => parent.postMessage({ type: "close", token }, "*");
  window.addEventListener("message", event => {
    if (event.source !== parent || event.data?.token !== token) return;
    // Don't let the user start typing while the embed can still time out.
    if (event.data.type === "ready" && form.style.visibility) {
      form.style.visibility = "";
      input.focus();
    }
    if (event.data.type === "outside" && !input.value && !save.disabled) close();
  });
  cancel.onclick = close;
  document.addEventListener("keydown", event => {
    if (event.isComposing || save.disabled) return;
    if (event.key === "Escape") close();
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      form.requestSubmit();
    }
  });
  form.onsubmit = async event => {
    event.preventDefault();
    if (save.disabled) return;
    input.readOnly = save.disabled = cancel.disabled = true;
    const saved = await browser.runtime.sendMessage({
      type: "capture-thought", selection, thought: input.value,
    }).catch(() => false);
    if (saved) return close();
    input.readOnly = save.disabled = cancel.disabled = false;
    status.textContent = t("thoughtSaveFailed");
    resize();
    input.focus();
  };
  resize();
}

void init();
