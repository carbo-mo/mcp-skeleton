/** A placeholder shaped like the result that is being fetched. */
export default function Skeleton({ tool }: { tool: string }) {
  const shape =
    tool.startsWith("list_") ? "rows" : tool === "search_docs" ? "pages" : tool.startsWith("get_") ? "fields" : null;
  if (!shape) return null;
  return <div className={`skeleton skeleton-${shape}`} aria-hidden>{Array.from({ length: shape === "pages" ? 3 : 4 }, (_, i) => <span key={i} />)}</div>;
}
