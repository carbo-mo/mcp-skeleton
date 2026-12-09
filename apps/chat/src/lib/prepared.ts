/** Tools whose result waits for a person to press Confirm: every `prepare_*` tool (its `apply_*` twin saves it). */
export const needsPerson = (tool: string) => tool.startsWith("prepare_");
/** The interface-only tool that saves what `tool` prepared: prepare_post_update -> apply_post_update. */
export const applyToolFor = (tool: string) => tool.replace(/^prepare_/, "apply_");
