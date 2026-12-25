/**
 * File: frontend/src/components/TipPanel.jsx
 * Purpose: Send a tip during a live stream and show the top supporters.
 *   A retry reuses the same request key, so a viewer is never charged twice.
 */

import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";

const AMOUNTS = [20, 50, 100, 500];

export default function TipPanel({ api, liveId, canTip, refresh }) {
  const [amount, setAmount] = useState(50);
  const [message, setMessage] = useState("");
  const [status, setStatus] = useState("");
  const [sending, setSending] = useState(false);
  const [top, setTop] = useState([]);
  const key = useRef(null);

  useEffect(() => {
    let active = true;
    api
      .get(`/api/payments/live/${liveId}/supporters`)
      .then((res) => active && setTop(res.data.supporters || []))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [api, liveId, refresh]);

  const change = (setter) => (value) => {
    key.current = null; // a different tip needs a new key
    setStatus("");
    setter(value);
  };
  const pickAmount = change(setAmount);
  const typeMessage = change(setMessage);

  const send = async () => {
    if (sending) return;
    setSending(true);
    setStatus("");
    key.current = key.current || crypto.randomUUID();
    try {
      const res = await api.post(`/api/payments/live/${liveId}/tip`, {
        amount,
        message,
        idempotencyKey: key.current,
      });
      key.current = null;
      setMessage("");
      setStatus(`Sent. Balance: ${res.data.tip.currency} ${res.data.tip.newBalance}`);
    } catch (err) {
      const code = err.response?.status;
      // Keep the key when the outcome is unknown (network or server error).
      if (code && code < 500) key.current = null;
      setStatus(err.response?.data?.message || (code === 404 ? "Tipping is not available yet." : "Could not send. Try again."));
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="lw-tips">
      {canTip && (
        <>
          <h3>Support this creator</h3>
          <div className="lw-amounts">
            {AMOUNTS.map((a) => (
              <button type="button" key={a} className={a === amount ? "on" : ""} onClick={() => pickAmount(a)}>
                KES {a}
              </button>
            ))}
          </div>
          <div className="lw-tip-row">
            <input
              value={message}
              maxLength={200}
              placeholder="Add a message (optional)"
              aria-label="Tip message"
              onChange={(e) => typeMessage(e.target.value)}
            />
            <button type="button" className="lw-gold" disabled={sending} onClick={send}>
              {sending ? "Sending…" : `Tip KES ${amount}`}
            </button>
          </div>
          {status && <p role="status">{status} <Link to="/wallet">Wallet</Link></p>}
        </>
      )}
      {top.length > 0 && (
        <>
          <h3>Top supporters</h3>
          <ol>
            {top.slice(0, 5).map((s) => (
              <li key={s.user.id}>
                <span>{s.user.username}</span>
                <strong>KES {s.total}</strong>
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  );
}

// ═══ END OF FILE: frontend/src/components/TipPanel.jsx ═══