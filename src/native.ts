import type { PluginComposerApi, PluginContentScriptContext } from "@get-bb/plugin-sdk/app";
import { isImeComposing, shortcutDigit } from "../lib/ime-keyboard";

// BB 0.52's built-in picker has no extension slot. Only enhance a popover
// linked via aria-controls to a model trigger in an actual BB composer.
const composerRoot = "[data-app-composer]";
const trigger = 'button[aria-label^="Provider, model and reasoning"][aria-haspopup="dialog"]';
const popup = '.model-picker-popover[role="dialog"][data-state="open"]';
const providerGroup = '[role="group"][aria-label="Providers"]';
const modelList = ".model-picker-body:not([hidden]) > div:first-child";
const search = 'input[role="combobox"][aria-label="Search models"]';
const reasoning = 'input[type="range"][aria-label="Reasoning effort"]';
const fastSwitch = 'button[role="switch"][aria-label="Fast mode" i]';
const speedGroup = '[role="radiogroup"][aria-label="Speed"]';
const exitHandoff = 'button[aria-label="Exit handoff"]';
// Keep only the command's own focus callback until Radix returns to its button.
const returnFocus = new WeakMap<Element, () => void>();
const hint = "data-model-keys-hint";
const preview = "data-model-keys-preview";
const buttons = (root: Element, selector: string) =>
  Array.from(root.querySelectorAll<HTMLButtonElement>(selector));
const enabled = (b: HTMLButtonElement) =>
  !b.disabled &&
  b.getAttribute("aria-disabled") !== "true" &&
  !b.closest('[hidden],[inert],[aria-hidden="true"]');

function owner(panel: Element) {
  return buttons(document.documentElement, composerRoot + " " + trigger + '[aria-expanded="true"]').find(
    (b) => panel.id && b.getAttribute("aria-controls") === panel.id && enabled(b),
  );
}

export function toggleNative(composer: PluginComposerApi) {
  const focused = document.activeElement;
  const open = focused?.closest(popup);
  if (open) {
    const button = owner(open);
    if (!button) return false;
    button.click();
    return true;
  }
  if (!focused?.closest(composerRoot)) composer.focus();
  const current = document.activeElement?.closest(composerRoot);
  const pane =
    document.querySelector('[data-split-pane-id][data-focused="true"]') ?? document.documentElement;
  const candidates = current
    ? buttons(current, trigger)
    : buttons(pane, '[data-app-composer][data-app-composer-role="primary"] ' + trigger);
  const available = candidates.filter(enabled);
  if (available.length !== 1) return false;
  returnFocus.set(available[0], () => composer.focus());
  available[0].click();
  return true;
}

function rows(panel: HTMLElement) {
  return buttons(panel, modelList + " > button[title][id]:not([aria-haspopup])");
}

function effortControls(panel: HTMLElement) {
  const slider = panel.querySelector<HTMLInputElement>(reasoning);
  if (!slider || slider.disabled || slider.closest("[hidden]") || slider.min !== "0" || slider.step !== "1")
    return;
  const count = Number(slider.max) + 1;
  if (!Number.isInteger(count) || count < 2) return;
  // BB puts icon modes (e.g. Persistent) next to, not inside, the slider.
  const icons = slider.parentElement?.parentElement;
  const extra = icons ? buttons(icons, ":scope > button[aria-pressed][title]").filter(enabled) : [];
  return { slider, count, extra };
}

function selectEffort(panel: HTMLElement, index: number) {
  const controls = effortControls(panel);
  if (!controls) return false;
  const { slider, count, extra } = controls;
  if (index >= count) {
    const button = extra[index - count];
    if (button?.getAttribute("aria-pressed") === "false") button.click();
    return true;
  }
  const special = extra.find((b) => b.getAttribute("aria-pressed") === "true");
  if (special && Number(slider.value) === index) special.click();
  else if (Number(slider.value) !== index) {
    const delta = index - Number(slider.value);
    if (delta > 0) slider.stepUp(delta);
    else slider.stepDown(-delta);
    slider.dispatchEvent(new Event("input", { bubbles: true }));
  }
  return true;
}

