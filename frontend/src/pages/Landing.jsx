/**
 * File: frontend/src/pages/Landing.jsx
 * Project: Narra
 * STATUS: Brand refresh — cinematic public landing page
 * PURPOSE: Present Narra as a premium creator-first streaming destination.
 * DETAILED EXPLANATION:
 * Uses live API content for the photographic hero and discovery rails. Existing
 * video/live endpoints and routes are preserved; this file changes presentation,
 * not playback, authentication, purchase, or creator workflows.
 */

import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import "./Landing.css";

const API_BASE = import.meta.env.VITE_API_URL || "http://localhost:5000";

const fullUrl = (url) => {
  if (!url) return "";
  return url.startsWith("http") ? url : `${API_BASE}${url.startsWith("/") ? "" : "/"}${url}`;
};

const FEATURES = [
  {
    number: "01",
    title: "Watch without limits",
    text: "Discover films, series and independent work made to stay with you.",
    mark: "play",
  },
  {
    number: "02",
    title: "Be there, live",
    text: "Join creators in real time. The best stories are better together.",
    mark: "live",
  },
  {
    number: "03",
    title: "Make your work matter",
    text: "Publish your work, build an audience and earn from every view.",
    mark: "earn",
  },
];

function StoryCard({ to, image, title, meta, live, index }) {
  return (
    <Link to={to} className="lp-story-card">
      <div className="lp-story-image">
        {image ? (
          <img src={fullUrl(image)} alt="" loading="lazy" />
        ) : (
          <span className="lp-image-fallback" aria-hidden="true">N.</span>
        )}
        <span className="lp-story-index">{String(index + 1).padStart(2, "0")}</span>
        {live && <span className="lp-live-label"><i /> Live now</span>}
        <span className="lp-story-arrow" aria-hidden="true">↗</span>
      </div>
      <div className="lp-story-copy">
        <h3>{title || "Untitled story"}</h3>
        <p>{meta}</p>
      </div>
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
        const response = await fetch(`${API_BASE}${path}`, { signal: controller.signal });
        return response.ok ? await response.json() : {};
      } catch {
        return {};
      }
    };

    Promise.all([
      get("/api/videos?limit=8&sortBy=views&sortOrder=desc"),
      get("/api/lives"),
    ]).then(([videoData, liveData]) => {
      if (controller.signal.aborted) return;
      setVideos((videoData.videos || []).slice(0, 8));
      setLives((liveData.lives || []).filter((item) => item.status === "live").slice(0, 4));
      setLoading(false);
    });

    return () => controller.abort();
  }, []);

  const featured = useMemo(() => videos[0] || null, [videos]);
  const featuredImage = fullUrl(featured?.thumbnailUrl);

  return (
    <main className="lp">
      <section className="lp-hero">
        {featuredImage && (
          <div className="lp-hero-art" aria-hidden="true">
            <img src={featuredImage} alt="" fetchPriority="high" />
          </div>
        )}
        <div className="lp-hero-grain" aria-hidden="true" />
        <div className="lp-hero-content">
          <div className="lp-hero-kicker">
            <span className="lp-kicker-line" />
            <span>Independent stories. Unfiltered voices.</span>
          </div>
          <h1>
            Every story<br />
            leaves a <em>mark.</em>
          </h1>
          <p className="lp-lead">
            A home for the stories worth finding. Watch original work, meet the
            people behind it, and discover what happens when creators own the frame.
          </p>
          <div className="lp-actions">
            <Link to="/home" className="lp-btn lp-btn-primary">
              Explore Narra <span aria-hidden="true">↗</span>
            </Link>
            <Link to="/register" className="lp-btn lp-btn-quiet">
              Start creating <span aria-hidden="true">→</span>
            </Link>
          </div>
          <div className="lp-hero-foot">
            <span>FILM · CULTURE · LIVE · COMMUNITY</span>
            <span className="lp-scroll-cue"><i /> Scroll to discover</span>
          </div>
        </div>

        {featured && (
          <Link to={`/video/${featured._id}`} className="lp-featured-note">
            <span className="lp-featured-overline">IN THE SPOTLIGHT</span>
            <strong>{featured.title}</strong>
            <span>{featured.views || 0} views <b>↗</b></span>
          </Link>
        )}
        <span className="lp-hero-coordinate" aria-hidden="true">N / 001</span>
      </section>

      <section className="lp-discover lp-section">
        <div className="lp-section-heading">
          <div>
            <span className="lp-overline">THE CURRENT</span>
            <h2>Stories in motion<span>.</span></h2>
          </div>
          <Link to="/home" className="lp-text-link">Explore the collection <span>↗</span></Link>
        </div>

        {lives.length > 0 && (
          <div className="lp-live-strip">
            <div className="lp-live-intro">
              <span className="lp-live-pulse" />
              <span>HAPPENING NOW</span>
            </div>
            <div className="lp-live-items">
              {lives.map((item, index) => (
                <StoryCard
                  key={item._id}
                  to={`/live/${item._id}`}
                  image={item.thumbnailUrl}
                  title={item.title}
                  meta={`${item.viewerCount || 0} watching`}
                  live
                  index={index}
                />
              ))}
            </div>
          </div>
        )}

        <div className="lp-section-heading lp-popular-heading">
          <div>
            <span className="lp-overline">SELECTED FOR YOU</span>
            <h2>Worth your <em>time.</em></h2>
          </div>
          <span className="lp-section-count">{String(videos.length).padStart(2, "0")} STORIES</span>
        </div>

        {loading && <p className="lp-note">Finding something worth watching…</p>}
        {!loading && videos.length === 0 && (
          <div className="lp-empty">
            <span className="lp-empty-mark">N.</span>
            <p>The next story is still being written.</p>
          </div>
        )}
        <div className="lp-story-grid">
          {videos.map((video, index) => (
            <StoryCard
              key={video._id}
              to={`/video/${video._id}`}
              image={video.thumbnailUrl}
              title={video.title}
              meta={`${(video.views || 0).toLocaleString()} views`}
              index={index}
            />
          ))}
        </div>
      </section>

      <section className="lp-manifesto">
        <div className="lp-manifesto-mark" aria-hidden="true">
          <svg viewBox="0 0 120 120" role="presentation">
            <path d="M60 9C31.8 9 9 31.8 9 60s22.8 51 51 51" />
            <path d="M60 9c28.2 0 51 22.8 51 51s-22.8 51-51 51" />
            <path d="M46 39v42l37-21-37-21Z" />
          </svg>
        </div>
        <span className="lp-overline">A DIFFERENT KIND OF PLATFORM</span>
        <h2>Made for the ones<br />with something <em>to say.</em></h2>
        <p>
          The internet has enough noise. Narra is for the voices, perspectives
          and creative work that deserve a real audience.
        </p>
        <Link to="/register" className="lp-btn lp-btn-primary">
          Find your audience <span aria-hidden="true">↗</span>
        </Link>
      </section>

      <section className="lp-pillars lp-section">
        <div className="lp-section-heading">
          <div>
            <span className="lp-overline">MORE THAN A PLAY BUTTON</span>
            <h2>Watch. Connect. <em>Create.</em></h2>
          </div>
        </div>
        <div className="lp-pillar-grid">
          {FEATURES.map((feature) => (
            <article className="lp-pillar" key={feature.number}>
              <span className="lp-pillar-number">{feature.number}</span>
              <span className={`lp-pillar-symbol lp-symbol-${feature.mark}`} aria-hidden="true">
                {feature.mark === "play" ? "▶" : feature.mark === "live" ? "◉" : "↗"}
              </span>
              <h3>{feature.title}</h3>
              <p>{feature.text}</p>
            </article>
          ))}
        </div>
      </section>

      <footer className="lp-footer">
        <Link to="/" className="lp-footer-brand">
          <span className="lp-brand-symbol" aria-hidden="true">N</span>
          <span>narra<span>.</span></span>
        </Link>
        <span>Stories worth staying for.</span>
        <span>© {new Date().getFullYear()} NARRA</span>
      </footer>
    </main>
  );
}

// End of file
