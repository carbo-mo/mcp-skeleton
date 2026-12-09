"use client";

import { Children, isValidElement, memo, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { settleMarkdown } from "@/lib/markdown";
import { showSource } from "./show-source";
import DataTable, { textOf } from "./DataTable";

type Kids = { children?: ReactNode; style?: { textAlign?: string } };
const kids = (n: ReactNode) => Children.toArray(n).filter((c) => isValidElement<Kids>(c));

function MdTable({ children }: { children?: ReactNode }) {
  const [head, body] = kids(children);
  const headRow = kids(head?.props.children)[0];
  const columns = kids(headRow?.props.children).map((c) => ({ label: textOf(c.props.children), num: c.props.style?.textAlign === "right" }));
  const rows = kids(body?.props.children).map((r) => kids(r.props.children).map((c) => ({ view: c.props.children })));
  return <DataTable columns={columns} rows={rows} />;
}

const components: Components = {
  a: ({ node: _node, ...props }) =>
    props.href?.startsWith("#source-") ? (
      <a {...props} className="cite" aria-label={`Source ${textOf(props.children)}`} onClick={(e) => { e.preventDefault(); showSource(props.href!.slice("#source-".length)); }} />
    ) : (
      <a {...props} target="_blank" rel="noopener noreferrer" />
    ),
  // Never load pictures from addresses found in text.
  img: ({ alt }) => <>{alt}</>,
  table: ({ children }) => <MdTable>{children}</MdTable>,
};

export default memo(function Markdown({ text, streaming }: { text: string; streaming: boolean }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
      {settleMarkdown(text, streaming)}
    </ReactMarkdown>
  );
});
