/**
 * File: frontend/src/components/ReleaseModal.jsx
 * Purpose: Choose free or paid (KES, the wallet currency) and release a video.
 */

import { useState } from "react";

export default function ReleaseModal({ video, onClose, onConfirm, isSeries }) {
  const [paid, setPaid] = useState(false);
  const [price, setPrice] = useState("");
  const [error, setError] = useState("");

  const submit = (e) => {
    e.preventDefault();
    const amount = paid ? Number(price) : 0;
    if (paid && (!Number.isInteger(amount) || amount < 1 || amount > 1000000)) {
      return setError("Enter a whole price in shillings.");
    }
    onConfirm({ price: amount, currency: "KES", releaseAllEpisodes: false });
  };

  return (
    <form className="db-release" onSubmit={submit}>
      <h3>Release {isSeries ? "series" : "video"}</h3>
      <p>{video.title}</p>
      <label><input type="radio" checked={!paid} onChange={() => setPaid(false)} /> Free</label>
      <label><input type="radio" checked={paid} onChange={() => setPaid(true)} /> Paid</label>
      {paid && (
        <input type="number" min="1" step="1" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="Price in KES" aria-label="Price in KES" autoFocus />
      )}
      {error && <p role="alert">{error}</p>}
      <div className="db-row">
        <button type="button" onClick={onClose}>Cancel</button>
        <button type="submit" className="db-gold">Release</button>
      </div>
    </form>
  );
}

// ═══ END OF FILE: frontend/src/components/ReleaseModal.jsx ═══