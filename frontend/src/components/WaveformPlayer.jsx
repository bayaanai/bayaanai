import React, { useEffect, useMemo, useRef, useState } from "react";
import { Pause, Play, RotateCcw, RotateCw, Volume2, VolumeX } from "lucide-react";
import { formatDuration } from "../api/client";

const BAR_COUNT = 72;

export default function WaveformPlayer({
  src,
  mediaKind = "audio",
  seekRequest,
  onTimeUpdate,
}) {
  const mediaRef = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [muted, setMuted] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [peaks, setPeaks] = useState(null);

  const fallbackPeaks = useMemo(
    () =>
      Array.from({ length: BAR_COUNT }).map((_, i) =>
        Math.round(24 + Math.abs(Math.sin(i * 0.48) * Math.cos(i * 0.17)) * 72)
      ),
    []
  );

  // Try generating real waveform peaks via Web Audio API when media is small enough
  useEffect(() => {
    let cancelled = false;
    setPeaks(null);
    setLoadError("");
    if (!src) return;

    const controller = new AbortController();
    (async () => {
      try {
        const resp = await fetch(src, { signal: controller.signal });
        if (!resp.ok) return;
        const len = Number(resp.headers.get("content-length") || 0);
        // Skip full buffer waveform decoding for files > 35 MB to keep mobile memory light
        if (len > 35 * 1024 * 1024) return;
        const arr = await resp.arrayBuffer();
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const decoded = await ctx.decodeAudioData(arr.slice(0));
        ctx.close().catch(() => {});
        const channel = decoded.getChannelData(0);
        const step = Math.max(1, Math.floor(channel.length / BAR_COUNT));
        const computed = [];
        for (let i = 0; i < BAR_COUNT; i++) {
          let maxVal = 0;
          const start = i * step;
          const end = Math.min(channel.length, start + step);
          for (let j = start; j < end; j += Math.max(1, Math.floor(step / 25))) {
            const abs = Math.abs(channel[j]);
            if (abs > maxVal) maxVal = abs;
          }
          computed.push(Math.max(12, Math.min(100, Math.round(maxVal * 100))));
        }
        if (!cancelled) setPeaks(computed);
      } catch {
        // Fallback waveform remains active cleanly
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [src]);

  useEffect(() => {
    if (seekRequest && typeof seekRequest.time === "number" && mediaRef.current) {
      mediaRef.current.currentTime = Math.max(0, seekRequest.time);
      setCurrentTime(mediaRef.current.currentTime);
      if (seekRequest.autoPlay) {
        mediaRef.current.play().then(() => setPlaying(true)).catch(() => {});
      }
    }
  }, [seekRequest]);

  const togglePlay = async () => {
    const el = mediaRef.current;
    if (!el) return;
    if (el.paused) {
      try {
        await el.play();
        setPlaying(true);
      } catch {
        setLoadError("Unable to play media in this browser.");
      }
    } else {
      el.pause();
      setPlaying(false);
    }
  };

  const skip = (delta) => {
    const el = mediaRef.current;
    if (!el) return;
    el.currentTime = Math.max(0, Math.min(duration || 0, el.currentTime + delta));
  };

  const changeSpeed = (rate) => {
    setSpeed(rate);
    if (mediaRef.current) mediaRef.current.playbackRate = rate;
  };

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    if (mediaRef.current) mediaRef.current.muted = next;
  };

  const handleBarSeek = (e) => {
    if (!duration || !mediaRef.current) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    mediaRef.current.currentTime = ratio * duration;
    setCurrentTime(ratio * duration);
  };

  const activeBars = peaks || fallbackPeaks;
  const progressRatio = duration > 0 ? currentTime / duration : 0;

  return (
    <div className="surface-card" style={{ padding: 18 }}>
      {mediaKind === "video" ? (
        <video
          ref={mediaRef}
          src={src}
          controls
          playsInline
          preload="metadata"
          onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
          onTimeUpdate={(e) => {
            const t = e.currentTarget.currentTime;
            setCurrentTime(t);
            if (onTimeUpdate) onTimeUpdate(t);
          }}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
          onError={() => setLoadError("Media stream could not be decoded by this browser.")}
          style={{
            width: "100%",
            maxHeight: 280,
            borderRadius: 10,
            background: "#000",
            border: "1px solid var(--border)",
            marginBottom: 14,
          }}
        />
      ) : (
        <audio
          ref={mediaRef}
          src={src}
          preload="metadata"
          onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
          onTimeUpdate={(e) => {
            const t = e.currentTarget.currentTime;
            setCurrentTime(t);
            if (onTimeUpdate) onTimeUpdate(t);
          }}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
          onError={() => setLoadError("Audio stream could not be decoded by this browser.")}
        />
      )}

      {/* Interactive Waveform Scrub Timeline */}
      <div
        role="slider"
        tabIndex={0}
        aria-label="Audio playback timeline"
        aria-valuemin={0}
        aria-valuemax={Math.round(duration || 0)}
        aria-valuenow={Math.round(currentTime)}
        onClick={handleBarSeek}
        onKeyDown={(e) => {
          if (e.key === "ArrowRight") skip(5);
          if (e.key === "ArrowLeft") skip(-5);
          if (e.key === " ") {
            e.preventDefault();
            togglePlay();
          }
        }}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 3,
          height: 68,
          padding: "8px 10px",
          background: "var(--bg-secondary)",
          border: "1px solid var(--border)",
          borderRadius: 10,
          cursor: "pointer",
          userSelect: "none",
        }}
      >
        {activeBars.map((val, idx) => {
          const barPos = idx / activeBars.length;
          const passed = barPos <= progressRatio;
          return (
            <div
              key={idx}
              style={{
                flex: 1,
                height: `${val}%`,
                borderRadius: 999,
                background: passed ? "#ffffff" : "#383838",
                transition: "background 80ms linear",
              }}
            />
          );
        })}
      </div>

      {/* Controls Bar */}
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          marginTop: 14,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={togglePlay}
            aria-label={playing ? "Pause playback" : "Play media"}
          >
            {playing ? <Pause size={15} /> : <Play size={15} />}
            {playing ? "Pause" : "Play"}
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => skip(-5)}
            aria-label="Rewind 5 seconds"
          >
            <RotateCcw size={14} />
            5s
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => skip(5)}
            aria-label="Forward 5 seconds"
          >
            5s
            <RotateCw size={14} />
          </button>
          <span className="mono" style={{ fontSize: 12, color: "var(--text-secondary)", marginLeft: 4 }}>
            {formatDuration(currentTime)} / {formatDuration(duration)}
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          {[0.75, 1, 1.25, 1.5, 2].map((rate) => (
            <button
              key={rate}
              type="button"
              className={`btn btn-sm ${speed === rate ? "btn-primary" : "btn-secondary"}`}
              onClick={() => changeSpeed(rate)}
              style={{ padding: "5px 9px", fontSize: 12 }}
            >
              {rate}x
            </button>
          ))}
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={toggleMute}
            aria-label={muted ? "Unmute" : "Mute"}
          >
            {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
          </button>
        </div>
      </div>

      {loadError && (
        <p style={{ color: "var(--text-secondary)", fontSize: 12, marginTop: 10 }}>
          {loadError}
        </p>
      )}
    </div>
  );
}
