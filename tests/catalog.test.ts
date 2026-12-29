import type {
  ComposerSelection,
  PluginBrowserBbSdk,
  PluginComposerApi,
  PluginComposerScope,
} from "@get-bb/plugin-sdk/app";
import { describe, expect, it, vi } from "vitest";
import {
  apply,
  chooseEffort,
  filterModels,
  modelsFor,
  route,
  selectionKey,
  supportsFast,
  type Catalog,
  type Model,
  type Provider,
} from "../src/catalog";

const draft = { kind: "new-thread", projectId: "project" } as const;
const thread = {
  kind: "thread",
  projectId: "project",
  environmentId: "active",
  threadId: "thread",
} as const;
const current = { providerId: "alpha", model: "small", reasoningLevel: "low" };
const target = { providerId: "alpha", model: "large", reasoningLevel: "high" };

function model(name: string): Model {
  return {
    id: "catalog-" + name,
    model: name,
    displayName: name + " v2",
    description: "",
    isDefault: name === "small",
    reasoningDiscovery: "known",
    defaultReasoningEffort: "low",
    supportedReasoningEfforts: ["low", "high"].map((reasoningEffort) => ({
      reasoningEffort,
      description: "",
    })),
  };
}

function fixture(scope: PluginComposerScope = draft) {
  const selection: ComposerSelection = {
    ...current,
    serviceTier: "fast",
    permissionMode: "auto",
  };
  const catalog: Catalog = {
    models: [model("small"), model("large")],
    selectedOnlyModels: [model("legacy")],
    providers: ["alpha", "beta"].map(
      (id) => ({ id, displayName: id.toUpperCase(), available: true }) as Provider,
    ),
    modelLoadError: null,
    permissionCeiling: "full",
  };
  const models = vi.fn<PluginBrowserBbSdk["providers"]["models"]>().mockResolvedValue(catalog);
  const config = vi.fn(async () => ({ generalSettings: { allowFastServiceTier: true } }));
  const sdk = { providers: { models }, system: { config } } as unknown as PluginBrowserBbSdk;
  const setSelection = vi.fn<PluginComposerApi["setSelection"]>(async (change) => ({
    ...selection,
    ...change,
  }));
  const composer = {
    key: "draft",
    scope,
    selection,
    setSelection,
    isSubmitting: false,
  } as unknown as PluginComposerApi;
  const origin = selectionKey(composer);
  return { composer, sdk, origin, selection, catalog, models, setSelection, config };
}

describe("catalog routing", () => {
  it("uses the active or reused environment without mixing in a project", () => {
    const selection: ComposerSelection = {
      projectId: "other",
      environment: { type: "reuse", environmentId: "reused" },
    };
    expect(route(thread, selection)).toStrictEqual({ environmentId: "active" });
    expect(route(draft, selection)).toStrictEqual({ environmentId: "reused" });
  });

  it("follows the selected host and project in a new draft", () => {
    expect(
      route(draft, {
        projectId: "other",
        environment: {
          type: "host",
          hostId: "remote",
          workspace: { type: "personal" },
        },
      }),
    ).toEqual({ hostId: "remote", projectId: "other" });
  });

  it("routes provider environments through the chosen machine", () => {
    expect(
      route(draft, {
        environment: {
          type: "provider",
          environmentProviderId: "checkout",
          inputs: null,
          machine: { type: "existing", hostId: "remote" },
        },
      }),
    ).toEqual({ hostId: "remote", projectId: "project" });
  });
});

it("retains a retired model only for its current provider and selection", () => {
  const { catalog } = fixture();
  const legacy = { ...current, model: "legacy" };
  expect(modelsFor(catalog, "alpha", legacy)).toEqual([...catalog.selectedOnlyModels, ...catalog.models]);
  expect(modelsFor(catalog, "beta", legacy)).toEqual(catalog.models);
  expect(modelsFor(catalog, "alpha", current)).toEqual(catalog.models);
});

it("matches all filter terms across model and route names", () => {
  const match = { ...model("large"), routeProviderLabel: "North" };
  expect(filterModels([model("large"), match], " NORTH  v2 large ")).toEqual([match]);
});

it("prefers supported effort, then a supported default, then no level", () => {
  const small = model("small");
  expect(chooseEffort(small, "high")).toBe("high");
  expect(chooseEffort(small, "max")).toBe("low");
  expect(chooseEffort({ ...small, supportedReasoningEfforts: [] }, "high")).toBeUndefined();
});

