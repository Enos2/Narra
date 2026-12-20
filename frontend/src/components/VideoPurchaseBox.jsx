/**
 * FILE: frontend/src/components/VideoPurchaseBox.jsx
 * Purpose: The "Unlock" box shown over the player when a paid video's preview ends.
 *   It replaces a button that said "Purchase — $500" (hard-coded dollar sign) and gave no
 *   way forward when the balance was too low.
 *
 *   It shows:
 *     - the price in the video's OWN currency
 *     - the viewer's wallet balance, and — when we can tell for sure — how much more they need
 *     - an "Add money" link to the wallet whenever the balance is short
 *     - the reason a purchase failed, in plain language
 *
 *   The purchase itself is done by the parent (VideoDetails.handlePurchase) so the comments
 *   "Unlock" button and this box share one code path. The balance is only a hint: the server
 *   decides, so the Purchase button stays enabled (the viewer may have topped up in another tab).
 *
 *   A shortfall is only computed when the video's currency equals the wallet's currency; for
 *   any other currency the server converts the price, so we do not guess.
 */

import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { getWallet } from "../walletRequests";
import { formatMoney } from "../utils/purchaseHelpers";
import "./VideoPurchaseBox.css";

export default function VideoPurchaseBox({ video, isSeries, token, purchasing, error, onPurchase }) {
  const [wallet, setWallet] = useState(null); // { balance, currency } or null when unknown

  // Look up the balance once (and again after a failed purchase, since it may have changed).
  const refreshKey = error ? error.text : "";
  useEffect(() => {
    if (!token) return undefined;
    let cancelled = false;
    getWallet(token)
      .then((w) => {
        if (!cancelled && w) setWallet({ balance: Number(w.balance) || 0, currency: w.currency || "KES" });
      })
      .catch(() => {
        /* the balance is only a hint — stay quiet if it cannot be loaded */
      });
    return () => {
      cancelled = true;
    };
  }, [token, refreshKey]);

  const currency = video.currency || "USD";
  const price = Number(video.price) || 0;
  const sameCurrency = wallet && wallet.currency === currency;
  const shortfall = sameCurrency ? price - wallet.balance : 0;
  const knownShort = shortfall > 0;
  const showAddMoney = knownShort || (error && error.needsMoney);

  return (
    <div className="vpb">
      {wallet && (
        <p className="vpb-balance">
          Your wallet: <strong>{formatMoney(wallet.balance, wallet.currency)}</strong>
        </p>
      )}

      {knownShort && !error && (
        <p className="vpb-note" role="status">
          You need {formatMoney(shortfall, currency)} more to unlock this {isSeries ? "series" : "film"}.
        </p>
      )}

      {error && (
        <p className="vpb-error" role="alert">
          {error.text}
        </p>
      )}

      <button className="nd-po-btn" onClick={onPurchase} disabled={purchasing}>
        {purchasing ? "Processing..." : `Purchase — ${formatMoney(price, currency)}`}
      </button>

      {showAddMoney && (
        <Link to="/wallet" className="vpb-add">
          Add money to your wallet
        </Link>
      )}
    </div>
  );
}

// ═══ END OF FILE: frontend/src/components/VideoPurchaseBox.jsx ═══