// Some models expose a switch and others have a Speed group with more than
// two tiers. Match exact labels so "Fast" can never pick "Ultrafast".
function fastTarget(panel: HTMLElement) {
  const settings = panel.querySelector(".model-picker-body:not([hidden]) .model-picker-settings");
  if (!settings) return;
  const toggle = settings.querySelector<HTMLButtonElement>(fastSwitch);
  if (toggle) return enabled(toggle) ? toggle : undefined;
  const modes = buttons(settings, speedGroup + ' button[role="radio"]');
  const findMode = (name: string) =>
    modes.find((b) => (b.getAttribute("aria-label") ?? b.textContent)?.trim().toLowerCase() === name);
  const fast = findMode("fast");
  const normal = findMode("default");
  if (!fast || !normal || !enabled(fast) || !enabled(normal)) return;
  return fast.getAttribute("aria-checked") === "true" ? normal : fast;
}

function providerStep(panel: HTMLElement, direction: number) {
  const providers = buttons(panel, providerGroup + " > button[aria-pressed]").filter(enabled);
  const current = providers.findIndex((b) => b.getAttribute("aria-pressed") === "true");
  if (current < 0 || providers.length < 2) return false;
  const target = providers[(current + direction + providers.length) % providers.length];
  panel.querySelector("[" + preview + "]")?.removeAttribute(preview);
  const exit = panel.querySelector<HTMLButtonElement>(exitHandoff);
  // Returning to the original provider exits the native handoff preview.
  if (exit && target.title.endsWith(" (current thread)")) exit.click();
  else target.click();
  return true;
}

function chooseModel(panel: HTMLElement, direction: number, number?: number) {
  const all = rows(panel);
  const choices = all.filter(enabled);
  if (!choices.length) return false;
  const highlighted = choices.findIndex((b) => b.hasAttribute(preview));
  const current =
    highlighted >= 0 ? highlighted : choices.findIndex((b) => b.dataset.currentModel === "true");
  const pos =
    current < 0
      ? direction < 0
        ? choices.length - 1
        : 0
      : (current + direction + choices.length) % choices.length;
  const next = number === undefined ? choices[pos] : all[number];
  if (!next || !enabled(next)) return true;
  if (panel.querySelector(exitHandoff)) {
    // In this mode a model click adds context to a real draft. Only Enter
    // commits a highlighted row. Plain navigation never confirms a handoff.
    panel.querySelector("[" + preview + "]")?.removeAttribute(preview);
    next.setAttribute(preview, "");
  } else next.click();
  next.scrollIntoView?.({ block: "nearest" });
  return true;
}

