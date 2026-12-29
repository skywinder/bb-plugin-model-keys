// @vitest-environment jsdom
import { fireEvent } from "@testing-library/dom";
import { loadPluginApp, mountPluginContentScripts } from "@get-bb/plugin-sdk/testing/app";
import type { PluginComposerApi } from "@get-bb/plugin-sdk/app";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { toggleNative } from "../src/native";

const find = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const press = (key: string, props = {}) => fireEvent.keyDown(document.activeElement!, { key, ...props });
const composer = { focus: vi.fn() } as unknown as PluginComposerApi;
let mounted: Awaited<ReturnType<typeof mountPluginContentScripts>>;

beforeEach(async () => {
  document.body.innerHTML = `
    <div data-app-composer data-app-composer-role="primary">
      <input id="draft" value="Draft">
      <button id="trigger" aria-label="Provider, model and reasoning" aria-haspopup="dialog" aria-expanded="true" aria-controls="picker"></button>
    </div>
    <div class="model-picker-popover" role="dialog" id="picker" tabindex="-1" data-state="open">
      <div role="group" aria-label="Providers">
        <button id="a" title="Provider A" aria-pressed="true"></button>
        <button id="b" title="Provider B" aria-pressed="false"></button>
      </div>
      <input role="combobox" aria-label="Search models" id="filter">
      <div class="model-picker-body">
        <div>
          <div>Model</div>
          <button id="m1" title="one" data-current-model="true"><span>one</span></button>
          <button id="m2" title="two"><span>two</span></button>
          <button id="m3" title="three" disabled>three</button>
          <button id="more" aria-haspopup="menu">More models</button>
        </div>
        <div class="model-picker-settings">
          <button aria-label="Reasoning High">Reasoning</button>
          <div>
            <div><input type="range" min="0" max="2" step="1" value="2" aria-label="Reasoning effort"></div>
            <button id="extra" title="Special" aria-pressed="false"></button>
          </div>
        </div>
      </div>
    </div>`;
  const app = await loadPluginApp(() => import("../app"));
  mounted = await mountPluginContentScripts(app, { pluginId: "model-keys", generation: 1 });
  find("#filter").focus();
});
afterEach(async () => {
  await mounted.lifecycle.dispose();
  document.body.replaceChildren();
  vi.clearAllMocks();
});

it("targets the focused composer and returns the caret after closing the native popup", async () => {
  const trigger = find("#trigger");
  trigger.setAttribute("aria-expanded", "false");
  const click = vi.fn();
  trigger.addEventListener("click", click);
  find("#draft").focus();
  expect(toggleNative(composer)).toBe(true);
  expect(click).toHaveBeenCalledTimes(1);
  trigger.focus();
  await Promise.resolve();
  expect(composer.focus).toHaveBeenCalledTimes(1);
});

it("does not open an arbitrary picker when multiple composers are present", () => {
  document.body.append(find("[data-app-composer]").cloneNode(true));
  find("#filter").blur();
  expect(toggleNative(composer)).toBe(false);
});

it("only handles keys inside the matching BB composer popover", () => {
  const choose = vi.fn();
  find("#b").addEventListener("click", choose);
  find("#draft").focus();
  expect(press("Tab")).toBe(true);
  find("#filter").focus();
  expect(press("Tab", { isComposing: true })).toBe(true);
  expect(press("Tab", { metaKey: true })).toBe(true);
  find("#trigger").setAttribute("aria-controls", "different-dialog");
  expect(press("Tab")).toBe(true);
  expect(choose).not.toHaveBeenCalled();
});

it("lets BB step effort with ←/→, using Tab and Shift+Tab exclusively for providers", () => {
  find('[aria-label="Providers"]').insertAdjacentHTML(
    "beforeend",
    `
    <button aria-pressed="false" title="Unavailable" disabled></button>
    <button aria-pressed="false" title="Provider C" id="c"></button>
  `,
  );
  const forward = vi.fn(),
    backward = vi.fn();
  find("#b").addEventListener("click", forward);
  find("#c").addEventListener("click", backward);
  expect(press("ArrowRight")).toBe(true);
  expect(press("ArrowLeft")).toBe(true);
  expect(forward).not.toHaveBeenCalled();
  expect(backward).not.toHaveBeenCalled();
  expect(press("Tab")).toBe(false);
  expect(forward).toHaveBeenCalledOnce();
  expect(press("Tab", { shiftKey: true })).toBe(false);
  expect(backward).toHaveBeenCalledOnce();
  find("#b").hidden = find("#c").hidden = true;
  expect(press("Tab")).toBe(true);
});

