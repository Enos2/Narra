/**
 * File: frontend/src/pages/Dashboard.jsx
 * Purpose: Creator studio: videos by status, preview, release, appeal, trash
 *   and restore, earnings, plus moderation actions for admins.
 */

import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAppContext } from "../context/AppContext";
import {
  approveVideo, flagVideo, getApprovedForRelease, getVideosByStatus, rejectVideo,
  removeShadowBanVideo, restoreVideo, shadowBanVideo, softDeleteVideo,
} from "../requests";
import { getWallet } from "../walletRequests";
import VideoPreviewModal from "../components/VideoPreviewModal";
import ReleaseModal from "../components/ReleaseModal";
import "./Dashboard.css";

const API_BASE = import.meta.env.VITE_API_URL || "http://localhost:5000";
const TABS = [["pending", "Pending"], ["approved", "Ready"], ["released", "Released"], ["rejected", "Rejected"], ["trash", "Trash"]];
const ADMINS = ["superadmin", "platformadmin", "supportadmin"];

const fullUrl = (url) => (!url ? "" : url.startsWith("http") ? url : `${API_BASE}${url.startsWith("/") ? "" : "/"}${url}`);
const daysLeft = (date) => (date ? Math.max(0, Math.ceil((new Date(date) - Date.now()) / 86400000)) : 30);

