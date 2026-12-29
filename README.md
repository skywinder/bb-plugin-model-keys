# Model Keys

Press **F2** in the BB composer to open the built-in model picker. If your Mac uses the function row for brightness and media controls, press **Fn+F2**. Clicking the current model or using BB’s **⌘⇧M** (**Ctrl+Shift+M** elsewhere) opens the same picker.

![The same BB picker before and after enabling Model Keys](docs/before-after.jpg)

[Original BB menu](docs/native-before.jpg) · [With Model Keys](docs/native-picker.jpg) · [Preset editor](docs/model-keys.jpg)

## Install

Install the tagged version with the BB CLI. After the community catalog indexes the release, you can also find **Model Keys** there.

```sh
bb plugin install git:https://github.com/skywinder/bb-plugin-model-keys.git@v0.3.0
```

Requires BB Desktop 0.52 or later with Plugin SDK 0.6.343 or later. Model Keys uses the providers you have configured in BB. Fast mode can consume more of your provider quota or cost more. The plugin requires no additional account.

## Built-in picker

| Key | Action |
| --- | --- |
| Tab / Shift+Tab | Switch to the next or previous available provider and clear the search |
| ↑ / ↓ | Select the previous or next model |
| ← / → | Decrease or increase reasoning effort |
| Space | Toggle Fast mode when available |
| Shift+1–9 | Jump to a model by position in the main list |
| F6 | Move between keyboard shortcuts and the menu controls for standard Tab navigation |
| Option/Alt+1–9 | Choose a reasoning level, starting at the left end of the slider and then counting separate icon modes |
| Enter | Close the picker or confirm the selected handoff model |
| Esc | Dismiss the picker |

Digits in the search field start a query, including on layouts that use Shift to enter numbers. The Shift+number shortcut works with an empty search when the keystroke produces a symbol. Use the arrows on other layouts. If the picker has no search box, plain numbers can also select effort. Press **F6** to focus More models when available or another control. Tab now moves through the controls. Press F6 again to return to shortcuts.

Regular choices apply immediately, just like clicking BB’s controls. Escape leaves those choices in place. With an empty search, Space toggles the Fast switch or alternates between Default and Fast in the Speed group. It never selects Ultrafast. Once you type a search term, spaces and digits are text, ← and → move the caret, and BB handles ↑, ↓ and Enter. Use BB’s search or More models for additional entries. The shortcuts only act on available controls. A focused slider keeps its native arrow keys.

**Existing threads.** Choosing a different provider opens BB’s *Handoff to new thread* preview. Pick a model with ↑, ↓ or Shift+number. Press Enter only if you want to add handoff context to your draft. The next send creates a new thread. Escape dismisses an unconfirmed preview. Returning to the original provider tab exits the preview.

## Preview and presets

Press **⌘⌥K** on macOS or **Ctrl+Alt+K** on Windows and Linux for the optional preset editor. It is also available from **+ → Model Keys**.

![The separate preview and preset editor](docs/model-keys.jpg)

Use Tab or Shift+Tab for providers and ↑ ↓ for models. Type to filter by model name, ID or route. Click × in the search field to clear the filter and keep the highlighted match. With the search empty, ← → or Option/Alt+1–9 picks effort and Space toggles Fast mode where available. Enter applies the preview. Esc cancels pending checks until the selection reaches BB. F6 moves between the filter and buttons. Changing providers clears a staged speed change. Presets leave speed to BB. When switching providers on an existing thread, the editor requires a second confirmation before handing off.

Press **Shift+1** with an empty filter to save the preview in slot 1. If you have typed a query or use Shift to enter digits, open the preset list first with **Shift+Space** and save there. Recall it with **⌘⌥1** or **Ctrl+Alt+1** from the composer. Slots 2–5 work the same way. An empty shortcut opens the editor. **Shift+Space** toggles the preset list. Pick a number to apply a saved slot or save into an empty one. Click × to clear one. Saving and clearing take effect immediately. Preset shortcuts never start handoffs. Use cross-provider presets in New thread.

Find **Model Keys** in **Settings → Keyboard** to change the bindings. BB’s default Option/Alt+P, M and T remain available for cycling provider, model and reasoning level.

## Scope and integration

- BB owns the provider catalog and reconciles model settings, including restrictions in fork drafts. New thread selections are remembered by BB. Seeing a model in the catalog does not verify account access or quota.
- The [Plugin Guide](https://getbb.app/plugin-guide) composer commands and content script APIs provide the keyboard integration. The script recognizes BB 0.52’s desktop picker via its link to a composer button and decorates the existing controls. It does not modify the BB installation. BB markup changes may require an update. The integration expects English control labels. If the button cannot be located, F2 shows a notice and opens the preset editor. Disable the plugin to remove the enhancements.
- A server-side key-value store holds five slots per BB user. Each slot contains a provider ID, model ID and optional effort. No keyboard action submits the draft. The plugin does not store message text, change permissions or access provider credentials.

## Build from source

Built with BB 0.52.1 and Plugin SDK 0.6.343. Run from this directory with BB available on PATH.

```sh
npm ci --include=dev
bb plugin types --check
npm run typecheck
npm test
bb plugin doctor .
npm run build
bb plugin install .
```

BB loads a path install from this folder. Keep it in place. After edits run `npm run build && bb plugin reload model-keys`. To pause the shortcuts and retain the plugin, use `bb plugin disable model-keys`.

Tests use synthetic catalogs, composer drafts, picker markup and isolated plugin storage. The comparison shows BB Desktop 0.52.1 with Model Keys disabled and enabled on the same new thread screen.
