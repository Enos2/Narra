/**
 * File: frontend/src/pages/Home.jsx
 * Purpose: Browse page: featured hero, content rows, tabs, live search,
 *   preview for signed-in users and a sign-in prompt for guests.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAppContext } from "../context/AppContext";
import VideoCard from "../components/VideoCard";
import UserVideoPreview from "../components/UserVideoPreview";
import SpotlightBanner from "../components/SpotlightBanner";
import "./Home.css";

const API_BASE = import.meta.env.VITE_API_URL || "http://localhost:5000";
const TABS = [
  ["all", "All"],
  ["movie", "Movies"],
  ["series", "Series"],
  ["live", "Live"],
  ["following", "Following"],
];

const fullUrl = (url) => {
  if (!url) return null;
  if (url.startsWith("http")) return url;
  return `${API_BASE}${url.startsWith("/") ? url : `/uploads/${url}`}`;
};

const creatorName = (item) => item.creator?.name || item.creator?.username || "Creator";
const idOf = (value) => String(value?._id || value || "");

function Row({ title, items, render }) {
  const track = useRef(null);
  if (!items.length) return null;
  const move = (direction) =>
    track.current?.scrollBy({ left: direction * track.current.clientWidth * 0.8, behavior: "smooth" });

  return (
    <section className="hm-row">
      <header>
        <h2>{title}</h2>
        <div>
          <button type="button" onClick={() => move(-1)} aria-label={`Scroll ${title} left`}>‹</button>
          <button type="button" onClick={() => move(1)} aria-label={`Scroll ${title} right`}>›</button>
        </div>
      </header>
      <div className="hm-track" ref={track}>{items.map(render)}</div>
    </section>
  );
}

export default function Home() {
  const { user, token } = useAppContext();
  const navigate = useNavigate();

  const [content, setContent] = useState({ movie: [], series: [], live: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [tab, setTab] = useState("all");
  const [slide, setSlide] = useState(0);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState(null);
  const [preview, setPreview] = useState(null);
  const [askSignIn, setAskSignIn] = useState(false);

  const headers = useMemo(() => (token ? { Authorization: `Bearer ${token}` } : {}), [token]);

  useEffect(() => {
    const controller = new AbortController();
    const get = async (path) => {
      const res = await fetch(`${API_BASE}${path}`, { headers, signal: controller.signal });
      if (!res.ok) throw new Error(`Request failed (${res.status})`);
      return res.json();
    };
    const videos = (type) =>
      get(`/api/videos?type=${type}&status=released&limit=20&sortBy=views&sortOrder=desc`)
        .then((d) => (d.videos || []).filter((v) => !v.isDeleted));
    const lives = () =>
      get("/api/lives").then((d) =>
        (d.lives || []).map((l) => ({ ...l, type: "live", isLive: l.status === "live", creator: l.host }))
      );

    const load = async () => {
      setLoading(true);
      const [movie, series, live] = await Promise.allSettled([videos("movie"), videos("series"), lives()]);
      if (controller.signal.aborted) return;
      const value = (r) => (r.status === "fulfilled" ? r.value : []);
      setContent({ movie: value(movie), series: value(series), live: value(live) });
      setError([movie, series, live].some((r) => r.status === "rejected") ? "Some content could not be loaded." : "");
      setLoading(false);
    };
    load();
    return () => controller.abort();
  }, [headers, reload]);

  // Search as you type, after a short pause.
  useEffect(() => {
    const term = query.trim();
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      if (term.length < 2) return setResults(null);
      try {
        const res = await fetch(`${API_BASE}/api/search?q=${encodeURIComponent(term)}&limit=10`, {
          headers,
          signal: controller.signal,
        });
        if (res.ok) setResults(await res.json());
      } catch (err) {
        if (err.name !== "AbortError") console.error("Search error:", err);
      }
    }, 350);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, headers]);

  const featured = useMemo(
    () =>
      [...content.movie.slice(0, 5), ...content.series.slice(0, 5)]
        .sort((a, b) => (b.views || 0) - (a.views || 0))
        .slice(0, 6),
    [content]
  );
  const hero = featured[slide % (featured.length || 1)];

  useEffect(() => {
    if (featured.length < 2) return undefined;
    const timer = setInterval(() => setSlide((s) => (s + 1) % featured.length), 7000);
    return () => clearInterval(timer);
  }, [featured.length, slide]);

  const open = useCallback(
    (item) => {
      if (!user) return setAskSignIn(true);
      if (item.type === "live" || item.isLive) return navigate(`/live/${item._id}`);
      return setPreview({
        ...item,
        thumbnailUrl: fullUrl(item.thumbnailUrl),
        videoUrl: fullUrl(item.videoUrl),
        creatorName: creatorName(item),
        creatorAvatar: fullUrl(item.creator?.avatar),
      });
    },
    [user, navigate]
  );

  const videoItem = (item) => (
    <div key={item._id} className="hm-item">
      <VideoCard
        video={{ ...item, thumbnailUrl: fullUrl(item.thumbnailUrl), videoUrl: fullUrl(item.videoUrl), requiresAuth: !user }}
        onClick={() => open(item)}
        isAuthenticated={!!user}
        user={user}
        token={token}
      />
    </div>
  );

  const liveItem = (item) => (
    <button type="button" key={item._id} className="hm-item hm-live" onClick={() => open(item)}>
      <span className="hm-thumb">
        {item.thumbnailUrl && <img src={fullUrl(item.thumbnailUrl)} alt="" loading="lazy" />}
        {item.isLive && <em>Live · {item.viewerCount || 0}</em>}
      </span>
      <strong>{item.title}</strong>
      <small>{item.host?.username || "Streamer"}</small>
    </button>
  );

  const render = (item) => (item.type === "live" ? liveItem(item) : videoItem(item));

  const following = useMemo(() => {
    const ids = new Set((user?.following || []).map(idOf));
    return [...content.movie, ...content.series, ...content.live].filter((i) => ids.has(idOf(i.creator)));
  }, [user, content]);

  const rows = {
    movie: [["Movies", content.movie]],
    series: [["Series", content.series]],
    live: [["Live", content.live]],
    following: [["From creators you follow", following]],
    all: [["Live", content.live], ["Movies", content.movie], ["Series", content.series]],
  }[tab];
  const empty = rows.every(([, items]) => !items.length);

  return (
    <main className="hm">
      {hero && (
        <section className="hm-hero">
          {hero.thumbnailUrl && <img key={hero._id} src={fullUrl(hero.thumbnailUrl)} alt="" />}
          <div className="hm-hero-text">
            <p>Trending {hero.type === "series" ? "series" : "movie"}</p>
            <h1>{hero.title}</h1>
            <span>{hero.description?.slice(0, 140)}{hero.description?.length > 140 ? "…" : ""}</span>
            <small>{creatorName(hero)} · {(hero.views || 0).toLocaleString()} views</small>
            <button type="button" className="hm-gold" onClick={() => open(hero)}>▶ Watch now</button>
            <div className="hm-dots">
              {featured.map((v, i) => (
                <button
                  type="button"
                  key={v._id}
                  className={v._id === hero._id ? "on" : ""}
                  onClick={() => setSlide(i)}
                  aria-label={`Show ${v.title}`}
                />
              ))}
            </div>
          </div>
        </section>
      )}

      <div className={`hm-body ${hero ? "" : "hm-no-hero"}`}>
        <SpotlightBanner placement="home-banner" token={token} />

        <div className="hm-bar">
          <div className="hm-tabs">
            {TABS.map(([key, label]) => (
              <button type="button" key={key} className={tab === key ? "on" : ""} onClick={() => setTab(key)}>
                {label}
              </button>
            ))}
          </div>
          <div className="hm-search">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search titles or creators"
              aria-label="Search"
              maxLength={80}
            />
            {results && query.trim().length >= 2 && (
              <div className="hm-results">
                {!results.users?.length && !results.videos?.length && <p>No results found.</p>}
                {results.users?.map((u) => (
                  <Link key={u._id} to={`/profile/${u._id}`}>
                    {u.name} <small>Creator{u.isVerified ? " ✓" : ""}</small>
                  </Link>
                ))}
                {results.videos?.map((v) => (
                  <button type="button" key={v._id} onClick={() => open(v)}>
                    {v.title} <small>{v.creator?.name}</small>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {error && (
          <p className="hm-note" role="alert">
            {error} <button type="button" onClick={() => setReload((n) => n + 1)}>Retry</button>
          </p>
        )}
        {loading ? (
          <p className="hm-note">Loading…</p>
        ) : (
          <>
            {rows.map(([title, items]) => (
              <Row key={title} title={title} items={items} render={render} />
            ))}
            {empty && (
              <p className="hm-note">
                {tab === "following" && !user ? <Link to="/login">Sign in to see who you follow</Link> : "Nothing here yet."}
              </p>
            )}
          </>
        )}
      </div>

      {askSignIn && (
        <div className="hm-modal" onClick={() => setAskSignIn(false)}>
          <div role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <h2>Join Narra</h2>
            <p>Sign in to watch and discover more.</p>
            <Link to="/register" className="hm-gold">Create account</Link>
            <Link to="/login">Log in</Link>
            <button type="button" onClick={() => setAskSignIn(false)}>Maybe later</button>
          </div>
        </div>
      )}

      {preview && user && (
        <UserVideoPreview
          video={preview}
          isOpen
          onClose={() => setPreview(null)}
          onWatch={(video) => {
            setPreview(null);
            navigate(`/video/${video._id}`);
          }}
          user={user}
        />
      )}
    </main>
  );
}

// ═══ END OF FILE: frontend/src/pages/Home.jsx ═══