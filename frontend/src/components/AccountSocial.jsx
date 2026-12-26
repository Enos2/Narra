/**
 * File: frontend/src/components/AccountSocial.jsx
 * Purpose: Followers, following, twins and follow suggestions.
 */

import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { followUser, getFollowers, getFollowing, getFollowSuggestions, getTwins } from "../requests";
import "./AccountLists.css";

const API_BASE = import.meta.env.VITE_API_URL || "http://localhost:5000";
const fullUrl = (url) => (!url ? "" : url.startsWith("http") ? url : `${API_BASE}${url.startsWith("/") ? "" : "/"}${url}`);
const LOADERS = { Followers: getFollowers, Following: getFollowing, Twins: getTwins };

function Person({ person, children }) {
  const name = person.name || person.username || "User";
  return (
    <li className="al-item">
      <span className="al-avatar">{person.avatar ? <img src={fullUrl(person.avatar)} alt="" /> : name[0].toUpperCase()}</span>
      <Link to={`/profile/${person._id}`} className="al-main">
        <strong>{name}</strong>
        <small>@{person.username}{person.followerCount ? ` · ${person.followerCount} followers` : ""}</small>
      </Link>
      {children}
    </li>
  );
}

export default function AccountSocial({ token, userId }) {
  const [kind, setKind] = useState("Followers");
  const [page, setPage] = useState(1);
  const [people, setPeople] = useState([]);
  const [more, setMore] = useState(false);
  const [suggestions, setSuggestions] = useState([]);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    LOADERS[kind](token, userId, page, 20)
      .then((res) => {
        if (!active) return;
        const rows = res?.data || [];
        setPeople((current) => (page === 1 ? rows : [...current, ...rows]));
        setMore(rows.length === 20);
        setError(res?.success ? "" : res?.message || "Could not load this list.");
      })
      .catch((err) => active && setError(err.message));
    return () => {
      active = false;
    };
  }, [token, userId, kind, page]);

  useEffect(() => {
    let active = true;
    getFollowSuggestions(token, 10).then((res) => active && setSuggestions(res?.data || [])).catch(() => {});
    return () => {
      active = false;
    };
  }, [token]);

  const show = (next) => {
    setKind(next);
    setPage(1);
    setPeople([]);
  };

  const follow = async (id) => {
    try {
      await followUser(token, id);
      setSuggestions((list) => list.filter((s) => s._id !== id));
      setError("");
    } catch (err) {
      setError(err.message || "Could not follow.");
    }
  };

  return (
    <>
      <section>
        <div className="ac-row">
          {Object.keys(LOADERS).map((name) => (
            <button type="button" key={name} className={kind === name ? "ac-gold" : ""} onClick={() => show(name)}>{name}</button>
          ))}
        </div>
        {error && <p className="ac-error" role="alert">{error}</p>}
        {people.length === 0 && <p>Nothing to show yet.</p>}
        <ul className="al-list">{people.map((p) => <Person key={p._id} person={p} />)}</ul>
        {more && <button type="button" onClick={() => setPage((n) => n + 1)}>Load more</button>}
      </section>
      {suggestions.length > 0 && (
        <section>
          <h2>Who to follow</h2>
          <ul className="al-list">
            {suggestions.map((s) => (
              <Person key={s._id} person={s}>
                <button type="button" onClick={() => follow(s._id)}>Follow</button>
              </Person>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

// ═══ END OF FILE: frontend/src/components/AccountSocial.jsx ═══