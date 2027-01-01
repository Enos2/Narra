/**
 * File: frontend/src/pages/VideoDetails.jsx
 * Purpose: Watch page: player or trailer, purchase, seasons and episodes,
 *   reactions, follow, share, save, comments and recommendations.
 */

import ReportButton from "../components/ReportButton";
import { NARRA_API } from "../apiBase";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useAppContext } from "../context/AppContext";
import {
  addVideoToPlaylist, checkFollowStatus, dislikeVideo, followUser, getRecommendedVideos,
  getResumePosition, getUserPlaylists, getVideoById, getVideoInteractionStatus, likeVideo,
  recordWatchProgress, trackShare, unfollowUser,
} from "../requests";
import { purchaseVideoWithWallet } from "../walletRequests";
import { explainPurchaseError } from "../utils/purchaseHelpers";
import VideoPurchaseBox from "../components/VideoPurchaseBox";
import VideoComments from "../components/VideoComments";
import VideoPlayer from "../components/VideoPlayer";
import "./VideoDetails.css";

const API_BASE = NARRA_API;
const fullUrl = (url) => (!url ? "" : url.startsWith("http") ? url : `${API_BASE}${url.startsWith("/") ? "" : "/"}${url}`);
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

function Watch({ id }) {
  const navigate = useNavigate();
  const { user, token } = useAppContext();
  const userId = String(user?._id || user?.id || "");

  const [video, setVideo] = useState(null);
  const [missing, setMissing] = useState(false);
  const [version, setVersion] = useState(0);
  const [recs, setRecs] = useState([]);
  const [playlists, setPlaylists] = useState([]);
  const [reaction, setReaction] = useState({ liked: false, disliked: false, likes: 0, dislikes: 0 });
  const [following, setFollowing] = useState(false);
  const [seasonNo, setSeasonNo] = useState(null);
  const [episodeNo, setEpisodeNo] = useState(null);
  const [resume, setResume] = useState(0);
  const [notice, setNotice] = useState("");
  const [buying, setBuying] = useState(false);
  const [buyError, setBuyError] = useState(null);
  const player = useRef(null);
  const lastSaved = useRef(0);
  const creatorId = video?.creator?._id;

  useEffect(() => {
    let active = true;
    getVideoById(token, id)
      .then((data) => {
        if (!active) return;
        if (!data) return setMissing(true);
        setVideo(data);
        setReaction((r) => ({ ...r, likes: data.likesCount || 0, dislikes: data.dislikesCount || 0, liked: !!data.hasLiked, disliked: !!data.hasDisliked }));
      })
      .catch(() => active && setMissing(true));
    return () => {
      active = false;
    };
  }, [id, token, version]);

  useEffect(() => {
    let active = true;
    getRecommendedVideos(token, id).then((list) => active && setRecs(list));
    if (token) {
      getUserPlaylists(token).then((list) => active && setPlaylists(list));
      getVideoInteractionStatus(token, id).then((s) =>
        active && setReaction({ liked: !!s.hasLiked, disliked: !!s.hasDisliked, likes: s.likesCount || 0, dislikes: s.dislikesCount || 0 })
      );
    }
    return () => {
      active = false;
    };
  }, [id, token]);

  useEffect(() => {
    if (!token || !creatorId || creatorId === userId) return undefined;
    let active = true;
    checkFollowStatus(token, creatorId).then((s) => active && setFollowing(!!s.isFollowing)).catch(() => {});
    return () => {
      active = false;
    };
  }, [token, creatorId, userId]);

  const seasons = video?.seasons || [];
  const season = seasons.find((s) => s.seasonNumber === seasonNo) || seasons[0];
  const episode = season?.episodes?.find((e) => e.episodeNumber === episodeNo) || season?.episodes?.[0];
  const canWatch = !!video?.canWatch;
  const main = canWatch ? (video.type === "series" ? episode?.videoUrl : video.videoUrl) : null;
  const source = fullUrl(main || video?.trailerUrl);
  const seasonKey = video?.type === "series" ? season?.seasonNumber ?? null : null;
  const episodeKey = video?.type === "series" ? episode?.episodeNumber ?? null : null;

  useEffect(() => {
    if (!token || !main) return undefined;
    let active = true;
    getResumePosition(token, id, seasonKey, episodeKey).then((r) => active && setResume(r.shouldResume ? r.resumePosition : 0));
    return () => {
      active = false;
      setResume(0);
    };
  }, [token, id, main, seasonKey, episodeKey]);

  if (missing) return <main className="vd vd-center"><p>This video is not available.</p><Link to="/">Back to Home</Link></main>;
  if (!video) return <main className="vd vd-center">Loading…</main>;

  const signedIn = () => {
    if (token) return true;
    navigate("/login", { state: { from: `/video/${id}` } });
    return false;
  };

  const attempt = async (work) => {
    setNotice("");
    try {
      await work();
    } catch (err) {
      setNotice(err.message || "That did not work. Please try again.");
    }
  };

  const react = (kind) => signedIn() && attempt(async () => {
    const r = await (kind === "like" ? likeVideo : dislikeVideo)(token, id);
    setReaction({ liked: r.action === "liked", disliked: r.action === "disliked", likes: r.likes, dislikes: r.dislikes });
  });

  const toggleFollow = () => signedIn() && attempt(async () => {
    await (following ? unfollowUser : followUser)(token, creatorId);
    setFollowing(!following);
  });

  const save = (playlistId) => signedIn() && attempt(async () => {
    await addVideoToPlaylist(token, id, playlistId || null);
    setNotice("Saved.");
  });

  const share = () => attempt(async () => {
    const url = window.location.href;
    if (navigator.share) await navigator.share({ title: video.title, url }).catch(() => {});
    else {
      await navigator.clipboard.writeText(url);
      setNotice("Link copied.");
    }
    trackShare(token, id, "copy");
  });

  const buy = async () => {
    if (!signedIn() || buying) return;
    setBuying(true);
    setBuyError(null);
    try {
      await purchaseVideoWithWallet(token, video._id);
      setVersion((v) => v + 1); // fetch again to receive the video link
    } catch (err) {
      const info = explainPurchaseError(err);
      if (info.alreadyOwned) setVersion((v) => v + 1);
      else setBuyError(info);
    } finally {
      setBuying(false);
    }
  };

  const saveProgress = (e) => {
    const { currentTime, duration } = e.currentTarget;
    if (!token || !main || !duration || Date.now() - lastSaved.current < 10000) return;
    lastSaved.current = Date.now();
    recordWatchProgress(token, id, currentTime, duration, seasonKey, episodeKey);
  };

  const playNext = () => {
    if (!main || video.type !== "series") return;
    const list = season?.episodes || [];
    const next = list[list.indexOf(episode) + 1];
    if (next) return setEpisodeNo(next.episodeNumber);
    const nextSeason = seasons[seasons.indexOf(season) + 1];
    if (!nextSeason) return;
    setSeasonNo(nextSeason.seasonNumber);
    setEpisodeNo(null);
  };

  return (
    <main className="vd">
      <div className="vd-main">
        <div className="vd-player">
          {source ? (
            <VideoPlayer key={source} videoRef={player} src={source} poster={fullUrl(video.thumbnailUrl)} onTimeUpdate={saveProgress} onEnded={playNext} />
          ) : (
            video.thumbnailUrl && <img src={fullUrl(video.thumbnailUrl)} alt="" />
          )}
          {!main && video.trailerUrl && <span className="vd-tag">Trailer</span>}
        </div>

        {resume > 5 && (
          <button type="button" onClick={() => { player.current.currentTime = resume; player.current.play(); setResume(0); }}>
            Resume from {clock(resume)}
          </button>
        )}

        {video.requiresPurchase && (
          <div className="vd-box">
            <VideoPurchaseBox video={video} isSeries={video.type === "series"} token={token} purchasing={buying} error={buyError} onPurchase={buy} />
          </div>
        )}

        <h1>{video.title}</h1>
        <p className="vd-muted">{(video.views || 0).toLocaleString()} views · {video.ageRating} · {(video.genre || []).join(", ")}</p>

        <div className="vd-row">
          {creatorId && <Link to={`/profile/${creatorId}`}><strong>{video.creator.name || video.creator.username}</strong></Link>}
          {creatorId && creatorId !== userId && (
            <button type="button" className={following ? "" : "vd-gold"} onClick={toggleFollow}>{following ? "Following" : "Follow"}</button>
          )}
          <button type="button" className={reaction.liked ? "vd-gold" : ""} onClick={() => react("like")}>👍 {reaction.likes}</button>
          <button type="button" className={reaction.disliked ? "vd-gold" : ""} onClick={() => react("dislike")}>👎 {reaction.dislikes}</button>
          <button type="button" onClick={share}>Share</button>
          {creatorId !== userId && <ReportButton token={token} type="video" id={id} />}
          <select value="" onChange={(e) => save(e.target.value === "later" ? null : e.target.value)} aria-label="Save to playlist">
            <option value="" disabled>Save to…</option>
            <option value="later">Watch later</option>
            {playlists.map((p) => <option key={p._id} value={p._id}>{p.name}</option>)}
          </select>
        </div>
        {notice && <p className="vd-notice" role="status">{notice}</p>}
        {video.description && <p className="vd-desc">{video.description}</p>}

        {video.type === "series" && season && (
          <section>
            <div className="vd-row">
              {seasons.map((s) => (
                <button type="button" key={s.seasonNumber} className={s === season ? "vd-gold" : ""} onClick={() => { setSeasonNo(s.seasonNumber); setEpisodeNo(null); }}>
                  Season {s.seasonNumber}
                </button>
              ))}
            </div>
            <ol className="vd-episodes">
              {(season.episodes || []).map((e) => (
                <li key={e.episodeNumber}>
                  <button type="button" className={e === episode ? "vd-gold" : ""} onClick={() => setEpisodeNo(e.episodeNumber)}>
                    {e.episodeNumber}. {e.title}
                  </button>
                </li>
              ))}
            </ol>
          </section>
        )}

        {!video.commentsDisabled && <VideoComments videoId={id} token={token} userId={userId} creatorId={creatorId} />}
      </div>

      <aside>
        <h2>Up next</h2>
        {recs.map((r) => (
          <Link key={r._id} to={`/video/${r._id}`} className="vd-rec">
            <span>{r.thumbnailUrl && <img src={r.thumbnailUrl} alt="" loading="lazy" />}</span>
            <strong>{r.title}</strong>
          </Link>
        ))}
      </aside>
    </main>
  );
}

/** Remounts per video so nothing carries over from the previous one. */
export default function VideoDetails() {
  const { id } = useParams();
  return <Watch key={id} id={id} />;
}

// ═══ END OF FILE: frontend/src/pages/VideoDetails.jsx ═══