function handleKey(e: KeyboardEvent, panel: HTMLElement, opener: HTMLButtonElement) {
  if (!(e.target instanceof HTMLElement) || e.defaultPrevented || e.ctrlKey || e.metaKey || isImeComposing(e))
    return;
  if (!panel.querySelector(".model-picker-body:not([hidden])")) return;
  const { key } = e;
  const input = panel.querySelector<HTMLInputElement>(search);
  const navigating = e.target === input || e.target === panel;
  // F6 moves into the native controls, where ordinary Tab traversal works.
  if (key === "F6" && !e.altKey && !e.shiftKey) {
    const controls = buttons(
      panel,
      modelList + " > button[aria-haspopup], .model-picker-settings button, " + providerGroup + " button",
    ).filter(enabled);
    const target = navigating
      ? (controls.find((b) => b.hasAttribute("aria-haspopup")) ??
        controls.find((b) => b.closest(".model-picker-settings")) ??
        controls[0])
      : (input ?? panel);
    if (!target) return;
    if (!e.repeat) target.focus();
    e.preventDefault();
    e.stopPropagation();
    return;
  }
  if (!navigating) return;
  const digit = shortcutDigit(e);
  const filtered = !!input?.value;
  if (e.altKey && (!digit || e.shiftKey || filtered)) return;
  if (e.target === input && !e.altKey && /^[0-9]$/.test(key)) return;
  // Leave horizontal arrows to BB. The picker already moves effort in
  // catalog order and preserves normal caret movement during a search.
  let handled = false;
  if (key === "Tab") {
    handled = providerStep(panel, e.shiftKey ? -1 : 1);
  } else if (!filtered && !e.shiftKey && key === " " && (e.target === input || e.target === panel)) {
    const fast = fastTarget(panel);
    if (fast && !e.repeat) fast.click();
    // Don't start a whitespace-only search when this model has no Fast tier.
    handled = true;
  } else if (!filtered && !e.shiftKey && (key === "ArrowDown" || key === "ArrowUp")) {
    handled = chooseModel(panel, key === "ArrowDown" ? 1 : -1);
  } else if (!filtered && digit && (e.altKey || e.shiftKey || !input)) {
    handled = e.shiftKey ? chooseModel(panel, 0, digit - 1) : selectEffort(panel, digit - 1);
  } else if (!filtered && !e.shiftKey && key === "Enter" && (e.target === input || e.target === panel)) {
    const selected = panel.querySelector<HTMLButtonElement>("button[" + preview + "]");
    if (!e.repeat && selected && enabled(selected) && panel.querySelector(exitHandoff)) selected.click();
    else if (!e.repeat && !selected && !panel.querySelector(exitHandoff)) opener.click();
    handled = true;
  }
  if (handled) {
    e.preventDefault();
    e.stopPropagation();
    return true;
  }
}

const rules = `
.model-picker-popover [data-model-keys-hint]::after {
  content:attr(data-model-keys-hint); font:500 11px/1.5 system-ui;
  color:var(--muted-foreground); margin-left:auto; white-space:nowrap;
  text-overflow:ellipsis; overflow:hidden; pointer-events:none;
}
.model-picker-popover [role=group][data-model-keys-hint]::after {padding:0 3px 3px 8px}
.model-picker-popover div[data-model-keys-hint]:not([role])::after {float:right}
.model-picker-popover button[data-model-keys-hint] > * {order:1}
.model-picker-popover button[data-model-keys-hint]::after {margin-left:0}
.model-picker-popover [data-model-keys-preview] {
  background:var(--state-active);outline:1px solid var(--ring);outline-offset:-1px;
}`;

function decorate(panel: HTMLElement) {
  const group = panel.querySelector<HTMLElement>(providerGroup);
  const active = group?.querySelector<HTMLButtonElement>("button[aria-pressed=true]");
  if (active && group) {
    const canSwitch = buttons(group, "button[aria-pressed]").filter(enabled).length > 1;
    group.setAttribute(hint, active.title + (canSwitch ? "  ·  Tab" : ""));
  } else group?.removeAttribute(hint);
  const list = panel.querySelector(modelList);
  const header = list?.firstElementChild;
  const filtered = !!panel.querySelector<HTMLInputElement>(search)?.value;
  if (filtered) panel.querySelector("[" + preview + "]")?.removeAttribute(preview);
  const handoff = panel.querySelector(exitHandoff);
  const handoffHint = panel.querySelector("[" + preview + "]") ? "↵ Handoff" : "Pick a model";
  if (header?.tagName === "DIV") {
    if (rows(panel).length)
      header.setAttribute(hint, filtered ? "↑ ↓   ↵" : (handoff ? handoffHint + "  ·  " : "") + "↑ ↓");
    else header.removeAttribute(hint);
  }
  const label = panel.querySelector('button[aria-label^="Reasoning "]');
  if (effortControls(panel) && !filtered) label?.setAttribute(hint, "← →");
  else label?.removeAttribute(hint);
  const speed = panel.querySelector(".model-picker-settings")?.querySelector(fastSwitch + "," + speedGroup);
  const caption = speed?.previousElementSibling;
  if (caption?.matches("span,div") && /^(Fast mode|Speed)$/i.test(caption.textContent?.trim() ?? "")) {
    if (!filtered && fastTarget(panel)) caption.setAttribute(hint, "Space");
    else caption.removeAttribute(hint);
  }
}

