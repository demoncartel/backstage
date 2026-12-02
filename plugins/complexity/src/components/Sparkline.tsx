import { sparklinePoints } from '../view';

const WIDTH = 120;
const HEIGHT = 32;

/** A tiny inline line chart. Draws nothing for an empty series. */
export function Sparkline(props: {
  values: number[];
  color: string;
  label: string;
}) {
  const points = sparklinePoints(props.values, WIDTH, HEIGHT);
  if (points.length === 0) return null;
  const last = points[points.length - 1];
  return (
    <svg
      role="img"
      aria-label={props.label}
      width={WIDTH}
      height={HEIGHT}
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
    >
      {points.length > 1 && (
        <polyline
          fill="none"
          stroke={props.color}
          strokeWidth={2}
          strokeLinejoin="round"
          strokeLinecap="round"
          points={points.map(p => p.join(',')).join(' ')}
        />
      )}
      <circle cx={last[0]} cy={last[1]} r={3} fill={props.color} />
    </svg>
  );
}
