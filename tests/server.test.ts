import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { afterEach, beforeEach, expect, it } from "vitest";
import plugin from "../server";

const preset = { providerId: "alpha", model: "small", reasoningLevel: "high" };
const second = { providerId: "beta", model: "large" };
const empty = [null, null, null, null, null];
let host: ReturnType<typeof createFakePluginHost>;

beforeEach(() => {
  host = createFakePluginHost({ pluginId: "model-keys" });
  plugin(host.bb);
});

afterEach(async () => {
  await host.harness.lifecycle.dispose();
});

it("preserves slot order, replaces one slot, and clears it after reload", async () => {
  const { behavior } = host.harness;
  expect(await behavior.callRpc("list", null)).toEqual(empty);
  await Promise.all([
    behavior.callRpc("put", { slot: 5, preset }),
    behavior.callRpc("put", { slot: 1, preset: second }),
  ]);
  host = await host.harness.lifecycle.reload(plugin);
  expect(await host.harness.behavior.callRpc("list", null)).toEqual([second, null, null, null, preset]);
  expect(await host.harness.behavior.callRpc("put", { slot: 1, preset })).toEqual([
    preset,
    null,
    null,
    null,
    preset,
  ]);
  expect(await host.harness.behavior.callRpc("put", { slot: 1, preset: null })).toEqual([
    null,
    null,
    null,
    null,
    preset,
  ]);
});

it("keeps another user's shortcuts separate", async () => {
  const { behavior } = host.harness;
  await behavior.callRpc("put", { slot: 2, preset });
  const other = { experimental_user: { id: "usr_other" } };
  expect(await behavior.callRpc("list", null, other)).toEqual(empty);
  await behavior.callRpc("put", { slot: 2, preset: second }, other);
  expect(await behavior.callRpc("list", null)).toEqual([null, preset, null, null, null]);
});

it("ignores one malformed stored preset without disabling the others", async () => {
  await host.bb.storage.kv.set("preset:usr_fake_owner:1", {
    ...preset,
    model: 0,
  });
  const { behavior } = host.harness;
  expect(await behavior.callRpc("put", { slot: 2, preset })).toEqual([null, preset, null, null, null]);
});

it.each([
  { slot: 0, preset },
  { slot: 6, preset },
  { slot: 1.5, preset },
  { slot: "1", preset },
  { slot: 1, preset, userId: "usr_other" },
  { slot: 1, preset: { ...preset, providerId: "   " } },
  { slot: 1, preset: { ...preset, model: "a".repeat(513) } },
  { slot: 1, preset: { ...preset, reasoningLevel: "" } },
  { slot: 1, preset: { ...preset, permissionMode: "full" } },
])("rejects malformed put %# before changing saved data", async (input) => {
  const { behavior } = host.harness;
  await expect(behavior.callRpc("put", input)).rejects.toMatchObject({
    code: "invalid_input",
  });
  expect(await behavior.callRpc("list", null)).toEqual(empty);
});
