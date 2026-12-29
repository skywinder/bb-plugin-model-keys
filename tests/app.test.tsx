// @vitest-environment jsdom
import { fireEvent, cleanup, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import type { PluginBrowserBbSdk } from "@get-bb/plugin-sdk/app";
import type { Preset } from "../pins";
import type { rpcContract } from "../server";
import type { Catalog, Provider } from "../src/catalog";

afterEach(cleanup);
const selection = { providerId: "one", model: "m1", reasoningLevel: "high" };
const text = "Synthetic draft — keep this text";
const empty = (): (Preset | null)[] => [null, null, null, null, null];

function catalog(providerId = "one"): Catalog {
  return {
    permissionCeiling: "auto",
    providers: ["one", "two", "three"].map(
      (id) =>
        ({
          id,
          displayName: id,
          available: true,
          capabilities: { supportsServiceTier: id === "one" },
          serviceTiers: [{ id: "fast", label: "Fast" }],
        }) as Provider,
    ),
    modelLoadError: null,
    selectedOnlyModels: [],
    models: (providerId === "two" ? ["t1", "t2"] : ["m1", "m2"]).map((model, index) => ({
      id: "id-" + model,
      model,
      displayName: "Model " + model,
      description: "",
      isDefault: index === 0,
      supportedServiceTiers: index === 0 ? undefined : [],
      defaultReasoningEffort: "low",
      reasoningDiscovery: "known",
      supportedReasoningEfforts: ["low", "high"].map((reasoningEffort) => ({
        reasoningEffort,
        description: "",
      })),
    })),
  };
}

async function mount(
  thread = false,
  presets = empty(),
  loader?: PluginBrowserBbSdk["providers"]["models"],
  { serviceTier = "default", allowFastServiceTier = true } = {},
  list: () => (Preset | null)[] | Promise<(Preset | null)[]> = () => presets,
) {
  const app = await loadPluginApp(() => import("../app"));
  const popup = app.composerCustomizations[0].experimental_popups![0];
  const view = renderSlot<{}, typeof rpcContract>(
    popup,
    {},
    {
      composer: {
        text,
        selection: { ...selection, serviceTier },
        scope: thread
          ? { kind: "thread", projectId: "p", environmentId: "e", threadId: "t" }
          : { kind: "new-thread", projectId: "p" },
      },
      sdk: {
        providers: { models: loader ?? (async (args) => catalog(args?.providerId)) },
        system: {
          config: async () =>
            ({ generalSettings: { allowFastServiceTier } }) as Awaited<
              ReturnType<PluginBrowserBbSdk["system"]["config"]>
            >,
        },
      },
      rpc: {
        list,
        put: ({ slot, preset }) => {
          presets[slot - 1] = preset;
          return presets;
        },
      },
    },
  );
  const input = view.getByRole("combobox");
  const press = (key: string, options = {}) => fireEvent.keyDown(input, { key, ...options });
  await view.findByText("Model m1");
  return { view, press, input, log: view.inspection.composer };
}

it("registers rebindable composer commands and no global commands", async () => {
  const app = await loadPluginApp(() => import("../app"));
  expect(app.commands).toHaveLength(0);
  expect(app.composerCommands.map((c) => c.defaultShortcut?.key)).toEqual([
    "F2",
    "k",
    "1",
    "2",
    "3",
    "4",
    "5",
  ]);
  for (const command of app.composerCommands) {
    expect(command.scopes).toEqual(["new-thread", "thread"]);
    if (command.id === "native")
      expect(command.defaultShortcut).toEqual({
        key: "F2",
        mod: false,
        meta: false,
        control: false,
        alt: false,
        shift: false,
      });
    else expect(command.defaultShortcut).toMatchObject({ mod: true, alt: true });
  }
});

it("changes provider, model and effort together only on Enter and preserves the draft", async () => {
  const { view, press, input, log } = await mount();
  expect(document.activeElement).toBe(input);
  press("Tab");
  await view.findByText("Model t1");
  press("ArrowDown");
  press("1", { altKey: true });
  expect(log.selections).toEqual([]);
  press("Enter");
  await waitFor(() =>
    expect(log.selections).toEqual([{ providerId: "two", model: "t2", reasoningLevel: "low" }]),
  );
  expect(log.text).toBe(text);
  expect(log.submits).toEqual([]);
});

it("keeps caret arrows, spaces and digits while searching, and clears the filter on a provider change", async () => {
  const { view, press, input, log } = await mount();
  fireEvent.change(input, { target: { value: "model" } });
  for (const key of ["ArrowLeft", "ArrowRight", " ", "1"]) expect(press(key)).toBe(true);
  expect(view.getByRole("button", { name: "Fast mode" }).getAttribute("aria-pressed")).toBe("false");
  expect(press("Tab", { shiftKey: true })).toBe(false);
  await view.findByText("Model m1");
  expect(view.getByRole("button", { name: "three" }).getAttribute("aria-pressed")).toBe("true");
  expect((input as HTMLInputElement).value).toBe("");
  press("Tab");
  await view.findByText("Model m1");
  expect(view.getByRole("button", { name: "one" }).getAttribute("aria-pressed")).toBe("true");
  expect(log.selections).toEqual([]);
});

it("keeps a filtered model when clearing its query and accepts effort by number", async () => {
  const { view, press, input, log } = await mount();
  fireEvent.change(input, { target: { value: "m2" } });
  expect(view.queryByText("Model m1")).toBeNull();
  fireEvent.click(view.getByRole("button", { name: "Clear filter" }));
  press("1", { altKey: true });
  press("Enter");
  await waitFor(() => expect(log.selections).toEqual([{ model: "m2", reasoningLevel: "low" }]));
});

it("cycles effort with horizontal arrows and models with vertical arrows, without changing providers", async () => {
  const { view, press, log } = await mount();
  press("ArrowLeft");
  expect(view.getByRole("button", { name: /Low/ }).getAttribute("aria-pressed")).toBe("true");
  press("ArrowRight");
  expect(view.getByRole("button", { name: /High/ }).getAttribute("aria-pressed")).toBe("true");
  press("ArrowRight");
  press("ArrowUp");
  expect(view.getByRole("option", { name: /Model m2/ }).getAttribute("aria-selected")).toBe("true");
  expect(log.selections).toEqual([]);
  press("Enter");
  await waitFor(() => expect(log.selections).toEqual([{ model: "m2", reasoningLevel: "low" }]));
});

it("stages Fast on Space, ignores repeats and commits only the explicit tier on Enter", async () => {
  const { view, press, log } = await mount();
  const fast = view.getByRole("button", { name: "Fast mode" });
  expect(fireEvent.keyDown(fast, { key: " " })).toBe(true);
  expect(fast.getAttribute("aria-pressed")).toBe("false");
  press(" ");
  press(" ", { repeat: true });
  expect(fast.getAttribute("aria-pressed")).toBe("true");
  expect(log.selections).toEqual([]);
  press("Enter");
  await waitFor(() => expect(log.selections).toEqual([{ serviceTier: "fast" }]));
  expect(log.submits).toEqual([]);
});

it("can turn an existing Fast selection off in a thread", async () => {
  const { view, press, log } = await mount(true, empty(), undefined, { serviceTier: "fast" });
  expect(view.getByRole("button", { name: "Fast mode" }).getAttribute("aria-pressed")).toBe("true");
  press(" ");
  press("Enter");
  await waitFor(() => expect(log.selections).toEqual([{ serviceTier: "default" }]));
});

it("drops staged Fast on an unsupported model and does not change the service tier", async () => {
  const { view, press, log } = await mount();
  press(" ");
  press("ArrowDown");
  expect(view.queryByRole("button", { name: "Fast mode" })).toBeNull();
  expect(press(" ")).toBe(false);
  press("Enter");
  await waitFor(() => expect(log.selections).toEqual([{ model: "m2", reasoningLevel: "high" }]));
});

it("does not offer Fast when disabled in BB", async () => {
  const { view, press, log } = await mount(false, empty(), undefined, { allowFastServiceTier: false });
  expect(view.queryByRole("button", { name: "Fast mode" })).toBeNull();
  expect(press(" ")).toBe(false);
  press("1", { altKey: true });
  press("Enter");
  await waitFor(() => expect(log.selections).toEqual([{ reasoningLevel: "low" }]));
});

it("keeps Fast out of saved and applied presets and switches the panel with Shift+Space", async () => {
  const presets = empty();
  const { view, press, log } = await mount(false, presets);
  press(" ");
  press("1", { altKey: true });
  press("!", { code: "Digit1", shiftKey: true });
  await view.findByText("Saved to preset 1");
  expect(presets[0]).toEqual({ ...selection, reasoningLevel: "low" });
  press(" ", { shiftKey: true });
  const panel = view.getByRole("group", { name: "Presets 1 to 5" });
  fireEvent.keyDown(panel, { key: " ", shiftKey: true });
  expect(view.getByRole("combobox")).toBe(document.activeElement);
  fireEvent.click(view.getByRole("button", { name: /Presets/ }));
  fireEvent.click(view.getByRole("button", { name: /Model m1/ }));
  await waitFor(() => expect(log.selections).toEqual([{ reasoningLevel: "low" }]));
});

it("keeps cross-provider presets unavailable inside a thread", async () => {
  const presets = empty();
  presets[0] = { ...selection, providerId: "two", model: "t2" };
  const { view, press, log } = await mount(true, presets);
  expect(view.getByRole("group", { name: "Provider" })).toBeTruthy();
  press(" ", { shiftKey: true });
  const group = view.getByRole("group", { name: "Presets 1 to 5" });
  expect(view.getByText(/New thread only/)).toBeTruthy();
  fireEvent.keyDown(group, { key: "1" });
  expect((await view.findByRole("alert")).textContent).toContain("handoff");
  expect(log.selections).toEqual([]);
  expect(log.text).toBe(text);
});

it("saves the preview via a physical Shift+digit and clears it without switching", async () => {
  const presets = empty();
  const { view, press, log } = await mount(false, presets);
  press("ArrowDown");
  press("!", { code: "Digit1", shiftKey: true });
  await view.findByText("Saved to preset 1");
  expect(presets[0]).toEqual({ ...selection, model: "m2" });
  press(" ", { shiftKey: true });
  fireEvent.click(view.getByRole("button", { name: "Clear preset 1" }));
  await view.findByText("Cleared preset 1");
  expect(presets).toEqual(empty());
  expect(log.selections).toEqual([]);
});

it("does not treat IME confirmation, repeats, modified keys or Escape as Apply", async () => {
  const { press, log } = await mount();
  press("ArrowDown");
  press("Enter", { isComposing: true });
  press("Enter", { repeat: true });
  press("Enter", { ctrlKey: true });
  press("Escape");
  expect(log.selections).toEqual([]);
  expect(log.submits).toEqual([]);
});

it("aborts a superseded catalog request and ignores a late result", async () => {
  let finish!: (result: Catalog) => void;
  const delayed = new Promise<Catalog>((resolve) => {
    finish = resolve;
  });
  const loader = vi.fn<PluginBrowserBbSdk["providers"]["models"]>(async (args) =>
    args?.providerId === "two" ? delayed : catalog(),
  );
  const { view, press } = await mount(false, empty(), loader);
  press("Tab");
  press("Tab", { shiftKey: true });
  expect(loader.mock.calls[1][0]?.signal?.aborted).toBe(true);
  finish(catalog("two"));
  await view.findByText("Model m1");
  expect(view.queryByText("Model t1")).toBeNull();
});

it("does not apply a fallback model when the provider requires sign-in", async () => {
  const { view, press, log } = await mount(false, empty(), async (args) => {
    const result = catalog(args?.providerId);
    if (args?.providerId === "two")
      result.modelLoadError = { code: "auth_required", providerId: "two", detail: null };
    return result;
  });
  press("Tab");
  await view.findByText("Sign in to this provider in BB.");
  expect(view.queryByText("Model t1")).toBeNull();
  press("Enter");
  expect(log.selections).toEqual([]);
});

it("applies an assigned shortcut directly and opens the picker for an empty one", async () => {
  const { experimental_makeActionContext } = await import("@get-bb/plugin-sdk/testing");
  const app = await loadPluginApp(() => import("../app"));
  const open = vi.fn(() => true);
  const setSelection = vi.fn(async (change) => ({ ...selection, ...change }));
  const composer = {
    scope: { kind: "new-thread", projectId: "p" },
    key: "new",
    selection,
    experimental_openPopup: open,
    setSelection,
    isSubmitting: false,
  } as unknown as import("@get-bb/plugin-sdk/app").PluginComposerApi;
  const sdk = experimental_makeActionContext().sdk;
  const presets = empty();
  presets[4] = { ...selection, providerId: "two", model: "t2" };
  const callRpc = vi.fn(async () => presets);
  const context = {
    ...experimental_makeActionContext(),
    composer,
    sdk: {
      ...sdk,
      providers: { models: async () => catalog("two") },
      plugins: { callRpc },
    } as unknown as PluginBrowserBbSdk,
  };
  await app.composerCommands.find((c) => c.id === "preset-5")!.run(context);
  expect(setSelection).toHaveBeenCalledWith(presets[4]);
  expect(open).not.toHaveBeenCalled();
  await app.composerCommands.find((c) => c.id === "preset-1")!.run(context);
  expect(open).toHaveBeenCalledWith("switcher");
  expect(setSelection).toHaveBeenCalledTimes(1);
});

it("allows a thread provider preview even with a query and asks before handoff", async () => {
  const { view, input, press, log } = await mount(true);
  fireEvent.change(input, { target: { value: "m2" } });
  press("ArrowRight", { shiftKey: true });
  expect((input as HTMLInputElement).value).toBe("m2");
  press("Tab");
  await view.findByText("Model t1");
  expect((input as HTMLInputElement).value).toBe("");
  press("Enter");
  expect((await view.findByRole("alert")).textContent).toMatch(
    /context to your draft.*next send creates a new thread/,
  );
  press("Enter", { repeat: true });
  expect(log.selections).toEqual([]);
  press("ArrowDown");
  expect(view.queryByRole("alert")).toBeNull();
  press("Enter");
  expect(view.getByRole("button", { name: /Confirm handoff/ })).toBeTruthy();
  expect(log.selections).toEqual([]);
  press("Enter");
  await waitFor(() =>
    expect(log.selections).toEqual([{ providerId: "two", model: "t2", reasoningLevel: "high" }]),
  );
  expect(log.submits).toEqual([]);
});

it("keeps even the first digit for model names and never overwrites a preset while filtering", async () => {
  const presets = empty();
  presets[2] = { ...selection, model: "saved" };
  const { press, input, log, view } = await mount(false, presets);
  expect(press("1", { code: "Digit1" })).toBe(true);
  expect(press("3", { shiftKey: true, code: "Digit3" })).toBe(true);
  fireEvent.change(input, { target: { value: "model" } });
  expect(press("#", { shiftKey: true, code: "Digit3" })).toBe(true);
  expect(press("3", { shiftKey: true, code: "Digit3" })).toBe(true);
  expect(presets[2]?.model).toBe("saved");
  expect(log.selections).toEqual([]);
  expect(view.queryByText(/Saved to preset/)).toBeNull();
});

it("lets F6 and Tab reach editor controls and ignores NumLock-off navigation in presets", async () => {
  const presets = empty();
  presets[3] = { ...selection, model: "m2" };
  const { view, input, press, log } = await mount(false, presets);
  press("F6");
  const button = document.activeElement!;
  expect(button.tagName).toBe("BUTTON");
  expect(fireEvent.keyDown(button, { key: "Tab" })).toBe(true);
  fireEvent.keyDown(button, { key: "F6" });
  expect(document.activeElement).toBe(input);
  press(" ", { shiftKey: true });
  const panel = view.getByRole("group", { name: "Presets 1 to 5" });
  expect(fireEvent.keyDown(panel, { key: "ArrowLeft", code: "Numpad4" })).toBe(true);
  expect(log.selections).toEqual([]);
});

it("cancels an in-flight preset lookup on Escape before the BB selection changes", async () => {
  let finish!: (result: Catalog) => void;
  const delayed = new Promise<Catalog>((resolve) => {
    finish = resolve;
  });
  const loader = vi
    .fn<PluginBrowserBbSdk["providers"]["models"]>()
    .mockResolvedValueOnce(catalog())
    .mockReturnValueOnce(delayed);
  const presets = empty();
  presets[0] = { ...selection, model: "m2" };
  const { view, press, log } = await mount(false, presets, loader);
  press(" ", { shiftKey: true });
  const panel = view.getByRole("group", { name: "Presets 1 to 5" });
  fireEvent.keyDown(panel, { key: "1" });
  const signal = loader.mock.calls[1][0]?.signal;
  fireEvent.keyDown(panel, { key: "Escape" });
  expect(signal?.aborted).toBe(true);
  finish(catalog());
  await delayed;
  await Promise.resolve();
  expect(log.selections).toEqual([]);
  expect(log.submits).toEqual([]);
});

it("only offers to save a search match when a model is selected", async () => {
  const { view, input } = await mount();
  fireEvent.change(input, { target: { value: "m2" } });
  expect(view.getByText("Open Presets to save this match")).toBeTruthy();
  fireEvent.change(input, { target: { value: "not-a-model" } });
  expect(view.getByText("No matching models")).toBeTruthy();
  expect(view.queryByText("Open Presets to save this match")).toBeNull();
});

it("preserves a failed preset read across panels and retries without writing a slot", async () => {
  const presets = empty();
  presets[0] = { ...selection, model: "m2" };
  const list = vi.fn().mockRejectedValueOnce(new Error("Offline")).mockResolvedValueOnce(presets);
  const { view, press, log } = await mount(false, presets, undefined, {}, list);
  await view.findByText("Open Presets to retry loading");
  press(" ", { shiftKey: true });
  expect(view.getByRole("alert").textContent).toContain("Offline");
  expect(view.queryByText("Loading…")).toBeNull();
  expect(view.queryByText("Save selection here")).toBeNull();
  fireEvent.click(view.getByRole("button", { name: "Retry" }));
  await view.findByRole("button", { name: /Clear preset 1/ });
  expect(list).toHaveBeenCalledTimes(2);
  expect(view.queryByRole("alert")).toBeNull();
  expect(presets[0]?.model).toBe("m2");
  expect(log.selections).toEqual([]);
  expect(log.submits).toEqual([]);
});
