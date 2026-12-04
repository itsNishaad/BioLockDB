import { useLayoutEffect, useRef, useState } from "react";
import { formatDate, formatNumber } from "../lib/format";

function useWidth() {
  const ref = useRef(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

function niceMax(value) {
  if (value <= 4) return 4;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 2.5, 5, 10].find((s) => s * magnitude * 4 >= value) * magnitude;
  return step * 4;
}

/**
 * Stacked daily columns of audited access decisions. Series colours come from the validated
 * chart palette (--series-1 granted, --series-2 denied); identity is also carried by the
 * legend and the tooltip text, never by colour alone. A table alternative is rendered for
 * screen readers.
 */
export function ActivityChart({ data, height = 220 }) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState(null);
  const series = [
    { key: "granted", label: "Granted", color: "var(--series-1)" },
    { key: "denied", label: "Denied", color: "var(--series-2)" },
  ];
  const margin = { top: 12, right: 8, bottom: 26, left: 36 };
  const innerWidth = Math.max(width - margin.left - margin.right, 0);
  const innerHeight = height - margin.top - margin.bottom;
  const max = niceMax(Math.max(1, ...data.map((day) => day.granted + day.denied)));
  const band = data.length ? innerWidth / data.length : 0;
  const barWidth = Math.max(Math.min(band * 0.6, 28), 2);
  const y = (value) => innerHeight - (value / max) * innerHeight;
  const ticks = [0, max / 4, max / 2, (max * 3) / 4, max];
  const shortDay = (day) =>
    new Date(`${String(day).slice(0, 10)}T00:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" });

  return (
    <div className="chart" ref={ref}>
      <div className="chart-legend" aria-hidden="true">
        {series.map((item) => (
          <span key={item.key}>
            <i className="legend-swatch" style={{ background: item.color }} />
            {item.label}
          </span>
        ))}
      </div>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label="Access decisions per day for the last 14 days">
          <g transform={`translate(${margin.left},${margin.top})`}>
            <g className="chart-grid">
              {ticks.map((tick) => (
                <line key={tick} x1={0} x2={innerWidth} y1={y(tick)} y2={y(tick)} />
              ))}
            </g>
            <g className="chart-axis">
              {ticks.map((tick) => (
                <text key={tick} x={-8} y={y(tick)} dy="0.32em" textAnchor="end">
                  {formatNumber(tick)}
                </text>
              ))}
              {data.map((day, index) =>
                index % (width < 520 ? 3 : 2) === 0 || index === data.length - 1 ? (
                  <text key={day.day} x={band * index + band / 2} y={innerHeight + 18} textAnchor="middle">
                    {shortDay(day.day)}
                  </text>
                ) : null,
              )}
            </g>
            {data.map((day, index) => {
              const x = band * index + (band - barWidth) / 2;
              const grantedTop = y(day.granted);
              const total = day.granted + day.denied;
              const totalTop = y(total);
              // A 2px surface gap separates the stacked segments.
              const gap = day.granted > 0 && day.denied > 0 ? 2 : 0;
              return (
                <g key={day.day}>
                  {day.granted > 0 && (
                    <path
                      d={columnPath(x, grantedTop, barWidth, innerHeight - grantedTop, day.denied === 0)}
                      fill="var(--series-1)"
                    />
                  )}
                  {day.denied > 0 && (
                    <path
                      d={columnPath(x, totalTop, barWidth, Math.max(grantedTop - totalTop - gap, 1), true)}
                      fill="var(--series-2)"
                    />
                  )}
                  <rect
                    x={band * index}
                    y={0}
                    width={band}
                    height={innerHeight}
                    fill="transparent"
                    onMouseEnter={() => setHover(index)}
                    onMouseLeave={() => setHover(null)}
                  />
                  {hover === index && (
                    <rect x={band * index} y={0} width={band} height={innerHeight} fill="var(--text)" opacity={0.04} pointerEvents="none" />
                  )}
                </g>
              );
            })}
          </g>
        </svg>
      )}
      {hover != null && data[hover] && (
        <div
          className="chart-tooltip"
          style={{
            left: Math.min(Math.max(margin.left + band * hover + band / 2, 80), width - 80),
            top: margin.top + y(data[hover].granted + data[hover].denied) + 28,
          }}
        >
          <strong>{formatDate(`${String(data[hover].day).slice(0, 10)}T00:00:00`)}</strong>
          {series.map((item) => (
            <div key={item.key}>
              <span>
                <i className="legend-swatch" style={{ background: item.color, display: "inline-block", marginRight: 6 }} />
                {item.label}
              </span>
              <b>{formatNumber(data[hover][item.key])}</b>
            </div>
          ))}
        </div>
      )}
      <table className="sr-only">
        <caption>Access decisions per day</caption>
        <thead>
          <tr>
            <th>Day</th>
            <th>Granted</th>
            <th>Denied</th>
          </tr>
        </thead>
        <tbody>
          {data.map((day) => (
            <tr key={day.day}>
              <td>{shortDay(day.day)}</td>
              <td>{day.granted}</td>
              <td>{day.denied}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Column with a 4px rounded top (data end) and a square base on the axis. */
function columnPath(x, top, width, height, roundTop) {
  const r = roundTop ? Math.min(4, width / 2, height) : 0;
  return `M${x},${top + height} V${top + r} Q${x},${top} ${x + r},${top} H${x + width - r} Q${x + width},${top} ${x + width},${top + r} V${top + height} Z`;
}

/** Share of a total, never rounded up to 100% or down to 0% when it is not exactly that. */
function sharePercent(value, total) {
  if (!value) return "0%";
  if (value === total) return "100%";
  const pct = (value / total) * 100;
  if (pct < 0.01) return "<0.01%";
  if (pct < 1) return `${pct.toFixed(2)}%`;
  return `${(Math.floor(pct * 10) / 10).toFixed(1)}%`;
}

/**
 * Horizontal bars for a single measure across categories (one hue; the label row names each
 * bar and states its value, so colour carries no identity).
 */
export function BarList({ items, total }) {
  const max = Math.max(1, ...items.map((item) => item.value));
  return (
    <div className="bar-list">
      {items.map((item) => (
        <div className="bar-row" key={item.label}>
          <div className="bar-row-label">
            <span>{item.label}</span>
            <span>
              <b>{formatNumber(item.value)}</b>
              {total > 0 && <span className="subtle"> · {sharePercent(item.value, total)}</span>}
            </span>
          </div>
          <div
            className="bar-track"
            role="meter"
            aria-label={item.label}
            aria-valuemin={0}
            aria-valuemax={max}
            aria-valuenow={item.value}
          >
            <div className="bar-fill" style={{ width: `${item.value > 0 ? Math.max((item.value / max) * 100, 1) : 0}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}
