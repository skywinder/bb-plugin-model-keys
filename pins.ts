import { z } from "zod";

export const slots = [1, 2, 3, 4, 5] as const;

const id = z.string().trim().min(1).max(512);

export const presetSchema = z.strictObject({
  providerId: id,
  model: id,
  reasoningLevel: id.optional(),
});

export type Preset = z.infer<typeof presetSchema>;
export const presetsSchema = z.array(presetSchema.nullable()).length(slots.length);
