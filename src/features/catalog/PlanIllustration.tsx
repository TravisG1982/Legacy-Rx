import { useId } from "react";
import type { MonthlyPlan } from "./monthly-plans";

/** Form illustrations, without dose markings or manufacturer packaging. */
export function PlanIllustration({ plan }: { plan: MonthlyPlan }) {
  const id = useId();
  const metal = `url(#${id}-metal)`;
  const tint = `url(#${id}-tint)`;
  return (
    <svg viewBox="0 0 240 122" width="240" height="122" className="plan-art" aria-hidden="true">
      <defs>
        <linearGradient id={id + "-metal"} x2="0" y2="1">
          <stop stopColor="#f4f4f4" />
          <stop offset=".24" stopColor="white" />
          <stop offset=".82" stopColor="#d6d9de" />
          <stop offset="1" stopColor="#b6bac2" />
        </linearGradient>
        <linearGradient id={id + "-tint"} x2="0" y2="1">
          <stop stopColor="currentColor" />
          <stop offset=".22" stopColor="currentColor" stopOpacity=".68" />
          <stop offset=".6" stopColor="currentColor" />
          <stop offset="1" stopColor="currentColor" />
        </linearGradient>
      </defs>
      {plan.form === "Injection" ? (
        <g transform="rotate(-19 120 61)">
          <rect x="30" y="46" width="178" height="30" rx="9" fill={metal} stroke="#0001" />
          <path d="M24 52q0-7 8-7h44v32H32q-8 0-8-7z" fill={tint} />
          <rect x="79" y="46" width="5" height="30" fill="currentColor" />
          <rect x="91" y="55" width="35" height="12" rx="6" fill="#94a2a9" />
          <rect x="93" y="57" width="31" height="8" rx="4" fill="#e5f4fa" />
          <path d="M103 57v4m6-4v3m6-3v4" stroke="#657783" />
          <rect x="136" y="46" width="24" height="30" fill={tint} />
          <path d="M142 52v17m5-17v17m5-17v17" stroke="white" opacity=".6" />
          {plan.name === "Zepbound" ? (
            <g>
              <rect x="179" y="47" width="25" height="28" rx="4" fill={metal} stroke="#0002" />
              <path d="M185 49v24m5-24v24m5-24v24" stroke="#0002" strokeWidth="2" />
              <rect x="204" y="51" width="10" height="20" rx="3" fill={tint} />
            </g>
          ) : (
            <path d="M198 47q11 0 11 9v10q0 9-11 9z" fill={tint} />
          )}
        </g>
      ) : (
        <g>
          <g transform="rotate(-12 112 62)">
            <rect x="86" y="18" width="55" height="18" rx="4" fill={tint} />
            <path d="M92 21h43" stroke="white" opacity=".35" strokeWidth="2" />
            <path
              d="M91 36h45v5q14 6 14 17v38q0 10-10 10H87q-10 0-10-10V58q0-11 14-17z"
              fill={metal}
              stroke="#0001"
            />
            <rect x="77" y="58" width="73" height="35" fill={tint} />
            <path
              d="M90 70h41m-41 7h27m-27 6h31"
              stroke="white"
              opacity=".8"
              strokeWidth="3"
              strokeLinecap="round"
            />
          </g>
          {[150, 175].map((x, i) => (
            <g key={x} transform={`translate(${x} ${96 - i * 9}) rotate(${i ? 24 : -17})`}>
              <ellipse rx="15" ry="9" fill="#c3bec2" cy="4" />
              <ellipse rx="15" ry="9" fill="white" stroke="#0001" />
            </g>
          ))}
        </g>
      )}
    </svg>
  );
}
