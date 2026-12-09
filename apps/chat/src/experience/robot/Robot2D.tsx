import type { RobotState } from "./machine";

/** The same robot and the same states, without WebGL. */
export default function Robot2D({ state, serious = false }: { state: RobotState; serious?: boolean }) {
  const eye = (x: number) =>
    state === "success" ? <path className="r-line" d={`M${x - 6} 31q6-9 12 0`} /> :
    state === "error" ? <path className="r-line" d={x < 50 ? `M${x - 6} 32l12-5` : `M${x - 6} 27l12 5`} /> :
    <ellipse className="r-eye" cx={x} cy="29" rx="5" ry={state === "listening" || state === "needs_input" ? 8 : 6.5} />;
  const mouth = state === "error" ? "M44 45q6-6 12 0" : state === "streaming" ? "M44 43h12v4h-12z" : !serious && (state === "success" || state === "idle" || state === "listening") ? "M43 42q7 6 14 0" : "M45 44h10";
  return (
    <svg className={`robot-2d robot-${state}`} viewBox="0 0 100 100" aria-hidden>
      <path className="r-dark" d="M49 2h2v9h-2z" /><circle className="r-glow" cx="50" cy="4" r="4" />
      <rect className="r-gold" x="10" y="25" width="8" height="18" rx="3" /><rect className="r-gold" x="82" y="25" width="8" height="18" rx="3" />
      <rect className="r-shell" x="16" y="10" width="68" height="46" rx="20" /><rect className="r-visor" x="23" y="17" width="54" height="33" rx="13" />
      {eye(38)}{eye(62)}<path className="r-line" d={mouth} />
      <rect className="r-shell" x="28" y="58" width="44" height="30" rx="14" /><rect className="r-gold" x="28" y="67" width="44" height="4" /><circle className="r-glow" cx="50" cy="78" r="5" />
      <path className="r-jet" d="M42 90h16l-8 10z" />
    </svg>
  );
}
