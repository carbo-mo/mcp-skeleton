/** Shared by the server and the browser. No Node imports here. */

export const SUGGEST_NEXT = "suggest_next";
export const ASK_CHOICE = "ask_choice";
/** Tools that only draw something for the person; when a round asks for nothing else, the turn ends. */
export const REPLY_TOOLS = new Set([SUGGEST_NEXT, ASK_CHOICE]);

export const NEXT_KINDS = ["dig", "chart", "compare", "act", "file", "explain"] as const;
export type NextKind = (typeof NEXT_KINDS)[number];

export interface NextStep {
  label: string;
  ask: string;
  kind: NextKind;
}

export interface ChoiceOption {
  label: string;
  detail?: string;
  reply: string;
}

export interface Choice {
  question: string;
  options: ChoiceOption[];
  other: boolean;
}

export const KIND_ICON: Record<NextKind, string> = {
  dig: "🔍",
  chart: "📊",
  compare: "⚖️",
  act: "✏️",
  file: "📎",
  explain: "💡",
};
