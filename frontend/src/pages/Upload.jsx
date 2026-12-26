/**
 * File: frontend/src/pages/Upload.jsx
 * Purpose: Submit a movie or a series for review. Prices are in KES, the
 *   wallet currency.
 */

import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useAppContext } from "../context/AppContext";
import "./Upload.css";

const GENRES = ["Drama", "Romance", "Comedy", "Thriller", "Horror", "Action", "Sci-Fi", "Fantasy", "Crime", "Mystery", "Adventure", "Documentary", "Animation"];
const RATINGS = ["G", "PG", "13+", "16+", "18+"];

const EMPTY = {
  type: "movie", title: "", description: "", genres: [], ageRating: "", tags: "", language: "English",
  subtitles: "", extra: "none", extraText: "", releaseOption: "immediate", releaseDate: "",
  isPaid: false, price: "", commentsDisabled: false, isPrivate: false,
  thumbnail: null, video: null, trailer: null, seasons: [],
};

const newEpisode = () => ({ id: crypto.randomUUID(), title: "", description: "", video: null, trailer: null });
const newSeason = () => ({ id: crypto.randomUUID(), title: "", description: "", trailer: null, episodes: [newEpisode()] });
const list = (text) => JSON.stringify(text.split(",").map((t) => t.trim()).filter(Boolean));

const problemWith = (f) => {
  if (!f.title.trim() || !f.description.trim()) return "Add a title and a description.";
  if (!f.genres.length) return "Pick at least one genre.";
  if (!f.ageRating) return "Choose an age rating.";
  if (f.extra !== "none" && !f.extraText.trim()) return "Explain the sponsorship or fundraiser.";
  if (f.releaseOption === "schedule" && !(new Date(f.releaseDate) > new Date())) return "Choose a future release date.";
  if (f.isPaid && !(Number.isInteger(Number(f.price)) && Number(f.price) > 0)) return "Enter a whole price in shillings.";
  if (!f.thumbnail) return "Add a poster image.";
  if (f.type === "movie") return f.video ? "" : "Add the video file.";
  if (!f.seasons.length) return "Add at least one season.";
  const complete = f.seasons.every((s) => s.episodes.length && s.episodes.every((e) => e.title.trim() && e.video));
  return complete ? "" : "Every season needs episodes, each with a title and a video.";
};

const toFormData = (f) => {
  const data = new FormData();
  const add = (key, value) => data.append(key, value);
  add("type", f.type);
  add("title", f.title.trim());
  add("description", f.description.trim());
  add("genre", JSON.stringify(f.genres));
  add("ageRating", f.ageRating);
  add("tags", list(f.tags));
  add("language", f.language.trim() || "English");
  add("subtitles", list(f.subtitles));
  add("isSponsored", String(f.extra === "sponsor"));
  add("isFundraiser", String(f.extra === "fundraiser"));
  if (f.extra === "sponsor") add("sponsorDescription", f.extraText.trim());
  if (f.extra === "fundraiser") add("fundraiserDescription", f.extraText.trim());
  add("isPaid", String(f.isPaid));
  if (f.isPaid) {
    add("price", String(Number(f.price)));
    add("currency", "KES");
  }
  add("releaseOption", f.releaseOption);
  if (f.releaseOption === "schedule") add("releaseDate", f.releaseDate);
  add("commentsDisabled", String(f.commentsDisabled));
  add("isPrivate", String(f.isPrivate));
  add("contentFlags", JSON.stringify({ violence: false, sex: false, language: false, graphic: false }));
  add("thumbnail", f.thumbnail);

  if (f.type === "movie") {
    add("video", f.video);
    if (f.trailer) add("trailer", f.trailer);
    return data;
  }
  add("seasons", JSON.stringify(f.seasons.map((s, si) => ({
    seasonNumber: si + 1,
    title: s.title.trim() || `Season ${si + 1}`,
    description: s.description,
    episodes: s.episodes.map((e, ei) => ({ episodeNumber: ei + 1, title: e.title.trim(), description: e.description })),
  }))));
  f.seasons.forEach((s, si) => {
    if (s.trailer) add(`season-${si}-trailer`, s.trailer);
    s.episodes.forEach((e, ei) => {
      add(`season-${si}-episode-${ei}-video`, e.video);
      if (e.trailer) add(`season-${si}-episode-${ei}-trailer`, e.trailer);
    });
  });
  return data;
};

