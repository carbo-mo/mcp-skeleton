/**
 * Index the docs folders into Qdrant and print what happened.
 *   npx tsx --env-file=apps/chat/.env.local packages/rag/eval/index-docs.ts [--model text-embedding-3-large] [--rebuild]
 */
import { parseArgs } from "node:util";
import { docSearch } from "./setup";

const { values } = parseArgs({ options: { model: { type: "string" }, rebuild: { type: "boolean", default: false } } });
const s = docSearch({ model: values.model });
if (values.rebuild) {
  await s.docs.drop();
  s.cache.dropCollection(s.docs.name);
}
const t = Date.now();
const r = await s.sync();
console.log(`collection ${s.docs.name}: ${await s.docs.count()} passages in ${((Date.now() - t) / 1000).toFixed(1)} s`);
console.log(`indexed ${r.indexed.length}: ${r.indexed.join(", ") || "-"}`);
console.log(`removed ${r.removed.length}; unreadable: ${r.unreadable.join(", ") || "-"}`);
s.close();
