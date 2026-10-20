import type { AgentAction } from "@/lib/agent-activity";

const INK = "var(--mascot-ink)";
const PAPER = "var(--mascot-paper)";
const COLOR = "var(--mascot-color)";
const PHASE = [0, 1, 2, 1, 0, -1, -2, -1];

function ActionObject({
  action,
  frame,
}: {
  action: AgentAction;
  frame: number;
}) {
  const move = PHASE[frame]!;
  switch (action) {
    case "reading":
      return (
        <g>
          <path
            d="M8 80Q34 72 60 85Q86 72 112 80V111Q86 103 60 116Q34 103 8 111Z"
            fill={PAPER}
          />
          <path d="M60 85V115M20 89L46 94M20 101L46 106M74 94L100 89M74 106L100 101" />
          <path d={`M${20 + frame * 4} 86v22`} stroke={COLOR} strokeWidth="5" />
        </g>
      );
    case "coding":
      return (
        <g>
          <rect x="4" y="86" width="112" height="29" rx="8" fill={PAPER} />
          <path d="M17 97h10m10 0h10m10 0h10m10 0h10m10 0h7M28 107h64" />
          <ellipse
            cx="30"
            cy={84 + (frame % 2) * 7}
            rx="14"
            ry="9"
            fill={COLOR}
          />
          <ellipse
            cx="90"
            cy={91 - (frame % 2) * 7}
            rx="14"
            ry="9"
            fill={COLOR}
          />
        </g>
      );
    case "editing":
      return (
        <g>
          <rect x="16" y="83" width="81" height="32" rx="6" fill={PAPER} />
          <path d="M27 105h43" />
          <g transform={`translate(${move * 3} ${move})`}>
            <path d="m67 102 10-26 27-29q6-6 12 1t-1 12L88 91Z" fill={COLOR} />
            <path d="m77 76 11 15m-21 11 9-3" />
          </g>
        </g>
      );
    case "painting":
      return (
        <g>
          <path
            d="M11 96c-8-19 20-27 38-12 15 12 3 19-7 16-5 24-26 19-31-4Z"
            fill={PAPER}
          />
          <circle cx="23" cy="93" r="5" fill="#08d5ee" stroke="none" />
          <circle cx="37" cy="91" r="5" fill="#ff6085" stroke="none" />
          <g transform={`rotate(${move * 10} 82 100)`}>
            <path d="m78 92 23-44" stroke={PAPER} strokeWidth="10" />
            <path
              d="M74 88q-17 10-8 25 24 5 21-17Z"
              fill="var(--mascot-buddy)"
            />
          </g>
        </g>
      );
    case "searching":
      return (
        <g transform={`translate(${move * 5} ${Math.abs(move) * 2})`}>
          <circle
            cx="72"
            cy="70"
            r="28"
            fill={PAPER}
            fillOpacity=".94"
            strokeWidth="6"
          />
          <path d="m92 91 19 19" strokeWidth="11" />
          <path d="M57 66q3-14 18-12" stroke={COLOR} strokeWidth="6" />
        </g>
      );
    case "planning":
      return (
        <g transform={`rotate(${move * 2} 62 92)`}>
          <rect x="21" y="69" width="78" height="47" rx="8" fill={PAPER} />
          <path d="m33 84 5 5 10-12M57 83h28m-52 19 5 5 10-12M57 101h28" />
          <path
            d={frame < 4 ? "m33 84 5 5 10-12" : "m33 102 5 5 10-12"}
            stroke={COLOR}
            strokeWidth="6"
          />
        </g>
      );
    case "delegating":
      return (
        <g>
          <g transform={`translate(69 ${59 + move * 2})`}>
            <rect
              width="48"
              height="48"
              rx="14"
              fill="var(--mascot-buddy)"
              stroke="none"
            />
            <path d="M13 12v9m22-9v9" strokeWidth="5" />
            <path d="M18 30q6 8 12 0" />
          </g>
          <g
            transform={`translate(${19 + frame * 5} ${88 - Math.sin((frame / 7) * Math.PI) * 10})`}
          >
            <rect width="25" height="26" rx="5" fill={PAPER} />
            <path d="M6 9h13M6 17h9" strokeWidth="3" />
          </g>
        </g>
      );
    case "transferring":
      return (
        <g>
          <path
            d="M22 113h73a18 18 0 0 0 2-36 25 25 0 0 0-49-5 21 21 0 0 0-26 41Z"
            fill={PAPER}
          />
          <g
            transform={`translate(0 ${-frame * 2})`}
            stroke={COLOR}
            strokeWidth="7"
          >
            <path d="M65 106V80m-12 12 12-12 12 12" />
          </g>
        </g>
      );
    case "compacting":
      return (
        <g transform={`translate(${move * 2} 0)`}>
          <path d="M14 76h90v25H14Z" fill={PAPER} />
          <path
            d={`M${20 + Math.abs(move) * 4} 89h${80 - Math.abs(move) * 8}v25H${20 + Math.abs(move) * 4}Z`}
            fill={PAPER}
          />
          <path d="M35 103h50" stroke={COLOR} strokeWidth="6" />
        </g>
      );
    case "thinking":
      return (
        <g transform={`translate(${move} 0)`}>
          <path
            d="M30 107Q25 97 39 88l16-8q9-5 14 3l6 11q-2 17-24 17Z"
            fill={COLOR}
          />
          <path d="m49 91 11-5" />
        </g>
      );
    case "waiting":
      return (
        <g transform={`rotate(${move * 4} 91 77)`}>
          <path
            d="M85 95Q75 81 77 66q1-9 8-5V44q1-10 8-3v18-21q3-8 8 0v21-14q5-8 9 0v30q1 22-25 20Z"
            fill={COLOR}
          />
        </g>
      );
    case "working":
      return (
        <g>
          <ellipse cx="14" cy={80 + move * 5} rx="11" ry="15" fill={COLOR} />
          <ellipse cx="106" cy={80 - move * 5} rx="11" ry="15" fill={COLOR} />
        </g>
      );
    case "paused":
      return (
        <g>
          <ellipse cx="31" cy="106" rx="16" ry="8" fill={COLOR} />
          <ellipse cx="89" cy="106" rx="16" ry="8" fill={COLOR} />
        </g>
      );
    case "success":
      return (
        <g>
          <path
            d="M89 90q-8-18 1-21l5 8V56q5-7 9 0v19l6-4q9 1 6 13-4 19-17 17Z"
            fill={COLOR}
          />
        </g>
      );
    default:
      return null;
  }
}

