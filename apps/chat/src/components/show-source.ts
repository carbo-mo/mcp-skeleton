/** Opens the list a source is in, scrolls to it and marks it. */
export function showSource(id: string): void {
  const el = document.getElementById(`source-${id}`);
  const box = el?.closest("details");
  if (!el || !box) return;
  box.open = true;
  el.scrollIntoView({ block: "center" });
  el.focus({ preventScroll: true });
  document.querySelectorAll(".source-open").forEach((x) => x.classList.remove("source-open"));
  el.classList.add("source-open");
}
