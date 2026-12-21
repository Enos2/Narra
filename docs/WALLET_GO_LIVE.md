<!-- File: docs/WALLET_GO_LIVE.md
     Purpose: Step-by-step runbook for launching the Narra wallet (M-Pesa top-ups, buying
     videos, creator withdrawals): what to set, how to test it in Safaricom's sandbox, the
     launch checklist, daily routines, emergency switches and troubleshooting. -->

# Narra wallet — go-live runbook

## What you are launching
- **Top-up:** a viewer adds money with an M-Pesa prompt (STK push). It lands in their wallet.
- **Buy:** a viewer pays for a video from the wallet. The creator gets 80% (change with `PLATFORM_FEE_PERCENT`).
- **Withdraw:** a creator cashes out **earned** money to M-Pesa (B2C). Top-ups can never be withdrawn.
  A creator's first withdrawal, a large one, or one to a never-paid number waits for an admin.

## 1. What you need from Safaricom (Daraja)
Confirm the exact steps on the Daraja / M-Pesa portal; they change.
- **Top-ups:** consumer key + secret, shortcode, Lipa na M-Pesa passkey.
- **Withdrawals:** B2C enabled on your paybill, the B2C shortcode, an API operator (initiator) name + password, and Safaricom's public certificate (sandbox and production use **different** certificates).
- The B2C paybill must **hold money** — payouts are paid from it, not from customers' top-ups. Plan how you fund it.
- Safaricom's current callback IP list (optional second layer, `MPESA_CALLBACK_IPS`).

## 2. Environment variables (Render → Environment)
```bash
NODE_ENV=production
API_PUBLIC_URL=https://YOUR-API.onrender.com      # must be https and reachable by Safaricom
FRONTEND_URL=https://YOUR-FRONTEND                # CORS + links

WALLET_CURRENCY=KES                               # required for withdrawals
FX_RATES={"USD":129}                              # only if videos are priced in USD; choose YOUR rate
PLATFORM_FEE_PERCENT=20

MPESA_ENV=sandbox                                 # "production" only at launch
MPESA_CONSUMER_KEY=
MPESA_CONSUMER_SECRET=
MPESA_SHORTCODE=
MPESA_PASSKEY=
MPESA_CALLBACK_SECRET=                            # node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
MPESA_CALLBACK_IPS=                               # optional

WITHDRAWALS_ENABLED=true
MPESA_B2C_SHORTCODE=
MPESA_INITIATOR_NAME=
MPESA_INITIATOR_PASSWORD=
MPESA_B2C_CERT=                                   # PEM text with \n for line breaks, OR set MPESA_B2C_CERT_PATH
```
Withdrawal rules (defaults shown in `backend/.env.example`): `WITHDRAW_MIN`, `WITHDRAW_MAX`, `WITHDRAW_DAILY_MAX`,
`WITHDRAW_DAILY_COUNT`, `WITHDRAW_FEE`, `WITHDRAW_REVIEW_THRESHOLD`, `WITHDRAW_SUPERADMIN_THRESHOLD`,
`WITHDRAW_REVIEW_FIRST`, `WITHDRAW_REVIEW_NEW_PHONE`, `WITHDRAW_PASSWORD_COOLDOWN_HOURS`.
For sandbox testing use small numbers, e.g. `WITHDRAW_MIN=10`, `WITHDRAW_REVIEW_THRESHOLD=500`.

## 3. Run the preflight
From the backend folder, with the same environment as the server:
```bash
node scripts/walletPreflight.js --create-indexes     # first time: also builds the unique indexes
node scripts/walletPreflight.js --online             # after deploying: Safaricom sign-in, callback URLs, CORS
```
Fix every ❌. Read every ⚠️. It never prints a secret and changes no money record.

## 4. Sandbox test (do all of it before production)
Use 3 accounts: a **creator** (with an M-Pesa number on the profile), a **buyer**, and a **platform admin**.
1. **Top-up:** buyer → Wallet → Add money (e.g. 100) → enter the PIN on the test phone → balance becomes 100.
   Also try cancelling the prompt (should say "cancelled") and refreshing the page while waiting (it resumes).
