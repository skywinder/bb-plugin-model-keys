import {
  definePluginApp,
  experimental_showErrorToast as showErrorToast,
  type ExperimentalComposerActionContext,
} from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import { presetsSchema, slots } from "./pins";
import { apply, selectionKey, usable } from "./src/catalog";
import { enhanceNative, toggleNative } from "./src/native";
import { Switcher } from "./src/Switcher";

const scopes = ["new-thread", "thread"] as const;
const isAvailable = ({ composer }: ExperimentalComposerActionContext) => usable(composer);

function open({ composer }: ExperimentalComposerActionContext) {
  if (!composer.experimental_openPopup("switcher")) {
    toast.warning("Model Keys cannot open in this composer.");
  }
}

async function recall({ composer, sdk }: ExperimentalComposerActionContext, slot: number) {
  const key = selectionKey(composer);
  try {
    const presets = await sdk.plugins.callRpc({
      pluginId: "model-keys",
      method: "list",
      input: null,
      outputSchema: presetsSchema,
    });
    const preset = presets[slot - 1];
    if (!preset) {
      if (key === selectionKey(composer) && usable(composer) && composer.experimental_openPopup("switcher")) {
        toast("Preset " + slot + " is empty", {
          description:
            "Choose a combination, open Presets with Shift + Space, then press Shift + " +
            slot +
            " to save it.",
        });
      }
      return;
    }
    const result = await apply(composer, sdk, preset, key);
    if (result.exact) toast(result.summary, { id: "model-keys-preset", duration: 1800 });
    else toast.warning("BB adjusted the selection", { description: result.summary });
  } catch (error) {
    showErrorToast({ error, fallbackMessage: "Could not apply preset " + slot });
  }
}

export default definePluginApp((app) => {
  app.contentScripts.register({ id: "native-picker", mount: enhanceNative });
  app.composer.experimental_registerCommand({
    id: "native",
    title: "Model Keys · Open BB model picker",
    defaultShortcut: { key: "F2" },
    scopes,
    isAvailable,
    run(context) {
      if (!toggleNative(context.composer)) {
        toast("BB’s model picker is unavailable. Opening Model Keys instead.");
        open(context);
      }
    },
  });
  app.composer.customize({
    id: "model-keys",
    scopes,
    experimental_popups: [{ id: "switcher", label: "Model Keys", component: Switcher }],
    plusMenu: [
      {
        id: "open",
        label: "Model Keys",
        description: "Choose a model, effort or preset",
        disabled: (composer) => !usable(composer),
        run: open,
      },
    ],
  });
  app.composer.experimental_registerCommand({
    id: "open",
    title: "Model Keys · Choose provider, model and effort",
    defaultShortcut: { mod: true, alt: true, key: "k" },
    scopes,
    isAvailable,
    run: open,
  });
  for (const slot of slots) {
    app.composer.experimental_registerCommand({
      id: "preset-" + slot,
      title: "Model Keys · Apply preset " + slot,
      defaultShortcut: { mod: true, alt: true, key: String(slot) },
      scopes,
      isAvailable,
      run: (context) => recall(context, slot),
    });
  }
});
