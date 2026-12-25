/**
 * File: frontend/src/pages/Landing.jsx
 * Purpose: Public landing page for logged-out visitors: hero, live now,
 *   popular titles, features and a creator call to action.
 */

import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import "./Landing.css";

const API_BASE = import.meta.env.VITE_API_URL || "http://localhost:5000";

const fullUrl = (url) => {
  if (!url) return "";
  return url.startsWith("http") ? url : `${API_BASE}${url.startsWith("/") ? "" : "/"}${url}`;
};

const FEATURES = [
  { title: "Watch", text: "Films and series from independent creators, on any screen." },
  { title: "Go live", text: "Stream to your audience and talk with them in real time." },
  { title: "Get paid", text: "Set a price on your work and earn from every sale." },
];

function Card({ to, image, title, meta, live }) {
  return (
    <Link to={to} className="lp-card">
      <div className="lp-thumb">
        {image && <img src={fullUrl(image)} alt="" loading="lazy" />}
        {live && <span className="lp-badge">Live</span>}
      </div>
      <h3>{title}</h3>
      <p>{meta}</p>
    </Link>
  );
}

export default function Landing() {
  const [videos, setVideos] = useState([]);
  const [lives, setLives] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    const get = async (path) => {
      try {
        const res = await fetch(`${API_BASE}${path}`, { signal: controller.signal });
        return res.ok ? await res.json() : {};
      } catch {
        return {};
      }
    };

    Promise.all([get("/api/videos?limit=8&sortBy=views&sortOrder=desc"), get("/api/lives")]).then(
      ([videoData, liveData]) => {
        if (controller.signal.aborted) return;
        setVideos((videoData.videos || []).slice(0, 8));
        setLives((liveData.lives || []).filter((l) => l.status === "live").slice(0, 4));
        setLoading(false);
      }
    );

    return () => controller.abort();
  }, []);

  return (
    <main className="lp">
      <section className="lp-hero">
        <p className="lp-eyebrow">Narra Sea</p>
        <h1>
          Stories worth
          <br />
          <span>staying up for.</span>
        </h1>
        <p className="lp-lead">
          Watch independent films and series, join creators live, and share your own story with the world.
        </p>
        <div className="lp-actions">
          <Link to="/register" className="lp-btn lp-btn-primary">Create free account</Link>
          <Link to="/home" className="lp-btn lp-btn-ghost">Browse as guest</Link>
        </div>
      </section>

      {lives.length > 0 && (
        <section className="lp-section">
          <h2>Live now</h2>
          <div className="lp-grid">
            {lives.map((l) => (
              <Card
                key={l._id}
                to={`/live/${l._id}`}
                image={l.thumbnailUrl}
                title={l.title}
                meta={`${l.viewerCount || 0} watching`}
                live
              />
            ))}
          </div>
        </section>
      )}

      <section className="lp-section">
        <h2>Popular on Narra</h2>
        {loading && <p className="lp-note">Loading titles…</p>}
        {!loading && videos.length === 0 && <p className="lp-note">New titles are on the way.</p>}
        <div className="lp-grid">
          {videos.map((v) => (
            <Card
              key={v._id}
              to={`/video/${v._id}`}
              image={v.thumbnailUrl}
              title={v.title}
              meta={`${v.views || 0} views`}
            />
          ))}
        </div>
      </section>

      <section className="lp-section lp-features">
        {FEATURES.map((f) => (
          <article key={f.title}>
            <h3>{f.title}</h3>
            <p>{f.text}</p>
          </article>
        ))}
      </section>

      <section className="lp-cta">
        <h2>Your audience is waiting.</h2>
        <Link to="/register" className="lp-btn lp-btn-primary">Start creating</Link>
      </section>

      <footer className="lp-footer">© {new Date().getFullYear()} Narra Sea</footer>
    </main>
  );
}

// ═══ END OF FILE: frontend/src/pages/Landing.jsx ═══