/**
 * FILE: frontend/src/utils/purchaseHelpers.js
 * Purpose: Small pure helpers for buying a video with the wallet: money formatting and
 *   turning a purchase error from the server into plain-language help.
 *
 *   explainPurchaseError(err) -> { text, needsMoney, alreadyOwned }
 *     needsMoney   true  -> the viewer should be offered an "Add money" link
 *     alreadyOwned true  -> the server says they already own it, so access can simply be granted
 *
 *   The amounts in an INSUFFICIENT_BALANCE answer are in the WALLET currency (KES in the
 *   recommended setup, see WALLET_CURRENCY in the backend), not necessarily the video's.
 */

const WALLET_CURRENCY = "KES";

export const formatMoney = (amount, currency = WALLET_CURRENCY) =>
  `${currency} ${Number(amount || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

export const explainPurchaseError = (err) => {
  const d = (err && err.data) || {};

  switch (err && err.code) {
    case "INSUFFICIENT_BALANCE": {
      const need = Number(d.required) - Number(d.balance);
      return {
        text: Number.isFinite(need) && need > 0
          ? `Not enough balance. You need ${formatMoney(need)} more.`
          : "Not enough balance in your wallet.",
        needsMoney: true,
      };
    }
    case "ALREADY_PURCHASED":
      return { text: "You already own this video.", alreadyOwned: true };
    case "OWN_VIDEO":
      return { text: "This is your own video, so there is nothing to buy." };
    case "FREE_VIDEO":
      return { text: "This video is free." };
    case "CURRENCY_UNSUPPORTED":
      return { text: "This video cannot be bought with your wallet right now." };
    case "CREATOR_UNAVAILABLE":
      return { text: "The creator of this video is unavailable right now." };
    case "INVALID_PURCHASE":
      return { text: "This video is not available to buy right now." };
    case "NETWORK":
    case "TIMEOUT":
      return { text: "We could not confirm your purchase. Please try again — you can never be charged twice for the same video." };
    case "SESSION_EXPIRED":
      return { text: err.message };
    default:
      return { text: (err && err.message) || "Purchase failed. Please try again." };
  }
};

// ═══ END OF FILE: frontend/src/utils/purchaseHelpers.js ═══