it("changes provider even with a filter and leaves search editing to BB", () => {
  const choose = vi.fn();
  find("#b").addEventListener("click", choose);
  fireEvent.input(find("#filter"), { target: { value: "model" } });
  for (const key of ["1", " ", "ArrowDown", "ArrowLeft", "ArrowRight"]) expect(press(key)).toBe(true);
  expect(press("Tab")).toBe(false);
  expect(press("Tab", { shiftKey: true })).toBe(false);
  expect(choose).toHaveBeenCalledTimes(2);
});

it("only shows the Space hint for an available speed control", async () => {
  find(".model-picker-settings").insertAdjacentHTML(
    "beforeend",
    '<span id="caption">Fast mode</span><button id="fast" role="switch" aria-label="Fast mode"></button>',
  );
  await Promise.resolve();
  expect(find("#caption").getAttribute("data-model-keys-hint")).toBe("Space");
  find<HTMLButtonElement>("#fast").disabled = true;
  await Promise.resolve();
  expect(find("#caption").hasAttribute("data-model-keys-hint")).toBe(false);
});

it("uses Space for Fast mode once per press with empty search or on the panel", () => {
  find(".model-picker-settings").insertAdjacentHTML(
    "beforeend",
    '<button id="fast" role="switch" aria-label="Fast mode" aria-checked="false"></button>',
  );
  const toggle = vi.fn();
  find("#fast").addEventListener("click", toggle);
  expect(press(" ")).toBe(false);
  expect(press(" ", { repeat: true })).toBe(false);
  for (const flag of ["shiftKey", "altKey", "isComposing"]) expect(press(" ", { [flag]: true })).toBe(true);
  fireEvent.input(find("#filter"), { target: { value: "6" } });
  expect(press(" ")).toBe(true);
  expect(toggle).toHaveBeenCalledOnce();
  fireEvent.input(find("#filter"), { target: { value: "" } });
  find("#fast").focus();
  expect(press(" ")).toBe(true);
  find("#picker").focus();
  expect(press(" ")).toBe(false);
  expect(toggle).toHaveBeenCalledTimes(2);
});

it("only toggles the exact Fast and Default speed options and skips unavailable settings", () => {
  find(".model-picker-settings").insertAdjacentHTML(
    "beforeend",
    `
    <div role="radiogroup" aria-label="Speed">
      <button role="radio" aria-checked="true">Default</button>
      <button role="radio" aria-checked="false">Ultrafast</button>
      <button role="radio" aria-checked="false" id="fast">Fast</button>
    </div>
  `,
  );
  const clicks: string[] = [];
  find('[aria-label="Speed"]').addEventListener("click", (event) =>
    clicks.push((event.target as HTMLElement).textContent!),
  );
  press(" ");
  find("#fast").setAttribute("aria-checked", "true");
  press(" ");
  find("#fast").setAttribute("aria-disabled", "true");
  press(" ");
  find("#fast").removeAttribute("aria-disabled");
  find(".model-picker-settings").hidden = true;
  press(" ");
  find(".model-picker-settings").hidden = false;
  find("#fast").remove();
  press(" ");
  expect(clicks).toEqual(["Fast", "Default"]);
});

it("moves from the checked model, wraps, skips disabled buttons, and accepts physical Shift+digits", () => {
  const click = vi.fn();
  find("#m2").addEventListener("click", click);
  press("ArrowDown");
  press("ArrowUp");
  press("@", { shiftKey: true, code: "Digit2" });
  expect(click).toHaveBeenCalledTimes(3);
  press("!", { shiftKey: true, code: "Digit3" });
  expect(click).toHaveBeenCalledTimes(3);
});

