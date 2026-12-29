import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  experimental_ProviderIcon as ProviderIcon,
  experimental_useCommandShortcut as useShortcut,
  useComposer,
  useRpc,
  useSdk,
} from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import { Button } from "../components/ui/button";
import { Icon } from "../components/ui/icon";
import { Input } from "../components/ui/input";
import { cn } from "../lib/utils";
import { isImeComposing, shortcutDigit } from "../lib/ime-keyboard";
import { slots, type Preset } from "../pins";
import type { rpcContract } from "../server";
import {
  apply,
  catalogError,
  chooseEffort,
  effortLabel,
  effortsFor,
  fastAllowed,
  filterModels,
  loadCatalog,
  modelsFor,
  selectionKey,
  step,
  supportsFast,
  type Provider,
  type Catalog,
} from "./catalog";

const keyStyle =
  "rounded border border-border bg-background px-1 font-sans text-[11px] font-medium text-muted-foreground";
const compact = "h-7 rounded-md px-2 text-xs";
const message = (error: unknown) => (error instanceof Error ? error.message : "Could not update Model Keys.");

function SlotLabel({ slot }: { slot: number }) {
  const hint = useShortcut("preset-" + slot);
  return <kbd className={keyStyle}>{hint?.label ?? "Unbound"}</kbd>;
}

