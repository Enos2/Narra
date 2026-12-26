/**
 * File: frontend/src/components/VideoPlayer.jsx
 * Purpose: Video player with custom controls.
 *   Keys: Space/K play, ←/→ skip 10s, ↑/↓ volume, M mute, F fullscreen.
 *   Double-click or double-tap the left or right side to skip 10s.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import "./VideoPlayer.css";

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];

const clock = (seconds) => {
  if (!Number.isFinite(seconds)) return "0:00";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = String(Math.floor(seconds % 60)).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
};

export default function VideoPlayer({ videoRef, src, poster, onTimeUpdate, onEnded }) {
  const box = useRef(null);
  const tap = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [speed, setSpeed] = useState(1);

  const toggle = useCallback(() => {
    const v = videoRef.current;
    if (v.paused) v.play().catch(() => {});
    else v.pause();
  }, [videoRef]);

  const skip = useCallback((seconds) => {
    const v = videoRef.current;
    v.currentTime = Math.max(0, Math.min(v.duration || 0, v.currentTime + seconds));
  }, [videoRef]);

  const changeVolume = useCallback((value) => {
    const v = videoRef.current;
    v.volume = Math.max(0, Math.min(1, value));
    v.muted = v.volume === 0;
  }, [videoRef]);

  const fullscreen = useCallback(() => {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (box.current.requestFullscreen) box.current.requestFullscreen();
    else videoRef.current.webkitEnterFullscreen?.(); // iPhone
  }, [videoRef]);

  const pictureInPicture = () => {
    const request = document.pictureInPictureElement
      ? document.exitPictureInPicture()
      : videoRef.current.requestPictureInPicture?.();
    request?.catch(() => {});
  };

  useEffect(() => {
    const onKey = (e) => {
      if (["INPUT", "TEXTAREA", "SELECT", "BUTTON"].includes(e.target.tagName) || e.ctrlKey || e.metaKey || e.altKey) return;
      const v = videoRef.current;
      const actions = {
        " ": toggle,
        k: toggle,
        arrowleft: () => skip(-10),
        arrowright: () => skip(10),
        arrowup: () => changeVolume(v.volume + 0.1),
        arrowdown: () => changeVolume(v.volume - 0.1),
        m: () => { v.muted = !v.muted; },
        f: fullscreen,
      };
      const action = actions[e.key.toLowerCase()];
      if (!action) return;
      e.preventDefault();
      action();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [videoRef, toggle, skip, changeVolume, fullscreen]);

  useEffect(() => () => clearTimeout(tap.current), []);

  // One click plays or pauses; a second click within 300ms skips instead.
  const click = (e) => {
    const { left, width } = e.currentTarget.getBoundingClientRect();
    const position = (e.clientX - left) / width;
    if (tap.current) {
      clearTimeout(tap.current);
      tap.current = null;
      if (position < 0.35) skip(-10);
      else if (position > 0.65) skip(10);
      else fullscreen();
      return;
    }
    tap.current = setTimeout(() => {
      tap.current = null;
      toggle();
    }, 300);
  };

  return (
    <div ref={box} className={`vp ${playing ? "" : "vp-paused"}`} tabIndex={-1}>
      <video
        ref={videoRef}
        src={src}
        poster={poster}
        playsInline
        preload="metadata"
        controlsList="nodownload"
        onClick={click}
        onContextMenu={(e) => e.preventDefault()}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
        onTimeUpdate={(e) => { setTime(e.currentTarget.currentTime); onTimeUpdate?.(e); }}
        onVolumeChange={(e) => { setVolume(e.currentTarget.volume); setMuted(e.currentTarget.muted); }}
        onEnded={onEnded}
      />
      <div className="vp-bar">
        <input className="vp-seek" type="range" min="0" max={duration || 0} step="0.1" value={time} aria-label="Seek"
          onChange={(e) => { videoRef.current.currentTime = Number(e.target.value); setTime(Number(e.target.value)); }} />
        <div className="vp-row">
          <button type="button" onClick={toggle}>{playing ? "Pause" : "Play"}</button>
          <button type="button" onClick={() => skip(-10)} aria-label="Back 10 seconds">−10</button>
          <button type="button" onClick={() => skip(10)} aria-label="Forward 10 seconds">+10</button>
          <button type="button" onClick={() => { videoRef.current.muted = !muted; }}>{muted ? "Unmute" : "Mute"}</button>
          <input className="vp-volume" type="range" min="0" max="1" step="0.05" value={muted ? 0 : volume} aria-label="Volume"
            onChange={(e) => changeVolume(Number(e.target.value))} />
          <span>{clock(time)} / {clock(duration)}</span>
          <span className="vp-spacer" />
          <select value={speed} aria-label="Speed"
            onChange={(e) => { const value = Number(e.target.value); videoRef.current.playbackRate = value; setSpeed(value); }}>
            {SPEEDS.map((s) => <option key={s} value={s}>{s}×</option>)}
          </select>
          <button type="button" onClick={pictureInPicture}>PiP</button>
          <button type="button" onClick={fullscreen}>Full</button>
        </div>
      </div>
    </div>
  );
}

// ═══ END OF FILE: frontend/src/components/VideoPlayer.jsx ═══