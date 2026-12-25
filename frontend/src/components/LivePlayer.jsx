/**
 * File: frontend/src/components/LivePlayer.jsx
 * Purpose: Low-latency HLS player with mute, chat and fullscreen controls.
 */

import { useEffect, useRef, useState } from "react";
import Hls from "hls.js";

export default function LivePlayer({ src, poster, viewers, onOverlay, onSidebar, onFullscreen, children }) {
  const video = useRef(null);
  const [readySrc, setReadySrc] = useState(null);
  const [muted, setMuted] = useState(true);
  const ready = readySrc === src;

  useEffect(() => {
    const el = video.current;
    if (!el || !src) return undefined;
    let hls;
    let retry;
    const play = () => el.play().catch(() => {});
    const onReady = () => {
      setReadySrc(src);
      play();
    };

    if (Hls.isSupported()) {
      hls = new Hls({
        lowLatencyMode: true,
        liveSyncDurationCount: 1,
        liveMaxLatencyDurationCount: 3,
        manifestLoadingMaxRetry: 25,
        manifestLoadingRetryDelay: 500,
      });
      hls.on(Hls.Events.MANIFEST_PARSED, onReady);
      hls.on(Hls.Events.ERROR, (_, data) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) return hls.recoverMediaError();
        clearTimeout(retry);
        retry = setTimeout(() => hls.loadSource(src), 1500);
      });
      hls.loadSource(src);
      hls.attachMedia(el);
    } else {
      el.addEventListener("loadedmetadata", onReady);
      el.src = src;
    }

    return () => {
      clearTimeout(retry);
      el.removeEventListener("loadedmetadata", onReady);
      hls?.destroy();
    };
  }, [src]);

  return (
    <div className="lw-player-wrap">
      <video ref={video} className="lw-video" autoPlay playsInline muted={muted} poster={poster || undefined} />
      {!ready && <div className="lw-player-overlay">Connecting to stream…</div>}
      {ready && children}
      <div className="lw-controls">
        <button type="button" onClick={() => setMuted((m) => !m)}>{muted ? "Unmute" : "Mute"}</button>
        <span className="lw-live-pill">Live · {viewers.toLocaleString()}</span>
        <span className="lw-spacer" />
        <button type="button" onClick={onOverlay}>Overlay</button>
        <button type="button" onClick={onSidebar}>Chat</button>
        <button type="button" onClick={onFullscreen}>Fullscreen</button>
      </div>
    </div>
  );
}

// ═══ END OF FILE: frontend/src/components/LivePlayer.jsx ═══