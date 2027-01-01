/**
 * File: frontend/src/pages/LiveWatch.jsx
 * Purpose: Watch a live stream: player, chat (sidebar, overlay, detached or
 *   hidden), tips, host controls and OBS setup.
 */

import ReportButton from "../components/ReportButton";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import axios from "axios";
import { io } from "socket.io-client";
import { useAppContext } from "../context/AppContext";
import LiveChat from "../components/LiveChat";
import LivePlayer from "../components/LivePlayer";
import TipPanel from "../components/TipPanel";
import "./LiveWatch.css";

const API_BASE = import.meta.env.VITE_API_URL || "https://narra-q4p4.onrender.com";
const RTMP_URL = import.meta.env.VITE_RTMP_URL || "rtmp://localhost:1935/live";

const fullUrl = (url) => (!url ? "" : url.startsWith("http") ? url : `${API_BASE}${url}`);

const loadChat = (id) => {
  try {
    return JSON.parse(localStorage.getItem(`narra_chat_${id}`)) || [];
  } catch {
    return [];
  }
};

const systemMessage = (text, extra = {}) => ({
  id: `sys-${Date.now()}-${Math.random()}`,
  name: "System",
  text,
  sentAt: new Date(),
  isSystem: true,
  ...extra,
});

function Watch({ id }) {
  const navigate = useNavigate();
  const { user, token } = useAppContext();
  const userId = String(user?._id || user?.id || "");

  const [live, setLive] = useState(null);
  const [error, setError] = useState("");
  const [viewers, setViewers] = useState(0);
  const [connected, setConnected] = useState(false);
  const [messages, setMessages] = useState(() => loadChat(id));
  const [tipCount, setTipCount] = useState(0);
  const [mode, setMode] = useState("sidebar"); // sidebar | overlay | detached | closed
  const [pos, setPos] = useState({ x: 20, y: 80 });
  const [showKey, setShowKey] = useState(false);
  const socket = useRef(null);
  const stage = useRef(null);
  const drag = useRef(null);

  const api = useMemo(
    () => axios.create({ baseURL: API_BASE, headers: token ? { Authorization: `Bearer ${token}` } : {} }),
    [token]
  );

  const addMessage = useCallback((m) => setMessages((list) => [...list.slice(-199), m]), []);
  const patch = useCallback((data) => setLive((current) => ({ ...current, ...data })), []);

  useEffect(() => {
    if (!token) {
      navigate("/login");
      return undefined;
    }
    let active = true;
    const load = async () => {
      try {
        let data = (await api.get(`/api/lives/${id}`)).data.live;
        if (data.status === "live") {
          const joined = await api.post(`/api/lives/${id}/join`, {}).catch(() => null);
          const { streamKey, rtmpUrl } = data;
          data = { ...data, ...joined?.data.live };
          if (data.isHost) Object.assign(data, { streamKey, rtmpUrl });
        }
        if (!active) return;
        setLive(data);
        setViewers(data.viewerCount || 0);
      } catch (err) {
        if (active) setError(err.response?.data?.message || "Failed to load stream.");
      }
    };
    load();
    return () => {
      active = false;
    };
  }, [api, id, token, navigate]);

  useEffect(() => {
    if (!token) return undefined;
    const s = io(API_BASE, { auth: { token }, transports: ["websocket", "polling"] });
    socket.current = s;
    s.on("connect", () => {
      setConnected(true);
      s.emit("live:join", { liveId: id });
    });
    s.on("disconnect", () => setConnected(false));
    s.on("live:chat:message", addMessage);
    s.on("live:chat:deleted", ({ messageId }) => setMessages((l) => l.filter((m) => m.id !== messageId)));
    s.on("viewer:update", ({ viewerCount }) => setViewers(viewerCount));
    s.on("live:tip", (tip) => {
      setTipCount((n) => n + 1);
      addMessage(systemMessage(`${tip.from.username} tipped ${tip.currency} ${tip.amount}${tip.message ? `: ${tip.message}` : ""}`));
    });
    s.on("stream:started", ({ startedAt, playbackId }) => patch({ status: "live", startedAt, playbackId }));
    s.on("stream:ended", ({ message }) => {
      patch({ status: "ended" });
      addMessage(systemMessage(message || "Stream has ended."));
    });
    s.on("stream:warning", ({ message }) => addMessage(systemMessage(message, { name: "Admin", isWarning: true })));
    s.on("live:approved", ({ title }) => addMessage(systemMessage(`"${title}" approved. You can start streaming.`)));
    return () => {
      s.emit("live:leave", { liveId: id });
      s.disconnect();
    };
  }, [id, token, addMessage, patch]);

  useEffect(() => {
    try {
      localStorage.setItem(`narra_chat_${id}`, JSON.stringify(messages));
    } catch {
      /* storage full or blocked: chat still works */
    }
  }, [id, messages]);

  useEffect(() => {
    const onKey = (e) => {
      if (["INPUT", "TEXTAREA"].includes(e.target.tagName) || e.ctrlKey || e.metaKey) return;
      const key = e.key.toLowerCase();
      if (key === "o") setMode((m) => (m === "overlay" ? "sidebar" : "overlay"));
      if (key === "c") setMode((m) => (m === "closed" ? "sidebar" : "closed"));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!token) return null;
  if (!live) {
    return (
      <main className="lw-page lw-center">
        <p>{error || "Loading stream…"}</p>
        {error && <button type="button" className="lw-gold" onClick={() => navigate("/")}>Back to Home</button>}
      </main>
    );
  }

  const isHost = live.isHost || String(live.host?._id || live.host) === userId;
  const isLive = live.status === "live";
  const hostName = live.host?.username || live.host?.firstName || "Streamer";

  const hostAction = async (action) => {
    if (action === "stop" && !window.confirm("End this live stream?")) return;
    try {
      const res = await api.post(`/api/lives/${id}/${action}`, {});
      patch(action === "start" ? { ...res.data.live, status: "live" } : { status: "ended" });
      setError("");
    } catch (err) {
      setError(err.response?.data?.message || `Failed to ${action} stream.`);
    }
  };

  const chat = (
    <LiveChat
      messages={messages}
      onSend={(text) => text.trim() && socket.current?.emit("live:chat", { liveId: id, text })}
      currentUserId={userId}
      currentUserName={user?.username || user?.firstName || "You"}
      currentUserRole={user?.role}
      chatEnabled={live.chatEnabled !== false}
      isLive={isLive}
      socketConnected={connected}
      overlayMode={mode === "overlay"}
    />
  );

  const startDrag = (e) => {
    if (e.target.tagName === "BUTTON") return;
    drag.current = { x: e.clientX - pos.x, y: e.clientY - pos.y };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const moveDrag = (e) => {
    if (!drag.current) return;
    setPos({
      x: Math.max(0, Math.min(window.innerWidth - 320, e.clientX - drag.current.x)),
      y: Math.max(0, Math.min(window.innerHeight - 100, e.clientY - drag.current.y)),
    });
  };

  const stateText = {
    pending: "Awaiting approval.",
    scheduled: `Starting ${live.scheduledAt ? new Date(live.scheduledAt).toLocaleString() : "soon"}.`,
    ended: "This stream has ended. Thanks for watching.",
  }[live.status] || "This stream is offline.";

  return (
    <main className="lw-page">
      <div className={`lw-stage ${mode === "sidebar" ? "lw-with-chat" : ""}`} ref={stage}>
        <div className="lw-main">
          {isLive && live.playbackId ? (
            <LivePlayer
              src={`${API_BASE}/live/${live.playbackId}/index.m3u8`}
              poster={fullUrl(live.thumbnailUrl)}
              viewers={viewers}
              onOverlay={() => setMode((m) => (m === "overlay" ? "sidebar" : "overlay"))}
              onSidebar={() => setMode((m) => (m === "sidebar" ? "closed" : "sidebar"))}
              onFullscreen={() =>
                document.fullscreenElement ? document.exitFullscreen() : stage.current?.requestFullscreen?.()
              }
            >
              {mode === "overlay" && <div className="lw-chat-overlay-layer">{chat}</div>}
            </LivePlayer>
          ) : (
            <div className="lw-player-wrap">
              {live.thumbnailUrl && <img className="lw-video lw-dim" src={fullUrl(live.thumbnailUrl)} alt="" />}
              <div className="lw-player-overlay">{stateText}</div>
            </div>
          )}

          <div className="lw-info">
            <h1>{live.title}</h1>
            <div className="lw-host">
              <span className="lw-avatar">
                {live.host?.avatar ? <img src={fullUrl(live.host.avatar)} alt="" /> : hostName[0].toUpperCase()}
              </span>
              <strong>{hostName}{live.host?.isVerified ? " ✓" : ""}</strong>
              <span className="lw-spacer" />
              {isHost && (live.status === "scheduled" || (live.status === "pending" && live.approved)) && (
                <span className="lw-muted">Press “Start Streaming” in OBS to go live.</span>
              )}
              {isHost && isLive && (
                <button type="button" className="lw-danger" onClick={() => hostAction("stop")}>End stream</button>
              )}
              <button type="button" onClick={() => setMode("detached")}>Detach chat</button>
              {!isHost && <ReportButton token={token} type="live" id={id} />}
              {mode !== "sidebar" && <button type="button" onClick={() => setMode("sidebar")}>Show chat</button>}
            </div>
            {error && <p role="alert">{error}</p>}
            {live.description && <p className="lw-muted">{live.description}</p>}
            <div className="lw-tags">
              {[live.category, ...(live.tags || [])].filter(Boolean).map((t) => <span key={t}>{t}</span>)}
            </div>

            <TipPanel api={api} liveId={id} canTip={isLive && !isHost} refresh={tipCount} />

            {isHost && live.streamKey && (
              <details className="lw-obs">
                <summary>OBS setup</summary>
                <p>Server: <code>{RTMP_URL}</code>{" "}
                  <button type="button" onClick={() => navigator.clipboard.writeText(RTMP_URL)}>Copy</button>
                </p>
                <p>Stream key: <code>{showKey ? live.streamKey : "••••••••"}</code>{" "}
                  <button type="button" onClick={() => setShowKey((v) => !v)}>{showKey ? "Hide" : "Show"}</button>{" "}
                  <button type="button" onClick={() => navigator.clipboard.writeText(live.streamKey)}>Copy</button>
                </p>
                <p className="lw-muted">In OBS choose Settings → Stream → Custom, then paste both values.</p>
              </details>
            )}
          </div>
        </div>

        {mode === "sidebar" && <aside className="lw-chat-col">{chat}</aside>}
      </div>

      {mode === "detached" && (
        <div className="lw-detached" style={{ left: pos.x, top: pos.y }}>
          <header onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={() => { drag.current = null; }}>
            <strong>Live chat</strong>
            <button type="button" onClick={() => setMode("closed")}>✕</button>
          </header>
          <div>{chat}</div>
        </div>
      )}
    </main>
  );
}

/** Remounts per stream, so chat and state never carry over between streams. */
export default function LiveWatch() {
  const { id } = useParams();
  return <Watch key={id} id={id} />;
}

// ═══ END OF FILE: frontend/src/pages/LiveWatch.jsx ═══