2. **Buy:** creator uploads a paid video priced in KES and releases it. Buyer watches the preview → "Purchase".
   Buyer's balance drops by the price; creator's wallet rises by 80%. Try buying again (you own it) and buying with too little money (shows "You need KES … more" + Add money).
3. **First withdrawal:** creator → Wallet → Withdraw → review → password → "waiting for approval".
   The admin gets a notification and sees it in **Admin → Withdrawals → Needs approval**.
4. **Approve:** the payout is sent; Safaricom's result callback makes it **Sent** with a receipt; the creator is notified.
5. **Decline path:** make another request, decline it with a note → the money returns to the creator's wallet; the note is not shown to the creator.
6. **New number:** change the profile number, withdraw again → it waits for approval and the admin sees "Last paid to" the old number.
7. Check **Audit Logs** shows approve / reject entries.

## 5. Launch checklist
- [ ] Preflight: no ❌, and `--online` is green (Safaricom sign-in, 3 callback URLs, CORS)
- [ ] `MPESA_ENV=production` and the **production** certificate and credentials
- [ ] `WALLET_CURRENCY=KES`; `FX_RATES` covers every currency your paid videos use
- [ ] MongoDB is a replica set (Atlas) so purchases and payouts are all-or-nothing
- [ ] At least one platform admin and one super admin exist and can sign in
- [ ] The B2C paybill is funded, and you know who tops it up
- [ ] `WITHDRAW_REVIEW_FIRST` and `WITHDRAW_REVIEW_NEW_PHONE` are left **on** (default)
- [ ] You rehearsed the emergency switch (section 7)

## 6. Daily routine
- **Admin → Withdrawals → Flagged:** anything here needs a human. Search the reference in the M-Pesa portal, then (super admin) settle it as **sent** (with the receipt) or **not sent** (refunds the creator). Never edit balances in the database by hand.
- **Needs approval:** clear it daily; creators wait on it.
- **Sending:** should empty within minutes. Anything older than ~30 minutes becomes Flagged by itself.
- **Float:** keep the B2C paybill funded — an empty float makes payouts fail (the creator is refunded automatically, but cannot cash out).
- **Weekly:** compare completed withdrawals with the Safaricom statement.

## 7. Emergency switches
| Need | Do |
|---|---|
| Stop all new payouts now | Set `WITHDRAWALS_ENABLED=false` and redeploy. Requests already approved and waiting are not sent; flagged ones stay in the queue. |
| Stop top-ups | Remove `MPESA_PASSKEY` and redeploy (the card then says adding money is unavailable). |
| Rotate `MPESA_CALLBACK_SECRET` | Only when **Sending** is empty (in-flight payouts use the old secret and would become Flagged). Change it, redeploy, run `--online`. |
| A payout is Flagged | Settle it as in section 6. Do not refund or re-send manually. |

## 8. Troubleshooting
| Symptom | Likely cause | Fix |
|---|---|---|
| Prompt arrives, balance never updates | callback URL/secret wrong | `--online`: the 3 callback lines must be ✅; check `API_PUBLIC_URL` |
| "Adding money is not available" | M-Pesa top-up variables incomplete | preflight shows which |
| Withdraw card says unavailable | `WALLET_CURRENCY≠KES`, B2C settings or certificate incomplete | preflight; startup log line "Withdrawals: DISABLED (…)" |
| A paid video cannot be bought | priced in a currency with no `FX_RATES` | preflight "Paid videos" |
| Every payout ends Flagged "no result received" | Safaricom's result callback does not match the accepted payout (e.g. a different `ConversationID`) or cannot reach the server | check server logs for "conversationId mismatch"; confirm callback reachability; tell the developer — the check can be relaxed |
| Browser blocks withdrawals | old `server.js` (CORS) | deploy latest; `--online` CORS line |
| "Too many failed withdrawal attempts" | wrong password 6× in 30 min | wait 30 minutes |

## 9. Not yet verified (be honest with yourself)
- The request/response formats for STK push and B2C follow the Daraja documentation but were tested against a **simulated** Safaricom, not the real sandbox — step 4 is the real proof.
- Screens were tested in a simulated browser, not visually in a real one.