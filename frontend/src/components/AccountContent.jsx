/**
 * File: frontend/src/components/AccountContent.jsx
 * Purpose: The user's uploads with storage quota, and their purchases.
 */

import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { getUploadStatus, getVideosByStatus } from "../requests";
import { getTransactions } from "../walletRequests";
import "./AccountLists.css";

const STATUSES = [["pending", "Pending review"], ["approved", "Approved"], ["released", "Released"], ["rejected", "Rejected"]];

export function Uploads({ token }) {
  const [groups, setGroups] = useState(null);
  const [quota, setQuota] = useState(null);

  useEffect(() => {
    let active = true;
    Promise.all(STATUSES.map(([status]) => getVideosByStatus(token, status).catch(() => null)))
      .then((results) => active && setGroups(results.map((r) => r?.videos || [])));
    getUploadStatus(token).then((res) => active && setQuota(res?.quota || null)).catch(() => {});
    return () => {
      active = false;
    };
  }, [token]);

  return (
    <section>
      <div className="ac-row">
        <Link to="/upload">Upload video</Link>
        <Link to="/live">Go live</Link>
        <Link to="/dashboard">Open studio</Link>
      </div>
      {quota && <p>Storage: {quota.currentStorageGB} of {quota.quotaGB} GB · Videos: {quota.currentVideos} of {quota.maxVideos}</p>}
      {!groups && <p>Loading…</p>}
      {groups?.every((list) => list.length === 0) && <p>No uploads yet.</p>}
      {groups && STATUSES.map(([status, label], i) => groups[i].length > 0 && (
        <div key={status}>
          <h2>{label} ({groups[i].length})</h2>
          <ul className="al-list">
            {groups[i].map((v) => (
              <li className="al-item" key={v._id}>
                <Link to={`/video/${v._id}`} className="al-main">
                  <strong>{v.title}</strong>
                  <small>{(v.views || 0).toLocaleString()} views</small>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

export function Purchases({ token }) {
  const [items, setItems] = useState([]);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [status, setStatus] = useState("Loading…");

  useEffect(() => {
    let active = true;
    getTransactions(token, { page, limit: 20, type: "purchase" })
      .then((res) => {
        if (!active) return;
        setItems((current) => (page === 1 ? res.items : [...current, ...res.items]));
        setPages(res.pages);
        setStatus("");
      })
      .catch((err) => active && setStatus(err.message));
    return () => {
      active = false;
    };
  }, [token, page]);

  return (
    <section>
      {status && <p>{status}</p>}
      {!status && items.length === 0 && <p>No purchases yet. <Link to="/home">Browse videos</Link></p>}
      <ul className="al-list">
        {items.map((item, i) => (
          <li className="al-item" key={item._id || item.id || i}>
            <span className="al-main">
              {item.video ? <Link to={`/video/${item.video}`}>{item.description}</Link> : <strong>{item.description}</strong>}
              <small>{new Date(item.createdAt).toLocaleDateString()}</small>
            </span>
            <strong>{item.currency} {Math.abs(item.amount)}</strong>
          </li>
        ))}
      </ul>
      {page < pages && <button type="button" onClick={() => setPage((n) => n + 1)}>Load more</button>}
      <Link to="/wallet">Top up or withdraw in your wallet</Link>
    </section>
  );
}

// ═══ END OF FILE: frontend/src/components/AccountContent.jsx ═══