describe("applying a selection", () => {
  it("changes provider in a new draft without querying for the previous model", async () => {
    const { composer, sdk, origin, models, setSelection } = fixture();
    const next = { ...target, providerId: "beta" };
    await expect(apply(composer, sdk, next, origin)).resolves.toMatchObject({
      exact: true,
    });
    expect(models).toHaveBeenCalledWith(
      expect.objectContaining({ providerId: "beta", projectId: "project" }),
    );
    expect(models.mock.calls[0][0]?.selectedModel).toBeUndefined();
    expect(setSelection.mock.calls).toStrictEqual([[next]]);
  });

  it("blocks cross-provider shortcuts and unconfirmed popup changes in an existing thread", async () => {
    const { composer, sdk, origin, catalog, models, setSelection } = fixture(thread);
    const next = { ...target, providerId: "beta" };
    await expect(apply(composer, sdk, next, origin)).rejects.toThrow(/handoff/);
    await expect(apply(composer, sdk, next, origin, catalog)).rejects.toThrow(/handoff/);
    await expect(apply(composer, sdk, next, origin, undefined, { handoff: "confirmed" })).rejects.toThrow(
      /handoff/,
    );
    expect(models).not.toHaveBeenCalled();
    expect(setSelection).not.toHaveBeenCalled();
  });

  it("applies only the confirmed provider, model and effort from a thread preview", async () => {
    const { composer, sdk, origin, catalog, models, setSelection } = fixture(thread);
    const next = { ...target, providerId: "beta" };
    await expect(
      apply(composer, sdk, next, origin, catalog, { handoff: "confirmed" }),
    ).resolves.toMatchObject({
      exact: true,
    });
    expect(models).not.toHaveBeenCalled();
    expect(setSelection.mock.calls).toStrictEqual([[next]]);
  });

  it("still rejects a confirmed handoff when the original thread selection changed", async () => {
    const { composer, sdk, origin, selection, catalog, setSelection } = fixture(thread);
    selection.model = "large";
    const next = { ...target, providerId: "beta" };
    await expect(apply(composer, sdk, next, origin, catalog, { handoff: "confirmed" })).rejects.toThrow(
      /selection changed/i,
    );
    expect(setSelection).not.toHaveBeenCalled();
  });

  it("still checks provider availability after confirming a handoff", async () => {
    const { composer, sdk, origin, catalog, setSelection } = fixture(thread);
    catalog.providers[1].available = false;
    const next = { ...target, providerId: "beta" };
    await expect(apply(composer, sdk, next, origin, catalog, { handoff: "confirmed" })).rejects.toThrow(
      /unavailable/,
    );
    expect(setSelection).not.toHaveBeenCalled();
  });

  it("does not hand off automatically to another provider when the model name matches", async () => {
    const { composer, sdk, origin, models, setSelection } = fixture(thread);
    await expect(apply(composer, sdk, { ...current, providerId: "beta" }, origin)).rejects.toThrow(/handoff/);
    expect(models).not.toHaveBeenCalled();
    expect(setSelection).not.toHaveBeenCalled();
  });

  it("only writes model and effort in the same thread", async () => {
    const { composer, sdk, origin, models, setSelection } = fixture(thread);
    await apply(composer, sdk, target, origin);
    expect(models).toHaveBeenCalledWith(
      expect.objectContaining({
        environmentId: "active",
        selectedModel: "small",
      }),
    );
    expect(setSelection.mock.calls).toStrictEqual([[{ model: "large", reasoningLevel: "high" }]]);
  });

  it("skips unchanged controls, including a fully matching preset", async () => {
    const { composer, sdk, origin, catalog, setSelection, models } = fixture(thread);
    await apply(composer, sdk, current, origin, catalog);
    await apply(composer, sdk, { ...current, reasoningLevel: "high" }, origin, catalog);
    expect(setSelection.mock.calls).toStrictEqual([[{ reasoningLevel: "high" }]]);
    expect(models).not.toHaveBeenCalled();
  });

  it("rejects a saved effort that has disappeared instead of choosing the default", async () => {
    const { composer, sdk, origin, setSelection } = fixture();
    await expect(apply(composer, sdk, { ...target, reasoningLevel: "max" }, origin)).rejects.toThrow(
      /effort/,
    );
    expect(setSelection).not.toHaveBeenCalled();
  });

  it("reports the settled selection when BB reconciles a request", async () => {
    const { composer, sdk, origin, setSelection } = fixture();
    setSelection.mockResolvedValueOnce({ ...target, reasoningLevel: "low" });
    await expect(apply(composer, sdk, target, origin)).resolves.toEqual({
      exact: false,
      summary: "ALPHA · large v2 · Low",
    });
  });

  it("does not apply a stale result after the user changes machine", async () => {
    const { composer, sdk, origin, selection, setSelection } = fixture();
    const request = apply(composer, sdk, target, origin);
    selection.environment = { type: "reuse", environmentId: "other" };
    await expect(request).rejects.toThrow(/selection changed/i);
    expect(setSelection).not.toHaveBeenCalled();
  });

  it("does not commit an already dismissed preview, even with its catalog loaded", async () => {
    const { composer, sdk, origin, catalog, setSelection } = fixture();
    const controller = new AbortController();
    controller.abort();
    await expect(apply(composer, sdk, target, origin, catalog, { signal: controller.signal })).rejects
      .toMatchObject({ name: "AbortError" });
    expect(setSelection).not.toHaveBeenCalled();
  });

  it("discards a preset lookup that ignored cancellation and releases the draft", async () => {
    const { composer, sdk, origin, models, setSelection } = fixture();
    const controller = new AbortController();
    const request = apply(composer, sdk, target, origin, undefined, { signal: controller.signal });
    expect(models.mock.calls[0][0]?.signal).toBe(controller.signal);
    controller.abort();
    await expect(request).rejects.toMatchObject({ name: "AbortError" });
    expect(setSelection).not.toHaveBeenCalled();
    await apply(composer, sdk, target, origin);
    expect(setSelection).toHaveBeenCalledTimes(1);
  });

  it("blocks overlapping changes to one draft and unlocks it after a failure", async () => {
    const { composer, sdk, origin, models, setSelection } = fixture();
    models.mockRejectedValueOnce(new Error("offline"));
    const first = apply(composer, sdk, target, origin);
    const second = apply(composer, sdk, target, origin);
    await Promise.all([
      expect(first).rejects.toThrow("offline"),
      expect(second).rejects.toThrow(/in progress/),
    ]);
    expect(models).toHaveBeenCalledTimes(1);
    await expect(apply(composer, sdk, target, origin)).resolves.toMatchObject({
      exact: true,
    });
    expect(setSelection).toHaveBeenCalledTimes(1);
  });
});

