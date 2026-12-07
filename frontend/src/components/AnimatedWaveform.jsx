import React from "react";

export default function AnimatedWaveform({
  bars = 40,
  height = 110,
  active = true,
}) {
  return (
    <div
      aria-hidden="true"
      style={{
        height,
        maxWidth: "100%",
        overflow: "hidden",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 4,
      }}
    >
      {Array.from({ length: bars }).map((_, idx) => {
        const base = 18 + Math.abs(Math.sin(idx * 0.55)) * 75;
        return (
          <span
            key={idx}
            className="wave-bar"
            style={{
              height: `${Math.round(base)}%`,
              animationPlayState: active ? "running" : "paused",
              animationDelay: `${(idx % 12) * 0.11}s`,
              animationDuration: `${1.1 + (idx % 5) * 0.22}s`,
              opacity: active ? undefined : 0.45,
            }}
          />
        );
      })}
    </div>
  );
}