export function Switcher() {
  const composer = useComposer();
  const sdk = useSdk();
  const rpc = useRpc<typeof rpcContract>();
  const listId = useId();
  const openShortcut = useShortcut("open");
  const filter = useRef<HTMLInputElement>(null);
  const activeRow = useRef<HTMLButtonElement>(null);
  const [origin] = useState(() => selectionKey(composer));
  const [initial] = useState(() => composer.selection ?? {});
  const isThread = composer.scope.kind === "thread";
  const [confirmHandoff, setConfirmHandoff] = useState(false);
  const [providerId, setProvider] = useState(initial.providerId);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [catalog, setCatalog] = useState<Catalog>();
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState("");
  const [modelId, setModel] = useState(initial.model);
  const [preferred, setEffort] = useState(initial.reasoningLevel);
  const [allowFast, setAllowFast] = useState(false);
  const [tier, setTier] = useState<"fast" | "default">();
  const [presets, setPresets] = useState<(Preset | null)[]>();
  const [presetError, setPresetError] = useState("");
  const [presetAttempt, setPresetAttempt] = useState(0);
  const [showPresets, setShowPresets] = useState(false);
  const presetPanel = useRef<HTMLDivElement>(null);
  const activeProvider = useRef<HTMLButtonElement>(null);
  const activeEffort = useRef<HTMLButtonElement>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pendingCommit = useRef<AbortController | null>(null);

  useLayoutEffect(() => () => pendingCommit.current?.abort(), []);

  useLayoutEffect(() => {
    (showPresets ? presetPanel : filter).current?.focus({ preventScroll: true });
  }, [showPresets]);

  useEffect(() => {
    let active = true;
    rpc.call("list").then(
      (values) => {
        if (!active) return;
        setPresetError("");
        setPresets(values);
      },
      (cause) => {
        if (active) setPresetError(message(cause) || "Try again.");
      },
    );
    return () => {
      active = false;
    };
  }, [rpc, presetAttempt]);

  useEffect(() => {
    const abort = new AbortController();
    void fastAllowed(sdk, abort.signal).then((allowed) => {
      if (!abort.signal.aborted) setAllowFast(allowed);
    });
    return () => abort.abort();
  }, [sdk]);

  useEffect(() => {
    const abort = new AbortController();
    setLoadError("");
    loadCatalog(sdk, composer, providerId, abort.signal).then(
      (next) => {
        if (abort.signal.aborted) return;
        const available = next.providers.filter((p) => p.available);
        setProviders(available);
        if (!providerId && available.length) {
          setProvider(available[0].id);
          return;
        }
        setCatalog(next);
        if (!available.some((p) => p.id === providerId))
          setLoadError("Provider unavailable on this machine.");
        else setLoadError(catalogError(next));
      },
      (cause) => {
        if (!abort.signal.aborted) setLoadError(message(cause));
      },
    );
    return () => abort.abort();
  }, [composer, sdk, providerId, attempt]);

  const provider = providers.find((p) => p.id === providerId);
  const models = catalog && provider && !loadError ? modelsFor(catalog, provider.id, initial) : [];
  const rows = filterModels(models, query);
  const model =
    rows.find((m) => m.model === modelId) ?? (query ? rows[0] : rows.find((m) => m.isDefault)) ?? rows[0];
  const cursor = rows.indexOf(model);
  const levels = model ? effortsFor(model, provider) : [];
  const effort = model && chooseEffort(model, preferred);
  const canFast = !!(allowFast && provider && model && supportsFast(provider, model));
  const fast = tier ? tier === "fast" : providerId === initial.providerId && initial.serviceTier === "fast";
  const preview =
    provider && model && !loadError
      ? { providerId: provider.id, model: model.model, ...(effort && { reasoningLevel: effort }) }
      : null;

  useLayoutEffect(() => {
    setConfirmHandoff(false);
  }, [providerId, model?.model, effort, tier, query, showPresets]);

  useLayoutEffect(() => {
    if (!canFast) setTier(undefined);
  }, [canFast]);

  useLayoutEffect(() => {
    activeRow.current?.scrollIntoView?.({ block: "nearest" });
  }, [cursor, query, showPresets, providerId]);

  useLayoutEffect(() => {
    activeProvider.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [provider, showPresets]);
  useLayoutEffect(() => {
    activeEffort.current?.scrollIntoView?.({ block: "nearest" });
  }, [model, effort, showPresets]);

  function cycleProvider(direction: number) {
    if (!providers.length || (providers.length < 2 && provider)) return;
    const next = step(providers, provider ? providers.indexOf(provider) : 0, direction);
    if (next) selectProvider(next);
  }

  function selectProvider(next: Provider) {
    if (next.id === providerId) return;
    setTier(undefined);
    setCatalog(undefined);
    setLoadError("");
    setProvider(next.id);
    setModel(next.id === initial.providerId ? initial.model : undefined);
    setQuery("");
    setNotice("");
    setError("");
    filter.current?.focus();
  }

  function toggleFast() {
    if (!canFast || busy) return;
    // Toggling twice restores BB's original choice, including custom tiers.
    setTier(tier ? undefined : fast ? "default" : "fast");
    filter.current?.focus();
  }

  async function commit(target: Preset, fromPreset = false) {
    if (busy || pendingCommit.current) return;
    setError("");
    const handoff = !fromPreset && isThread && target.providerId !== initial.providerId;
    if (handoff && !confirmHandoff) {
      setConfirmHandoff(true);
      return;
    }
    setConfirmHandoff(false);
    setBusy(true);
    const controller = new AbortController();
    pendingCommit.current = controller;
    const { signal } = controller;
    try {
      const result = await apply(composer, sdk, target, origin, fromPreset ? undefined : catalog, {
        handoff: handoff ? "confirmed" : undefined,
        serviceTier: !fromPreset && canFast ? tier : undefined,
        signal,
      });
      if (signal.aborted) return;
      if (!result.exact) toast.warning("BB adjusted the selection", { description: result.summary });
      composer.experimental_closePopup();
    } catch (cause) {
      if (!signal.aborted) setError(message(cause));
    } finally {
      pendingCommit.current = null;
      if (!signal.aborted) setBusy(false);
    }
  }

  async function save(slot: number, preset: Preset | null) {
    if (!presets || busy) return;
    setConfirmHandoff(false);
    setError("");
    setBusy(true);
    try {
      const updated = await rpc.call("put", { slot, preset });
      setPresets(updated);
      setNotice(preset ? "Saved to preset " + slot : "Cleared preset " + slot);
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
      (showPresets ? presetPanel : filter).current?.focus();
    }
  }

  function selectSlot(slot: number) {
    const value = presets?.[slot - 1];
    if (value) void commit(value, true);
    else if (preview) void save(slot, preview);
  }

  function togglePresets() {
    setShowPresets(!showPresets);
    setNotice("");
    setError("");
  }

  function cancel() {
    pendingCommit.current?.abort();
    setConfirmHandoff(false);
    composer.experimental_closePopup();
  }

  function onKey(event: KeyboardEvent<HTMLDivElement>) {
    if (isImeComposing(event) || event.ctrlKey || event.metaKey) return;
    const { key } = event;
    const onButton = event.target instanceof HTMLButtonElement;
    const digit = shortcutDigit(event);
    if (event.altKey && (!digit || query || showPresets || event.shiftKey)) return;
    if (key === "F6" && !event.shiftKey && !showPresets) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) {
        const first = event.currentTarget.querySelector<HTMLButtonElement>("button:not(:disabled)");
        (onButton ? filter.current : first)?.focus();
      }
      return;
    }
    // Typing a number can require Shift on some keyboards.
    if (!showPresets && !event.altKey && /^[0-9]$/.test(key)) return;
    if (key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      cancel();
      return;
    }
    if (onButton && (key === "Enter" || (key === " " && !event.shiftKey))) {
      if (event.repeat) event.preventDefault();
      return;
    }
    let action: (() => void) | undefined;
    if (!showPresets && !onButton && key === "Tab" && providers.length > 1) {
      action = () => cycleProvider(event.shiftKey ? -1 : 1);
    } else if (event.shiftKey && key === " ") {
      action = togglePresets;
    } else if ((showPresets || !query) && event.shiftKey && digit >= 1 && digit <= slots.length) {
      action = () => {
        if (preview) void save(digit, preview);
      };
    } else if (event.shiftKey) return;
    else if (showPresets) {
      if (digit >= 1 && digit <= slots.length) action = () => selectSlot(digit);
    } else if (key === " " && !query) {
      // Ignore Space while Fast is unavailable or loading. A leading
      // space would put the filter into text-editing mode.
      action = toggleFast;
    } else if (key === "ArrowDown" || key === "ArrowUp") {
      action = () => {
        if (rows.length) setModel(step(rows, cursor, key === "ArrowDown" ? 1 : -1).model);
      };
    } else if (!query && levels.length && (key === "ArrowLeft" || key === "ArrowRight")) {
      action = () => {
        const direction = key === "ArrowRight" ? 1 : -1;
        const index = levels.findIndex((level) => level.id === effort);
        setEffort(step(levels, index < 0 && direction < 0 ? 0 : index, direction).id);
      };
    } else if (event.altKey && digit) {
      action = () => {
        if (levels[digit - 1]) setEffort(levels[digit - 1].id);
      };
    } else if (key === "Enter")
      action = () => {
        if (preview) void commit(preview);
      };
    if (action) {
      event.preventDefault();
      event.stopPropagation();
      if (!busy && (!event.repeat || key.startsWith("Arrow"))) {
        setNotice("");
        action();
      }
    }
  }

  const title = provider?.displayName ?? providerId ?? "Provider";
  const heading = "flex h-8 items-center justify-between px-3.5 text-xs font-medium text-muted-foreground";
  return (
    <div
      className="@container w-full bg-popover text-sm text-popover-foreground"
      data-model-keys-editor=""
      onKeyDown={onKey}
      aria-busy={busy}
    >
      {/* BB focuses the first interactive element on open. Keep the filter first. */}
      <div className="flex items-center gap-2 border-b border-border p-2">
        {showPresets ? (
          <div className="flex h-8 flex-1 items-center gap-2 px-1.5 font-medium">
            <Icon name="Star" className="size-4" />
            Saved presets
          </div>
        ) : (
          <div className="relative min-w-0 flex-1">
            <Icon
              name="Search"
              className="pointer-events-none absolute top-2 left-2 size-4 text-muted-foreground"
            />
            <Input
              ref={filter}
              role="combobox"
              aria-label="Filter models"
              aria-expanded
              aria-controls={listId}
              aria-activedescendant={model ? listId + "-" + cursor : undefined}
              className="h-8 border-transparent pr-8 pl-8 text-[13px] shadow-none focus-visible:border-transparent focus-visible:ring-0"
              placeholder="Filter models…"
              value={query}
              readOnly={busy}
              onChange={(e) => {
                setQuery(e.target.value);
                setModel(e.target.value ? undefined : initial.model);
                setNotice("");
              }}
            />
            {query && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Clear filter"
                className="absolute top-0.5 right-1 size-7"
                onClick={() => {
                  setModel(model?.model);
                  setQuery("");
                  filter.current?.focus();
                }}
              >
                <Icon name="X" />
              </Button>
            )}
          </div>
        )}
        {openShortcut && !showPresets && !query && (
          <kbd
            className="hidden items-center pr-1 font-sans text-xs text-muted-foreground @lg:flex"
            title="Open Model Keys"
          >
            {openShortcut.label}
          </kbd>
        )}
        {!showPresets && canFast && (
          <Button
            type="button"
            variant="ghost"
            className={cn(compact, "gap-1.5")}
            aria-label="Fast mode"
            aria-pressed={fast}
            disabled={busy}
            onClick={toggleFast}
          >
            <Icon name="Zap" />
            Fast
            {!query && <kbd className={keyStyle}>␣</kbd>}
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          className={cn(compact, "gap-1.5")}
          aria-pressed={showPresets}
          onClick={togglePresets}
        >
          <Icon name={showPresets ? "ArrowLeft" : "Star"} />
          {showPresets ? "Models" : "Presets"}
          <kbd className={keyStyle}>⇧␣</kbd>
        </Button>
      </div>
      {showPresets ? (
        <div className="px-2 pb-2">
          <p className="truncate px-2 py-2 text-xs text-muted-foreground">
            {preview
              ? [title, model.displayName, levels.find((l) => l.id === effort)?.label]
                  .filter(Boolean)
                  .join(" · ")
              : "Choose a model to save a preset"}
          </p>
          <div
            ref={presetPanel}
            role="group"
            aria-label="Presets 1 to 5"
            tabIndex={-1}
            className="max-h-[min(42vh,17rem)] overflow-y-auto outline-none"
          >
            {presetError && (
              <div className="flex items-center justify-between gap-2 px-2 py-3">
                <span role="alert" className="text-xs text-destructive">
                  Could not load presets. {presetError}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    presetPanel.current?.focus();
                    setPresetError("");
                    setPresetAttempt((n) => n + 1);
                  }}
                >
                  Retry
                </Button>
              </div>
            )}
            {(!presetError ? slots : []).map((slot) => {
              const preset = presets?.[slot - 1];
              const otherProvider = isThread && preset && initial.providerId !== preset.providerId;
              const source = providers.find((p) => p.id === preset?.providerId);
              const label = source?.displayName ?? preset?.providerId;
              const savedEffort =
                preset?.reasoningLevel &&
                (source?.reasoningLevels?.find((l) => l.id === preset.reasoningLevel)?.label ??
                  effortLabel(preset.reasoningLevel));
              const savedModel =
                (preset &&
                  (preset.providerId === providerId
                    ? models.find((m) => m.model === preset.model)?.displayName
                    : undefined)) ||
                preset?.model;
              return (
                <div key={slot} className="flex items-center gap-1">
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-left hover:bg-state-hover disabled:cursor-default disabled:opacity-60"
                    disabled={busy || !presets || !!otherProvider || (!preset && !preview)}
                    onClick={() => selectSlot(slot)}
                  >
                    <span className="w-4 text-center text-xs text-muted-foreground">{slot}</span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-[13px]">
                        {!presets ? "Loading…" : (savedModel ?? "Save selection here")}
                      </span>
                      {preset && (
                        <span className="truncate text-xs text-muted-foreground">
                          {[label, savedEffort, otherProvider && "New thread only"]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      )}
                    </span>
                    <SlotLabel slot={slot} />
                  </button>
                  {preset ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-7"
                      aria-label={"Clear preset " + slot}
                      disabled={busy}
                      onClick={() => void save(slot, null)}
                    >
                      <Icon name="X" />
                    </Button>
                  ) : (
                    <span className="w-7" />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 @lg:grid-cols-[29%_43%_28%]">
          <div className="min-w-0 border-b border-border @lg:border-r @lg:border-b-0">
            <div className={heading}>
              Provider {providers.length > 1 && <span aria-hidden="true">Tab · ⇧Tab</span>}
            </div>
            <div
              role="group"
              aria-label="Provider"
              className="flex gap-1 overflow-x-auto px-1.5 pb-1.5 @lg:block @lg:max-h-[min(34vh,14rem)] @lg:overflow-y-auto"
            >
              {providers.map((p) => (
                <button
                  type="button"
                  key={p.id}
                  aria-pressed={p.id === providerId}
                  disabled={busy}
                  title={p.displayName}
                  ref={p.id === providerId ? activeProvider : undefined}
                  onClick={() => selectProvider(p)}
                  className={cn(
                    "flex h-8 shrink-0 cursor-pointer items-center gap-2 rounded-md px-2 text-left text-[13px] @lg:w-full",
                    p.id === providerId ? "bg-foreground/10 font-medium" : "hover:bg-state-hover",
                  )}
                >
                  <ProviderIcon providerKind="agent" provider={p} className="size-4 shrink-0" />
                  <span className="truncate">{p.displayName}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="min-w-0">
            <div className={heading}>
              <span>Model</span>
              <span aria-hidden="true">↑ ↓</span>
            </div>
            <div
              role="listbox"
              aria-label="Models"
              id={listId}
              className="max-h-[min(23vh,9rem)] overflow-y-auto overscroll-contain px-1.5 pb-1.5 @lg:max-h-[min(34vh,14rem)]"
            >
              {loadError || !model ? (
                <div
                  className="flex flex-wrap items-center justify-center gap-2 px-2 py-4 text-center text-xs text-muted-foreground"
                  role="status"
                >
                  {loadError ||
                    (!catalog ? "Loading models…" : query ? "No matching models" : "No models available")}
                  {(loadError || (catalog && !models.length)) && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setCatalog(undefined);
                        setAttempt((v) => v + 1);
                      }}
                    >
                      Retry
                    </Button>
                  )}
                </div>
              ) : (
                rows.map((row, index) => (
                  <button
                    type="button"
                    role="option"
                    key={row.model}
                    aria-selected={index === cursor}
                    id={listId + "-" + index}
                    ref={index === cursor ? activeRow : undefined}
                    tabIndex={-1}
                    className={cn(
                      "flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 h-8 text-left text-[13px]",
                      index === cursor ? "bg-foreground/10 font-medium" : "hover:bg-state-hover",
                    )}
                    onClick={() => {
                      setModel(row.model);
                      filter.current?.focus();
                    }}
                    disabled={busy}
                  >
                    <span className="min-w-0 flex-1 truncate">{row.displayName || row.model}</span>
                    {row.routeProviderLabel && (
                      <span className="max-w-[38%] truncate text-xs text-muted-foreground">
                        {row.routeProviderLabel}
                      </span>
                    )}
                    {index === cursor && <Icon name="Check" className="size-3.5 shrink-0" />}
                  </button>
                ))
              )}
            </div>
          </div>
          <div className="min-w-0 border-t border-border @lg:border-t-0 @lg:border-l">
            <div className={heading}>
              Effort {!query && levels.length > 1 && <span aria-hidden="true">← →</span>}
            </div>
            <div
              className="flex flex-wrap gap-1 px-1.5 pb-1.5 @lg:block @lg:max-h-[min(34vh,14rem)] @lg:overflow-y-auto"
              role="group"
              aria-label="Reasoning effort"
            >
              {levels.map((level, i) => (
                <button
                  key={level.id}
                  type="button"
                  className={cn(
                    "flex h-8 cursor-pointer items-center gap-2 rounded-md px-2 text-[13px] @lg:w-full",
                    level.id === effort ? "bg-foreground/10 font-medium" : "hover:bg-state-hover",
                  )}
                  ref={level.id === effort ? activeEffort : undefined}
                  aria-pressed={effort === level.id}
                  disabled={busy}
                  title={level.description}
                  onClick={() => {
                    setEffort(level.id);
                    filter.current?.focus();
                  }}
                >
                  {i < 9 && !query && (
                    <kbd
                      className={cn(
                        keyStyle,
                        "min-w-5 text-center tabular-nums",
                        level.id === effort && "border-foreground bg-foreground text-background",
                      )}
                    >
                      {/Mac/.test(navigator.platform) ? "⌥" : "Alt+"}
                      {i + 1}
                    </kbd>
                  )}
                  <span className="truncate">{level.label}</span>
                </button>
              ))}
              {model && !levels.length && (
                <span className="px-2 py-1 text-xs text-muted-foreground">No levels reported</span>
              )}
            </div>
          </div>
        </div>
      )}
      {confirmHandoff && (
        <p className="border-t border-border px-3 py-2 text-xs" role="alert">
          A BB handoff to {title} adds context to your draft. Your next send creates a new thread. Press Enter
          again to confirm.
        </p>
      )}
      {error && (
        <p className="px-3 py-2 text-xs text-destructive" role="alert">
          {error}
        </p>
      )}
      <div className="flex min-h-11 items-center justify-between gap-2 border-t border-border px-3 py-2">
        <span role="status" className="text-xs text-muted-foreground">
          {notice ||
            (!presets ? (
              presetError && !showPresets ? (
                "Open Presets to retry loading"
              ) : null
            ) : !preview ? null : query && !showPresets ? (
              "Open Presets to save this match"
            ) : (
              <>
                {!showPresets && (
                  <>
                    <kbd className={keyStyle}>⇧␣</kbd> then{" "}
                  </>
                )}
                <kbd className={keyStyle}>⇧ 1–5</kbd> {showPresets ? "Save or replace" : "Save preset"}
              </>
            ))}
        </span>
        {showPresets ? (
          presets && <span className="text-xs text-muted-foreground">1–5 to choose</span>
        ) : (
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              className={cn(compact, "text-muted-foreground")}
              disabled={busy}
              onClick={cancel}
            >
              Cancel <kbd className="hidden font-sans text-[11px] @lg:inline">Esc</kbd>
            </Button>
            <Button
              type="button"
              size="sm"
              className="h-7 px-3"
              disabled={!preview || busy}
              onClick={() => preview && void commit(preview)}
            >
              {busy ? "Working…" : confirmHandoff ? "Confirm handoff" : "Apply"}{" "}
              <span className="opacity-70">↵</span>
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
