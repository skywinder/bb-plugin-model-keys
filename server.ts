import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { presetSchema, presetsSchema, slots } from "./pins";

export const rpcContract = defineRpcContract({
  list: { input: z.null(), output: presetsSchema },
  put: {
    input: z.strictObject({
      slot: z.int().min(1).max(slots.length),
      preset: presetSchema.nullable(),
    }),
    output: presetsSchema,
  },
});

export default function plugin(bb: BbPluginApi) {
  const { kv } = bb.storage;
  // A write in another window to a different slot cannot overwrite this one.
  const key = (userId: string, slot: number) => `preset:${userId}:${slot}`;

  function list(userId: string) {
    return Promise.all(
      slots.map(async (slot) => {
        const value = await kv.get<unknown>(key(userId, slot));
        const parsed = presetSchema.safeParse(value);
        return parsed.success ? parsed.data : null;
      }),
    );
  }

  bb.rpc.register(rpcContract, {
    list: (_, { experimental_user }) => list(experimental_user.id),
    async put({ slot, preset }, { experimental_user }) {
      const name = key(experimental_user.id, slot);
      if (preset === null) await kv.delete(name);
      else await kv.set(name, preset);
      return list(experimental_user.id);
    },
  });
}
