// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import html from "../entrypoints/thought/index.html?raw";

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

it("keeps the private draft on outside click and save failure, then closes on successful retry", async () => {
  const token = "test-ticket";
  const selection = "Private **selection**";
  const thought = "Private thought";
  const postMessage = vi.fn();
  const sendMessage = vi.fn().mockResolvedValueOnce(selection).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  vi.stubGlobal("parent", { postMessage });
  vi.stubGlobal("browser", {
    runtime: { sendMessage },
    i18n: { getMessage: (key: string) => key, getUILanguage: () => "en" },
  });
  location.hash = token;
  const form = new DOMParser().parseFromString(html, "text/html").querySelector("form")!;
  document.body.append(form);
  const input = form.querySelector("textarea")!;
  const control = (type: string, ticket = token) => window.dispatchEvent(new MessageEvent("message", {
    source: parent, data: { type, token: ticket },
  }));
  await import("../entrypoints/thought/main");
  expect(sendMessage).toHaveBeenCalledWith({ type: "claim-thought", token });
  control("ready", "wrong-token");
  expect(form.style.visibility).toBe("hidden");
  control("ready");
  expect(document.activeElement).toBe(input);
  input.value = thought;
  control("outside");
  form.requestSubmit();
  await vi.waitFor(() => expect(input.readOnly).toBe(false));
  expect(sendMessage).toHaveBeenCalledWith({ type: "capture-thought", selection, thought });
  expect(input.value).toBe(thought);
  expect(form.querySelector("[role=status]")?.textContent).toBe("thoughtSaveFailed");
  expect(postMessage).not.toHaveBeenCalledWith({ type: "close", token }, "*");
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: true }));
  await vi.waitFor(() => expect(postMessage).toHaveBeenLastCalledWith({ type: "close", token }, "*"));
  expect(JSON.stringify(postMessage.mock.calls)).not.toContain("Private");
});
