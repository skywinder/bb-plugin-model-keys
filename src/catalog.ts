import type {
  ComposerSelection,
  PluginBrowserBbSdk,
  PluginComposerApi,
  PluginComposerScope,
} from "@get-bb/plugin-sdk/app";
import type { Preset } from "../pins";

type Providers = PluginBrowserBbSdk["providers"];
export type Catalog = Awaited<ReturnType<Providers["models"]>>;
export type Model = Catalog["models"][number];
export type Provider = Catalog["providers"][number];

export function route(scope: PluginComposerScope, selection: ComposerSelection) {
  if (scope.kind === "thread" && scope.environmentId) return { environmentId: scope.environmentId };
  const env = selection.environment;
  if (env?.type === "reuse") return { environmentId: env.environmentId };
  const hostId =
    env?.type === "host"
      ? env.hostId
      : env?.type === "provider" && env.machine?.type === "existing"
        ? env.machine.hostId
        : undefined;
  return { hostId, projectId: selection.projectId ?? scope.projectId ?? undefined };
}

export function loadCatalog(
  sdk: PluginBrowserBbSdk,
  composer: PluginComposerApi,
  providerId: string | undefined,
  signal?: AbortSignal,
) {
  const current = composer.selection ?? {};
  return sdk.providers.models({
    ...route(composer.scope, current),
    providerId,
    preferCached: true,
    signal,
    selectedModel: providerId === current.providerId ? current.model : undefined,
  });
}

export function catalogError(catalog: Catalog) {
  const issue = catalog.modelLoadError;
  if (!issue) return "";
  if (issue.code === "auth_required") return "Sign in to this provider in BB.";
  if (issue.code === "missing_executable") return "Provider executable not found on this machine.";
  return "BB could not load this model catalog.";
}

export function modelsFor(catalog: Catalog, providerId: string, current: ComposerSelection) {
  const models = [...catalog.models];
  // Retired models can still have a reasoning picker on their original thread.
  const retained = catalog.selectedOnlyModels.find((m) => m.model === current.model);
  if (retained && current.providerId === providerId && !models.some((m) => m.model === retained.model)) {
    models.unshift(retained);
  }
  return models;
}

export function filterModels(models: Model[], input: string) {
  if (!input.trim()) return models;
  const terms = input.trim().toLowerCase().split(/\s+/);
  return models.filter((m) => {
    const text = [m.displayName, m.model, m.routeProviderLabel].join(" ").toLowerCase();
    return terms.every((term) => text.includes(term));
  });
}

export function step<T>(items: readonly T[], index: number, direction: number) {
  return items[(index + items.length + direction) % items.length];
}

export function effortLabel(id: string) {
  if (id === "xhigh") return "XHigh";
  return id.charAt(0).toUpperCase() + id.slice(1);
}

export function effortsFor(model: Model, provider?: Provider) {
  return model.supportedReasoningEfforts.map((option) => ({
    id: option.reasoningEffort,
    label:
      option.label ??
      provider?.reasoningLevels?.find((l) => l.id === option.reasoningEffort)?.label ??
      effortLabel(option.reasoningEffort),
    description: option.description,
  }));
}

export function chooseEffort(model: Model, preferred?: string) {
  for (const id of [preferred, model.defaultReasoningEffort]) {
    if (id && model.supportedReasoningEfforts.some((option) => option.reasoningEffort === id)) return id;
  }
  return undefined;
}

export function supportsFast(provider: Provider, model: Model) {
  return (
    provider.available &&
    !!provider.capabilities?.supportsServiceTier &&
    !!provider.serviceTiers?.some((tier) => tier.id === "fast") &&
    (model.supportedServiceTiers === undefined ||
      model.supportedServiceTiers.some((tier) => tier.id === "fast"))
  );
}

export async function fastAllowed(sdk: PluginBrowserBbSdk, signal?: AbortSignal) {
  try {
    const config = await sdk.system.config({ signal });
    return config.generalSettings.allowFastServiceTier === true;
  } catch {
    // Keep ordinary model selection available if BB's settings cannot be read.
    return false;
  }
}

export function usable(composer: PluginComposerApi) {
  return (
    (composer.scope.kind === "new-thread" || composer.scope.kind === "thread") &&
    composer.selection !== null &&
    !composer.isSubmitting
  );
}