it("uses the native range and special icon, leaving direct slider editing untouched", () => {
  const slider = find<HTMLInputElement>("input[type=range]");
  const change = vi.fn(),
    special = vi.fn();
  slider.addEventListener("input", change);
  find("#extra").addEventListener("click", special);
  press("1", { altKey: true });
  expect(slider.value).toBe("0");
  press("2", { altKey: true });
  expect(slider.value).toBe("1");
  press("4", { altKey: true });
  press("9", { altKey: true });
  expect(special).toHaveBeenCalledTimes(1);
  expect(change).toHaveBeenCalledTimes(2);
  slider.focus();
  expect(press("ArrowRight")).toBe(true);
});

it("previews a native handoff without committing on arrows or key repeat", () => {
  const choose = vi.fn();
  find("#m2").addEventListener("click", choose);
  find("#picker").insertAdjacentHTML("afterbegin", '<button id="exit" aria-label="Exit handoff"></button>');
  press("ArrowDown");
  press("Enter", { repeat: true });
  expect(choose).not.toHaveBeenCalled();
  expect(find("[data-model-keys-preview]").id).toBe("m2");
  press("Enter");
  expect(choose).toHaveBeenCalledTimes(1);
});

it("exits handoff preview on returning to the current thread", () => {
  const exit = vi.fn();
  find("#picker").insertAdjacentHTML("afterbegin", '<button id="exit" aria-label="Exit handoff"></button>');
  find("#exit").addEventListener("click", exit);
  find("#b").title = "Provider B (current thread)";
  press("Tab", { shiftKey: true });
  expect(exit).toHaveBeenCalledTimes(1);
});

it("hints at navigation without numbering model rows", () => {
  expect(find('[aria-label="Providers"]').getAttribute("data-model-keys-hint")).toContain("Tab");
  expect(find(".model-picker-body > div > div").getAttribute("data-model-keys-hint")).toBe("↑ ↓");
  expect(find('[aria-label="Reasoning High"]').getAttribute("data-model-keys-hint")).toBe("← →");
  expect(find("[data-model-keys-number]")).toBeNull();
});

it("does not override commands in submenus or when unloaded", async () => {
  find(".model-picker-body").hidden = true;
  expect(press("Tab")).toBe(true);
  expect(press(" ")).toBe(true);
  find(".model-picker-body").hidden = false;
  await mounted.lifecycle.dispose();
  expect(find("[data-model-keys-hint]")).toBeNull();
  expect(press("Tab")).toBe(true);
  expect(press(" ")).toBe(true);
});

it("protects numeric search and keypad navigation, including layouts with shifted digits", () => {
  const slider = find<HTMLInputElement>("input[type=range]");
  expect(press("1", { code: "Digit1" })).toBe(true);
  expect(press("2", { shiftKey: true, code: "Digit2" })).toBe(true);
  expect(press("ArrowLeft", { code: "Numpad4" })).toBe(true);
  expect(press("ArrowRight", { code: "Numpad6" })).toBe(true);
  expect(slider.value).toBe("2");
  press("¡", { altKey: true, code: "Digit1" });
  expect(slider.value).toBe("0");
});
it("uses F6 to reach More models and leaves Tab on buttons to BB", () => {
  press("F6");
  expect(document.activeElement).toBe(find("#more"));
  expect(press("Tab")).toBe(true);
  expect(press("Tab", { shiftKey: true })).toBe(true);
  press("F6");
  expect(document.activeElement).toBe(find("#filter"));
});
it("absorbs held Enter after confirming handoff until the key is released", () => {
  find("#picker").insertAdjacentHTML("afterbegin", '<button aria-label="Exit handoff"></button>');
  const draft = find<HTMLInputElement>("#draft");
  find("#m2").addEventListener("click", () => {
    draft.value += " + context";
    find("#picker").remove();
    draft.focus();
  });
  const send = vi.fn();
  draft.addEventListener("keydown", send);
  press("ArrowDown");
  press("Enter");
  expect(draft.value).toBe("Draft + context");
  expect(press("Enter", { repeat: true })).toBe(false);
  expect(send).not.toHaveBeenCalled();
  fireEvent.keyUp(draft, { key: "Enter" });
  expect(press("Enter")).toBe(true);
  expect(send).toHaveBeenCalledOnce();
});