function clear(panel: HTMLElement) {
  for (const attr of [hint, preview]) {
    for (const el of panel.querySelectorAll("[" + attr + "]")) el.removeAttribute(attr);
  }
}

export function enhanceNative({ signal }: PluginContentScriptContext) {
  const style = document.createElement("style");
  style.textContent = rules;
  document.head.append(style);
  let active: HTMLElement | undefined;
  // Enter can close the picker and restore the editor before keyup. Consume
  // repeats from that press so they cannot submit the newly focused draft.
  let pickerEnter = false;
  window.addEventListener(
    "keyup",
    (event) => {
      if (event.key === "Enter") pickerEnter = false;
    },
    { signal, capture: true },
  );
  window.addEventListener(
    "blur",
    () => {
      pickerEnter = false;
    },
    { signal },
  );
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Enter" || !(event.target instanceof Element)) return;
      if (!event.repeat) {
        const native = event.target.closest(popup);
        pickerEnter =
          !isImeComposing(event) &&
          (!!(native && owner(native)) || !!event.target.closest("[data-model-keys-editor]"));
      } else if (pickerEnter && event.target.closest(composerRoot)) {
        event.preventDefault();
        event.stopPropagation();
      }
    },
    { signal, capture: true },
  );
  let frame = 0;
  const observer = new MutationObserver(() => {
    if (!active) return;
    if (!active.matches(popup) || !active.isConnected) detach();
    else decorate(active);
  });
  function detach() {
    observer.disconnect();
    if (active) clear(active);
    active = undefined;
    cancelAnimationFrame(frame);
  }
  function link(target: EventTarget | null) {
    const panel = target instanceof Element ? target.closest<HTMLElement>(popup) : null;
    if (!panel) return;
    const opener = owner(panel);
    if (!opener) return;
    if (active !== panel) {
      detach();
      active = panel;
      decorate(panel);
      observer.observe(panel, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: [
          "aria-pressed",
          "data-state",
          "value",
          "max",
          "hidden",
          "disabled",
          "aria-disabled",
          preview,
        ],
      });
    }
    return { panel, opener };
  }
  document.addEventListener(
    "focusin",
    (e) => {
      const button = e.target;
      if (
        button instanceof HTMLButtonElement &&
        returnFocus.has(button) &&
        button.getAttribute("aria-expanded") === "false"
      ) {
        const restore = returnFocus.get(button);
        returnFocus.delete(button);
        queueMicrotask(() => {
          if (
            !signal.aborted &&
            document.activeElement === button &&
            button.getAttribute("aria-expanded") === "false"
          )
            restore?.();
        });
      }
      link(e.target);
    },
    { signal, capture: true },
  );
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (!active || !(e.target instanceof Element) || active.contains(e.target)) return;
      const button = owner(active);
      if (button) returnFocus.delete(button);
    },
    { signal, capture: true },
  );
  document.addEventListener(
    "keydown",
    (e) => {
      const linked = link(e.target);
      if (!linked) return;
      if (handleKey(e, linked.panel, linked.opener) && e.key === "Tab") {
        // A short model list has no search input. Keep arrow keys in the picker
        // when switching between providers mounts or removes that input.
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => {
          const panel = linked.panel;
          if (!panel.matches(popup) || !panel.isConnected) return;
          if (document.activeElement === document.body || panel.contains(document.activeElement))
            (panel.querySelector<HTMLElement>(search) ?? panel).focus({ preventScroll: true });
        });
      }
    },
    { signal, capture: true },
  );
  link(document.activeElement);
  return () => {
    detach();
    style.remove();
  };
}