describe("Fast service tier", () => {
  const provider = {
    id: "alpha",
    available: true,
    displayName: "ALPHA",
    capabilities: { supportsServiceTier: true },
    serviceTiers: [{ id: "fast", label: "Priority" }],
  } as Provider;

  it("does not apply after dismissal when the Fast settings request ignores cancellation", async () => {
    const { composer, sdk, origin, catalog, config, setSelection } = fixture();
    catalog.providers[0] = provider;
    const controller = new AbortController();
    const request = apply(composer, sdk, current, origin, catalog, {
      serviceTier: "default",
      signal: controller.signal,
    });
    expect(config).toHaveBeenCalledWith({ signal: controller.signal });
    controller.abort();
    await expect(request).rejects.toMatchObject({ name: "AbortError" });
    expect(setSelection).not.toHaveBeenCalled();
  });

  it("requires the provider capability, exact tier id, and any model-specific restrictions", () => {
    const small = model("small");
    expect(supportsFast(provider, small)).toBe(true);
    expect(supportsFast(provider, { ...small, supportedServiceTiers: [{ id: "fast" }] })).toBe(true);
    expect(supportsFast(provider, { ...small, supportedServiceTiers: [] })).toBe(false);
    expect(supportsFast(provider, { ...small, supportedServiceTiers: [{ id: "default" }] })).toBe(false);
    expect(supportsFast({ ...provider, serviceTiers: [{ id: "other", label: "Fast" }] }, small)).toBe(false);
    expect(supportsFast({ ...provider, available: false }, small)).toBe(false);
    expect(
      supportsFast(
        { ...provider, capabilities: { ...provider.capabilities, supportsServiceTier: false } },
        small,
      ),
    ).toBe(false);
  });

  it("refuses a stale Fast toggle if model support disappeared", async () => {
    const { composer, sdk, selection, catalog, setSelection } = fixture();
    selection.serviceTier = "default";
    catalog.providers[0] = provider;
    catalog.models[0].supportedServiceTiers = [];
    await expect(
      apply(composer, sdk, current, selectionKey(composer), catalog, { serviceTier: "fast" }),
    ).rejects.toThrow(/Fast mode/);
    expect(setSelection).not.toHaveBeenCalled();
  });

  it("checks BB settings again at commit and treats a failed settings read as unavailable", async () => {
    const { composer, sdk, selection, catalog, setSelection, config } = fixture();
    selection.serviceTier = "default";
    catalog.providers[0] = provider;
    config
      .mockResolvedValueOnce({ generalSettings: { allowFastServiceTier: false } })
      .mockRejectedValueOnce(new Error("offline"));
    const commit = () =>
      apply(composer, sdk, current, selectionKey(composer), catalog, { serviceTier: "fast" });
    await expect(commit()).rejects.toThrow(/BB settings/);
    await expect(commit()).rejects.toThrow(/BB settings/);
    expect(setSelection).not.toHaveBeenCalled();
  });

  it("reports BB reconciliation when a selected tier does not stick", async () => {
    const { composer, sdk, selection, catalog, setSelection } = fixture();
    selection.serviceTier = "default";
    catalog.providers[0] = provider;
    setSelection.mockResolvedValueOnce(selection);
    await expect(
      apply(composer, sdk, current, selectionKey(composer), catalog, { serviceTier: "fast" }),
    ).resolves.toEqual({
      exact: false,
      summary: "ALPHA · small v2 · Low · Default",
    });
    expect(setSelection.mock.calls).toStrictEqual([[{ serviceTier: "fast" }]]);
  });
});

it("does not use fallback models when BB reports a catalog error", async () => {
  const { composer, sdk, origin, catalog, setSelection } = fixture();
  catalog.modelLoadError = { providerId: "alpha", code: "auth_required", detail: null };
  await expect(apply(composer, sdk, target, origin)).rejects.toThrow(/Sign in/);
  expect(setSelection).not.toHaveBeenCalled();
});
