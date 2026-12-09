import { z } from "zod";

/*
 * Input validators shared by several tools. Keep them strict but bounded: no path separators, no control
 * characters, sane lengths. Values are URL-encoded by the HTTP client as well. Avoid Unicode property escapes
 * (\p{…}) in patterns: some model APIs reject the whole tool list when one appears.
 */

export const recordId = (what: string) => z.number().int().positive().max(2_147_483_647).describe(`Numeric id of the ${what}, e.g. 1.`);

export const userId = recordId("user");
export const postId = recordId("post");

export const page = z.number().int().min(1).max(1000).default(1).describe("Page number, starting at 1.");
export const pageSize = z.number().int().min(1).max(50).default(10).describe("Rows per page (max 50).");

/** Paging fields every list result carries, so the model knows when to ask for the next page. */
export const pagingShape = {
  page: z.number().int(),
  page_size: z.number().int(),
  has_more: z.boolean().describe("true when there is at least one more page."),
};
