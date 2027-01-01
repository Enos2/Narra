/**
 * File: frontend/src/pages/Profile.jsx
 * Purpose: A user's profile: details, follow, message, block, their released
 *   videos and follower / following / twin lists.
 */

import ReportButton from "../components/ReportButton";
import { NARRA_API } from "../apiBase";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useAppContext } from "../context/AppContext";
import "./Profile.css";

const API_BASE = NARRA_API;
const LISTS = [["followers", "followerCount"], ["following", "followingCount"], ["twins", "twinCount"]];

const fullUrl = (url) => (!url ? "" : url.startsWith("http") ? url : `${API_BASE}${url.startsWith("/") ? "" : "/"}${url}`);
const nameOf = (u) => u.name || u.username || "User";

async function api(path, token, method = "GET") {
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || "Something went wrong");
  return data;
}

function ProfileView({ id }) {
  const navigate = useNavigate();
  const { user, token } = useAppContext();
  const isOwn = String(user?._id || user?.id || "") === id;

  const [profile, setProfile] = useState(null);
  const [videos, setVideos] = useState([]);
  const [following, setFollowing] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [list, setList] = useState(null); // { type, people, page, pages }
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const data = await api(token ? `/api/users/${id}` : `/api/users/${id}/public`, token);
        const others = token && !isOwn;
        const status = others ? await api(`/api/users/${id}/follow-status`, token).catch(() => null) : null;
        const blocks = others ? await api("/api/users/blocks", token).catch(() => null) : null;
        const library = await api(`/api/videos?creator=${id}&limit=40`, token).catch(() => ({ videos: [] }));
        if (!active) return;
        setProfile(data.data || data.user);
        setFollowing(!!status?.isFollowing);
        setBlocked(!!blocks?.users?.some((u) => u._id === id));
        setVideos(library.videos || []);
      } catch (err) {
        if (active) setError(err.message);
      }
    };
    load();
    return () => {
      active = false;
    };
  }, [id, token, isOwn]);

  if (!profile) {
    return <main className="pf pf-center"><p>{error || "Loading profile…"}</p>{error && <Link to="/">Back to Home</Link>}</main>;
  }

  const change = async (work) => {
    setBusy(true);
    try {
      await work();
      setError("");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const addFollowers = (n) => setProfile((p) => ({ ...p, followerCount: Math.max(0, (p.followerCount || 0) + n) }));

  const toggleFollow = () => {
    if (!token) return navigate("/login");
    return change(async () => {
      await api(`/api/users/${id}/follow`, token, following ? "DELETE" : "POST");
      setFollowing(!following);
      addFollowers(following ? -1 : 1);
    });
  };

  const toggleBlock = () => {
    if (!blocked && !window.confirm(`Block ${nameOf(profile)}? This removes follows between you.`)) return undefined;
    return change(async () => {
      await api(`/api/users/${id}/block`, token, blocked ? "DELETE" : "POST");
      if (!blocked && following) {
        setFollowing(false);
        addFollowers(-1);
      }
      setBlocked(!blocked);
    });
  };

  const openList = async (type, page = 1) => {
    if (!token) return navigate("/login");
    try {
      const data = await api(`/api/users/${id}/${type}?page=${page}&limit=20`, token);
      setList((current) => ({
        type,
        page,
        pages: data.pagination?.totalPages || data.pagination?.pages || 1,
        people: [...(page > 1 ? current?.people || [] : []), ...(data.data || [])],
      }));
      setError("");
    } catch (err) {
      setError(err.message);
    }
  };

  const website = /^https?:\/\//i.test(profile.website || "") ? profile.website : null;

  return (
    <main className="pf">
      <div className="pf-cover" style={profile.coverImage ? { backgroundImage: `url("${fullUrl(profile.coverImage)}")` } : undefined} />
      <div className="pf-inner">
        <header>
          <span className="pf-avatar">
            {profile.avatar ? <img src={fullUrl(profile.avatar)} alt="" /> : nameOf(profile)[0].toUpperCase()}
          </span>
          <div className="pf-who">
            <h1>{nameOf(profile)}{profile.isVerified ? " ✓" : ""}</h1>
            <p className="pf-muted">@{profile.username}</p>
          </div>
          {isOwn && <Link to="/account" className="pf-btn">Edit profile</Link>}
          {!isOwn && !blocked && (
            <>
              <button type="button" className={`pf-btn ${following ? "" : "pf-gold"}`} disabled={busy} onClick={toggleFollow}>
                {following ? "Following" : "Follow"}
              </button>
              {profile.allowMessages !== false && (
                <button type="button" className="pf-btn" onClick={() => navigate(token ? `/messages?user=${id}` : "/login")}>Message</button>
              )}
            </>
          )}
          {!isOwn && token && (
            <button type="button" className="pf-btn" disabled={busy} onClick={toggleBlock}>{blocked ? "Unblock" : "Block"}</button>
          )}
          {!isOwn && <ReportButton token={token} type="user" id={id} className="pf-btn" />}
        </header>

        {error && <p className="pf-error" role="alert">{error}</p>}
        {blocked && <p className="pf-muted">You blocked this user. You cannot follow or message each other.</p>}
        {profile.bio && <p className="pf-bio">{profile.bio}</p>}
        <p className="pf-muted">
          {profile.location} {website && <a href={website} target="_blank" rel="noopener noreferrer">{website.replace(/^https?:\/\//i, "")}</a>}
        </p>
        <div className="pf-stats">
          {LISTS.map(([type, key]) => (
            <button type="button" key={type} onClick={() => openList(type)}>
              <strong>{profile[key] || 0}</strong> {type}
            </button>
          ))}
        </div>

        <h2>Videos</h2>
        {videos.length === 0 && <p className="pf-muted">No videos to show.</p>}
        <div className="pf-grid">
          {videos.map((v) => (
            <Link key={v._id} to={`/video/${v._id}`} className="pf-card">
              <span className="pf-thumb">{v.thumbnailUrl && <img src={fullUrl(v.thumbnailUrl)} alt="" loading="lazy" />}</span>
              <strong>{v.title}</strong>
              <small className="pf-muted">{(v.views || 0).toLocaleString()} views</small>
            </Link>
          ))}
        </div>
      </div>

      {list && (
        <div className="pf-modal" onClick={() => setList(null)}>
          <div role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <header><h2>{list.type}</h2><button type="button" className="pf-btn" onClick={() => setList(null)}>Close</button></header>
            {list.people.length === 0 && <p className="pf-muted">Nothing to show yet.</p>}
            {list.people.map((p) => (
              <Link key={p._id} to={`/profile/${p._id}`} onClick={() => setList(null)}>{nameOf(p)} <small className="pf-muted">@{p.username}</small></Link>
            ))}
            {list.page < list.pages && <button type="button" className="pf-btn" onClick={() => openList(list.type, list.page + 1)}>Load more</button>}
          </div>
        </div>
      )}
    </main>
  );
}

/** "/profile" shows your own page; remounting per id avoids showing stale data. */
export default function Profile() {
  const { userId } = useParams();
  const { user, isAuthReady } = useAppContext();
  const id = userId || user?._id || user?.id;

  if (!isAuthReady) return <main className="pf pf-center">Loading…</main>;
  if (!id) return <main className="pf pf-center"><Link to="/login">Sign in to see your profile</Link></main>;
  return <ProfileView key={id} id={String(id)} />;
}

// ═══ END OF FILE: frontend/src/pages/Profile.jsx ═══