function checkScope(composer: PluginComposerApi, target: Preset, confirmedHandoff: boolean) {
  if (!usable(composer)) throw new Error("The model picker is unavailable here.");
  if (
    composer.scope.kind === "thread" &&
    composer.selection?.providerId !== target.providerId &&
    !confirmedHandoff
  ) {
    throw new Error("Use this preset in New thread. Switching providers here would start a handoff.");
  }
}

export function selectionKey(composer: PluginComposerApi) {
  const current = composer.selection ?? {};
  return JSON.stringify([
    composer.key,
    route(composer.scope, current),
    current.providerId,
    current.model,
    current.reasoningLevel,
    current.serviceTier,
  ]);
}

const pending = new Set<string>();

// Only the popup passes its previewed catalog. Presets never change speed
// or confirm a handoff.
export async function apply(
  composer: PluginComposerApi,
  sdk: PluginBrowserBbSdk,
  target: Preset,
  expected: string,
  loaded?: Catalog,
  {
    handoff,
    serviceTier,
    signal,
  }: { handoff?: "confirmed"; serviceTier?: "fast" | "default"; signal?: AbortSignal } = {},
) {
  signal?.throwIfAborted();
  const confirmedHandoff = !!loaded && handoff === "confirmed";
  checkScope(composer, target, confirmedHandoff);
  const key = composer.key;
  if (pending.has(key)) throw new Error("A change is already in progress.");
  pending.add(key);
  try {
    const catalog = loaded ?? (await loadCatalog(sdk, composer, target.providerId, signal));
    signal?.throwIfAborted();
    if (serviceTier) {
      const allowed = loaded && (await fastAllowed(sdk, signal));
      signal?.throwIfAborted();
      if (!allowed) throw new Error("Fast mode is unavailable in BB settings.");
    }
    if (selectionKey(composer) !== expected) throw new Error("Selection changed. Reopen Model Keys.");
    checkScope(composer, target, confirmedHandoff);
    const issue = catalogError(catalog);
    if (issue) throw new Error(issue);
    const provider = catalog.providers.find((p) => p.id === target.providerId);
    if (!provider?.available) throw new Error("This provider is unavailable on the selected machine.");
    const current = composer.selection!;
    const model = modelsFor(catalog, target.providerId, current).find((m) => m.model === target.model);
    if (!model) throw new Error("This model is no longer available here.");
    if (target.reasoningLevel && chooseEffort(model, target.reasoningLevel) !== target.reasoningLevel) {
      throw new Error("This model no longer offers the saved effort.");
    }
    if (serviceTier && !supportsFast(provider, model))
      throw new Error("Fast mode is unavailable for this model.");
    const change: ComposerSelection = {};
    const switching = current.providerId !== target.providerId;
    if (switching) change.providerId = target.providerId;
    if (switching || target.model !== current.model) change.model = target.model;
    if (serviceTier && (change.model || current.serviceTier !== serviceTier))
      change.serviceTier = serviceTier;
    if (target.reasoningLevel && (change.model || current.reasoningLevel !== target.reasoningLevel)) {
      change.reasoningLevel = target.reasoningLevel;
    }
    // A dismissed preview must not write, even if an SDK read ignored its signal.
    // BB does not support cancelling a selection once it has been dispatched.
    signal?.throwIfAborted();
    const result = Object.keys(change).length ? await composer.setSelection(change) : current;
    const exact =
      result.providerId === target.providerId &&
      result.model === target.model &&
      (!target.reasoningLevel || result.reasoningLevel === target.reasoningLevel) &&
      (!serviceTier || result.serviceTier === serviceTier);
    const summary = [
      result.providerId === provider.id ? provider.displayName : result.providerId,
      result.model === target.model ? model.displayName : result.model,
      result.reasoningLevel &&
        (provider.reasoningLevels?.find((l) => l.id === result.reasoningLevel)?.label ??
          effortLabel(result.reasoningLevel)),
      serviceTier && (result.serviceTier === "fast" ? "Fast" : effortLabel(result.serviceTier ?? "default")),
    ]
      .filter(Boolean)
      .join(" · ");
    return { exact, summary };
  } finally {
    pending.delete(key);
  }
}