const api = async (path, token, body) => {
  const res = await fetch(`${API_BASE}${path}`, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return res.ok ? data : { success: false, message: data.message, videos: [] };
};

const loadVideos = async (token) => {
  const results = await Promise.all(
    TABS.map(([status]) => {
      if (status === "trash") return api("/api/videos/creator/trash", token);
      return status === "approved" ? getApprovedForRelease(token) : getVideosByStatus(token, status);
    })
  );
  return {
    lists: Object.fromEntries(TABS.map(([status], i) => [status, results[i]?.videos || []])),
    failed: results.some((r) => !r?.success),
  };
};

export default function Dashboard() {
  const { user, token, releaseVideo } = useAppContext();
  const [videos, setVideos] = useState(null);
  const [earnings, setEarnings] = useState(null);
  const [tab, setTab] = useState("pending");
  const [search, setSearch] = useState("");
  const [preview, setPreview] = useState(null); // { video, type }
  const [releasing, setReleasing] = useState(null);
  const [busy, setBusy] = useState(null);
  const [notice, setNotice] = useState("");
  const isAdmin = ADMINS.includes(user?.role);

  const refresh = useCallback(async () => {
    const data = await loadVideos(token);
    setVideos(data.lists);
    if (data.failed) setNotice("Some lists could not be loaded.");
  }, [token]);

  useEffect(() => {
    if (!token) return undefined;
    let active = true;
    loadVideos(token)
      .then((data) => {
        if (!active) return;
        setVideos(data.lists);
        if (data.failed) setNotice("Some lists could not be loaded.");
      })
      .catch((err) => active && setNotice(err.message));
    getWallet(token).then((w) => active && setEarnings(w.lifetimeEarnings)).catch(() => {});
    return () => {
      active = false;
    };
  }, [token]);

  const run = async (id, action, success) => {
    setBusy(id);
    setNotice("");
    try {
      const result = await action();
      if (result && result.success === false) throw new Error(result.message);
      await refresh();
      setNotice(success);
    } catch (err) {
      setNotice(err.message || "That did not work. Please try again.");
    } finally {
      setBusy(null);
    }
  };

  const release = ({ price, currency }) => {
    const video = releasing;
    setReleasing(null);
    run(video._id, () => releaseVideo(video._id, price, currency, false), "Video released.");
  };

  const trash = (video) =>
    window.confirm(`Move "${video.title}" to trash? It is deleted after 30 days.`) &&
    run(video._id, () => softDeleteVideo(token, video._id), "Moved to trash.");

  const withReason = (video, label, action, success) => {
    const reason = window.prompt(`${label}: reason`)?.trim();
    if (reason) run(video._id, () => action(reason), success);
  };

  const appeal = (video) =>
    withReason(video, "Appeal (at least 20 characters)", (reason) => api("/api/notifications/appeals", token, { videoId: video._id, reason }), "Appeal sent. We will notify you.");

  if (!user) return <main className="db"><Link to="/login">Sign in to open your studio</Link></main>;

  const all = videos ? TABS.filter(([k]) => k !== "trash").flatMap(([k]) => videos[k]) : [];
  const term = search.trim().toLowerCase();
  const shown = (videos?.[tab] || []).filter((v) => v.title?.toLowerCase().includes(term));
  const stats = [
    ["Videos", all.length],
    ["Views", all.reduce((sum, v) => sum + (v.views || 0), 0).toLocaleString()],
    ["Lifetime earnings", earnings === null ? "—" : `KES ${earnings.toLocaleString()}`],
  ];

  const actions = (v) => {
    const off = busy === v._id;
    if (tab === "trash") {
      return <button type="button" className="db-gold" disabled={off} onClick={() => run(v._id, () => restoreVideo(token, v._id), "Video restored.")}>Restore</button>;
    }
    return (
      <>
        {v.trailerUrl && <button type="button" onClick={() => setPreview({ video: v, type: "trailer" })}>Trailer</button>}
        {v.videoUrl && <button type="button" onClick={() => setPreview({ video: v, type: "video" })}>Watch</button>}
        {tab === "approved" && <button type="button" className="db-gold" disabled={off} onClick={() => setReleasing(v)}>Release</button>}
        {tab === "released" && <Link to={`/video/${v._id}`}>View page</Link>}
        {tab === "rejected" && <button type="button" disabled={off} onClick={() => appeal(v)}>Appeal</button>}
        {isAdmin && tab === "pending" && (
          <>
            <button type="button" disabled={off} onClick={() => run(v._id, () => approveVideo(token, v._id), "Approved.")}>Approve</button>
            <button type="button" disabled={off} onClick={() => withReason(v, "Reject", (r) => rejectVideo(token, v._id, r), "Rejected.")}>Reject</button>
          </>
        )}
        {isAdmin && (
          <>
            <button type="button" disabled={off} onClick={() => withReason(v, "Flag", (r) => flagVideo(token, v._id, r), "Flagged.")}>Flag</button>
            {v.shadowBanned || v.isShadowBanned ? (
              <button type="button" disabled={off} onClick={() => run(v._id, () => removeShadowBanVideo(token, v._id), "Shadow ban removed.")}>Unban</button>
            ) : (
              <button type="button" disabled={off} onClick={() => withReason(v, "Shadow ban", (r) => shadowBanVideo(token, v._id, r), "Shadow banned.")}>Shadow ban</button>
            )}
          </>
        )}
        <button type="button" disabled={off} onClick={() => trash(v)}>Trash</button>
      </>
    );
  };

  return (
    <main className="db">
      <header className="db-head">
        <h1>Studio</h1>
        <Link to="/upload" className="db-gold">Upload</Link>
      </header>

      <div className="db-stats">
        {stats.map(([label, value]) => (
          <div key={label}><small>{label}</small><strong>{value}</strong></div>
        ))}
      </div>

      <div className="db-bar">
        <div className="db-tabs">
          {TABS.map(([key, label]) => (
            <button type="button" key={key} className={tab === key ? "db-gold" : ""} onClick={() => setTab(key)}>
              {label} ({videos?.[key]?.length || 0})
            </button>
          ))}
        </div>
        <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search your videos" aria-label="Search your videos" />
      </div>

      {notice && <p className="db-notice" role="status">{notice}</p>}
      {!videos && !notice && <p>Loading…</p>}
      {videos && shown.length === 0 && <p className="db-muted">No videos here.</p>}

      <ul className="db-list">
        {shown.map((v) => (
          <li key={v._id}>
            <span className="db-thumb">{v.thumbnailUrl && <img src={fullUrl(v.thumbnailUrl)} alt="" loading="lazy" />}</span>
            <div className="db-info">
              <strong>{v.title}</strong>
              <small>
                {v.type === "series" ? "Series" : "Movie"} · {(v.views || 0).toLocaleString()} views
                {tab === "trash" ? ` · ${daysLeft(v.trashExpiresAt)} days left` : ` · ${v.isPaid ? `${v.currency} ${v.price}` : "Free"}`}
              </small>
              {v.rejectionReason && tab === "rejected" && <small className="db-reason">Reason: {v.rejectionReason}</small>}
            </div>
            <div className="db-row">{actions(v)}</div>
          </li>
        ))}
      </ul>

      {releasing && (
        <div className="db-modal">
          <ReleaseModal video={releasing} isSeries={releasing.type === "series"} onClose={() => setReleasing(null)} onConfirm={release} />
        </div>
      )}
      {preview && (
        <VideoPreviewModal video={preview.video} previewType={preview.type} onClose={() => setPreview(null)} mediaBaseUrl={API_BASE} />
      )}
    </main>
  );
}

// ═══ END OF FILE: frontend/src/pages/Dashboard.jsx ═══