function FileField({ label, accept, file, onPick }) {
  return (
    <label className="up-file">
      {label}
      <input type="file" accept={accept} onChange={(e) => onPick(e.target.files[0] || null)} />
      {file && <small>{file.name} · {(file.size / 1048576).toFixed(1)} MB</small>}
    </label>
  );
}

function Poster({ file }) {
  const image = useRef(null);
  useEffect(() => {
    const url = URL.createObjectURL(file);
    image.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return <img ref={image} className="up-poster" alt="Poster preview" />;
}

export default function Upload() {
  const { user, uploadVideo, canUpload } = useAppContext();
  const [form, setForm] = useState(EMPTY);
  const [formKey, setFormKey] = useState(0);
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const busy = progress !== null;

  useEffect(() => {
    if (!busy) return undefined;
    const warn = (e) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));
  const setSeason = (id, change) =>
    setForm((f) => ({ ...f, seasons: f.seasons.map((s) => (s.id === id ? change(s) : s)) }));
  const setEpisode = (seasonId, id, key, value) =>
    setSeason(seasonId, (s) => ({ ...s, episodes: s.episodes.map((e) => (e.id === id ? { ...e, [key]: value } : e)) }));

  const input = (key, label, props = {}) => (
    <label>{label}<input value={form[key]} onChange={(e) => set(key, e.target.value)} {...props} /></label>
  );
  const check = (key, label) => (
    <label className="up-check"><input type="checkbox" checked={form[key]} onChange={(e) => set(key, e.target.checked)} /> {label}</label>
  );

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setDone("");
    const problem = problemWith(form);
    setError(problem);
    if (problem) return;
    setProgress(0);
    try {
      const result = await uploadVideo(toFormData(form), setProgress);
      if (!result?.success) throw new Error(result?.message || "Upload failed");
      setDone(`"${form.title.trim()}" was submitted for review.`);
      setForm({ ...EMPTY, type: form.type });
      setFormKey((k) => k + 1);
    } catch (err) {
      setError(err.message || "Upload failed");
    } finally {
      setProgress(null);
    }
  };

  if (!user) return <main className="up"><Link to="/login">Sign in to upload</Link></main>;
  if (!canUpload) return <main className="up"><p>Your account cannot upload videos. Contact support if this is a mistake.</p></main>;

  return (
    <main className="up">
      <form key={formKey} onSubmit={submit} noValidate>
        <h1>Upload</h1>
        <div className="up-row">
          {["movie", "series"].map((t) => (
            <button type="button" key={t} className={form.type === t ? "up-gold" : ""} disabled={busy} onClick={() => set("type", t)}>
              {t === "movie" ? "Movie" : "Series"}
            </button>
          ))}
        </div>

        <fieldset disabled={busy}>
          <legend>Details</legend>
          {input("title", "Title", { maxLength: 150 })}
          <label>Description<textarea rows="4" value={form.description} onChange={(e) => set("description", e.target.value)} /></label>
          <div className="up-row">
            {GENRES.map((g) => (
              <button type="button" key={g} className={form.genres.includes(g) ? "up-gold" : ""} aria-pressed={form.genres.includes(g)}
                onClick={() => set("genres", form.genres.includes(g) ? form.genres.filter((x) => x !== g) : [...form.genres, g])}>
                {g}
              </button>
            ))}
          </div>
          <label>
            Age rating
            <select value={form.ageRating} onChange={(e) => set("ageRating", e.target.value)}>
              <option value="">Select</option>
              {RATINGS.map((r) => <option key={r}>{r}</option>)}
            </select>
          </label>
          {input("tags", "Tags (comma separated)")}
          {input("language", "Language")}
          {input("subtitles", "Subtitle languages (comma separated)")}
        </fieldset>

        <fieldset disabled={busy}>
          <legend>Files</legend>
          <FileField label="Poster image" accept="image/*" file={form.thumbnail} onPick={(f) => set("thumbnail", f)} />
          {form.thumbnail && <Poster file={form.thumbnail} />}
          {form.type === "movie" && (
            <>
              <FileField label="Video" accept="video/*" file={form.video} onPick={(f) => set("video", f)} />
              <FileField label="Trailer (optional)" accept="video/*" file={form.trailer} onPick={(f) => set("trailer", f)} />
            </>
          )}

          {form.type === "series" && form.seasons.map((s, si) => (
            <div className="up-box" key={s.id}>
              <div className="up-row">
                <strong>Season {si + 1}</strong>
                <button type="button" onClick={() => set("seasons", form.seasons.filter((x) => x.id !== s.id))}>Remove season</button>
              </div>
              <label>Season title<input value={s.title} onChange={(e) => setSeason(s.id, (x) => ({ ...x, title: e.target.value }))} /></label>
              <FileField label="Season trailer (optional)" accept="video/*" file={s.trailer} onPick={(f) => setSeason(s.id, (x) => ({ ...x, trailer: f }))} />
              {s.episodes.map((ep, ei) => (
                <div className="up-box" key={ep.id}>
                  <div className="up-row">
                    <strong>Episode {ei + 1}</strong>
                    <button type="button" onClick={() => setSeason(s.id, (x) => ({ ...x, episodes: x.episodes.filter((y) => y.id !== ep.id) }))}>Remove</button>
                  </div>
                  <label>Title<input value={ep.title} onChange={(e) => setEpisode(s.id, ep.id, "title", e.target.value)} /></label>
                  <label>Description<textarea value={ep.description} onChange={(e) => setEpisode(s.id, ep.id, "description", e.target.value)} /></label>
                  <FileField label="Video" accept="video/*" file={ep.video} onPick={(f) => setEpisode(s.id, ep.id, "video", f)} />
                  <FileField label="Trailer (optional)" accept="video/*" file={ep.trailer} onPick={(f) => setEpisode(s.id, ep.id, "trailer", f)} />
                </div>
              ))}
              <button type="button" onClick={() => setSeason(s.id, (x) => ({ ...x, episodes: [...x.episodes, newEpisode()] }))}>Add episode</button>
            </div>
          ))}
          {form.type === "series" && <button type="button" onClick={() => set("seasons", [...form.seasons, newSeason()])}>Add season</button>}
        </fieldset>

        <fieldset disabled={busy}>
          <legend>Release</legend>
          {check("isPaid", "Paid content")}
          {form.isPaid && input("price", "Price (KES)", { type: "number", min: 1, step: 1 })}
          <label>
            When
            <select value={form.releaseOption} onChange={(e) => set("releaseOption", e.target.value)}>
              <option value="immediate">After approval</option>
              <option value="schedule">Scheduled</option>
            </select>
          </label>
          {form.releaseOption === "schedule" && input("releaseDate", "Release date", { type: "datetime-local" })}
          <label>
            Sponsorship
            <select value={form.extra} onChange={(e) => set("extra", e.target.value)}>
              <option value="none">None</option>
              <option value="sponsor">Sponsored</option>
              <option value="fundraiser">Fundraiser</option>
            </select>
          </label>
          {form.extra !== "none" && <label>Explain<textarea value={form.extraText} onChange={(e) => set("extraText", e.target.value)} /></label>}
          {check("commentsDisabled", "Turn off comments")}
          {check("isPrivate", "Keep private")}
        </fieldset>

        {error && <p className="up-error" role="alert">{error}</p>}
        {done && <p className="up-done" role="status">{done} <Link to="/dashboard">Open studio</Link></p>}
        {busy && <progress max="100" value={progress} />}
        <button type="submit" className="up-gold" disabled={busy}>{busy ? `Uploading ${progress}%` : "Submit for review"}</button>
      </form>
    </main>
  );
}

// ═══ END OF FILE: frontend/src/pages/Upload.jsx ═══