export function AgentSpriteFrame({
  action,
  frame,
}: {
  action: AgentAction;
  frame: number;
}) {
  const move = PHASE[frame]!;
  const thinking = action === "thinking";
  const lowered = [
    "reading",
    "coding",
    "editing",
    "planning",
    "compacting",
  ].includes(action);
  const closed = action === "paused" || frame === 6;
  const happy = action === "success";
  const worried = action === "error";
  const lean = thinking
    ? -7 + move * 3
    : action === "working"
      ? move * 3
      : move;
  const gazeX = thinking
    ? -5 + move * 2
    : action === "searching"
      ? move * 3
      : action === "delegating"
        ? 5
        : 0;
  const gazeY = lowered ? 5 : thinking ? -4 : 0;
  return (
    <g
      stroke={INK}
      strokeWidth="4"
      strokeLinecap="round"
      strokeLinejoin="round"
      fill="none"
    >
      <g
        transform={`translate(0 ${Math.abs(move) * -1.5}) rotate(${lean} 60 60)`}
      >
        <rect
          x="10"
          y="5"
          width="100"
          height="100"
          rx="27"
          fill={COLOR}
          stroke="none"
        />
        <path
          d="M25 18q-6 3-6 15"
          stroke="white"
          opacity=".4"
          strokeWidth="5"
        />
        <path d="M27 100h60q16 0 18-16" opacity=".12" strokeWidth="6" />
        <g transform={`translate(${10 + gazeX} ${gazeY})`}>
          {happy ? (
            <path d="M24 44Q30 30 36 44M64 44Q70 30 76 44" strokeWidth="6" />
          ) : closed ? (
            <path d="M23 46Q30 50 37 46M63 46Q70 50 77 46" strokeWidth="6" />
          ) : (
            <g fill={INK} stroke="none">
              <rect x="24" y="31" width="12" height="23" rx="6" />
              <rect x="64" y="31" width="12" height="23" rx="6" />
            </g>
          )}
          {(thinking || worried) && (
            <path
              d={
                worried
                  ? "M23 23 37 27M63 27 77 23"
                  : "M23 23 37 20M63 20 77 23"
              }
              strokeWidth="5"
            />
          )}
          {happy ? (
            <path d="M35 63H65C65 88 35 88 35 63Z" fill={INK} stroke="none" />
          ) : worried ? (
            <path d="M38 73Q50 62 62 73" strokeWidth="6" />
          ) : thinking || action === "paused" ? (
            <path d="M44 71H56" strokeWidth="6" />
          ) : action === "waiting" ? (
            <ellipse cx="50" cy="71" rx="6" ry="8" fill={INK} stroke="none" />
          ) : (
            <path
              d={frame < 4 ? "M37 65Q50 81 63 65" : "M37 65Q50 76 63 65"}
              strokeWidth="6"
            />
          )}
        </g>
      </g>
      <ActionObject action={action} frame={frame} />
    </g>
  );
}
