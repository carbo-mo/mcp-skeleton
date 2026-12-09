import { z } from "zod";
import { safeText } from "@mcp-skeleton/core";
import type { ApiUser } from "../clients/example/types.js";

/** What get_user returns. Email, phone and address are deliberately left out. */
export const userShape = {
  id: z.number().int(),
  name: z.string().nullable(),
  username: z.string().nullable(),
  company: z.string().nullable(),
  website: z.string().nullable(),
};

export type UserResult = z.infer<z.ZodObject<typeof userShape>>;

/** Explicit allow-list mapper: only these fields leave the server, never a spread of upstream data. */
export function toUser(u: ApiUser): UserResult {
  return {
    id: u.id,
    name: safeText(u.name, 120),
    username: safeText(u.username, 60),
    company: safeText(u.company?.name, 120),
    website: safeText(u.website, 200),
  };
}
