/**
 * File: frontend/src/pages/Messages.jsx
 * Purpose: Direct messages: conversation list, user search and live chat with
 *   typing, emoji, edit and delete. Opens on the NEWEST messages.
 */

import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useAppContext } from "../context/AppContext";
import { useMessages } from "../context/MessageContext";
import "./Messages.css";

const EmojiPicker = lazy(() => import("emoji-picker-react"));
const EDIT_WINDOW_MS = 10 * 60 * 1000;

const nameOf = (u) => u?.displayName || u?.username || "Unknown";
const timeOf = (date) => new Date(date).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const merge = (list, more) => [...new Map([...list, ...more].map((m) => [m._id, m])).values()]
  .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

function Thread({ id, myId }) {
  const { connected, fetchConversations, getConversation, sendMessage, markAsRead, editMessage, deleteMessage, sendTyping, onSocketEvent } = useMessages();
  const [other, setOther] = useState(null);
  const [messages, setMessages] = useState([]);
  const [oldestPage, setOldestPage] = useState(1);
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState(null); // message id
  const [typing, setTyping] = useState(false);
  const [sending, setSending] = useState(false);
  const [emoji, setEmoji] = useState(false);
  const [status, setStatus] = useState("Loading…");
  const [now, setNow] = useState(() => Date.now());
  const end = useRef(null);
  const typingTimer = useRef(null);

  // Pages run oldest to newest, so start from the last one.
  useEffect(() => {
    let active = true;
    const load = async () => {
      const first = await getConversation(id, 1);
      if (!first) return active && setStatus("Could not open this conversation.");
      const pages = first.pagination?.pages || 1;
      let list = first.messages;
      let oldest = 1;
      if (pages > 1) {
        const [previous, last] = await Promise.all([getConversation(id, pages - 1), getConversation(id, pages)]);
        list = merge(previous?.messages || [], last?.messages || []);
        oldest = pages - 1;
      }
      if (!active) return;
      setOther(first.conversation?.otherParticipant);
      setMessages((current) => merge(current, list));
      setOldestPage(oldest);
      setStatus("");
      markAsRead(id);
    };
    load();
    return () => {
      active = false;
    };
  }, [id, connected, getConversation, markAsRead]);

  useEffect(() => {
    const offs = [
      onSocketEvent("new-message", ({ message, conversationId }) => {
        if (conversationId !== id) return;
        setMessages((list) => merge(list, [message]));
        setTyping(false);
        markAsRead(id);
      }),
      onSocketEvent("typing", (e) => e.conversationId === id && setTyping(e.isTyping)),
      onSocketEvent("message-edited", ({ messageId, content }) =>
        setMessages((list) => list.map((m) => (m._id === messageId ? { ...m, content, isEdited: true } : m)))),
      onSocketEvent("message-deleted", ({ messageId, scope }) =>
        setMessages((list) =>
          scope === "me" ? list.filter((m) => m._id !== messageId) : list.map((m) => (m._id === messageId ? { ...m, isDeleted: true, content: "" } : m)))),
    ];
    return () => offs.forEach((off) => off());
  }, [id, connected, onSocketEvent, markAsRead]);

  const newestId = messages[messages.length - 1]?._id;
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [newestId]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => () => clearTimeout(typingTimer.current), []);

  const loadEarlier = async () => {
    const data = await getConversation(id, oldestPage - 1);
    if (!data) return setStatus("Could not load earlier messages.");
    setMessages((list) => merge(data.messages, list));
    setOldestPage(oldestPage - 1);
  };

  const type = (value) => {
    setDraft(value);
    sendTyping(id, true);
    clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(() => sendTyping(id, false), 1500);
  };

  const stopEditing = () => {
    setEditing(null);
    setDraft("");
  };

  const submit = async (e) => {
    e.preventDefault();
    const content = draft.trim();
    if (!content || sending) return;
    setSending(true);
    setStatus("");
    if (editing) {
      const result = await editMessage(editing, content);
      if (result?.error) setStatus(result.error);
      else {
        setMessages((list) => list.map((m) => (m._id === editing ? { ...m, content, isEdited: true } : m)));
        stopEditing();
      }
    } else {
      const saved = await sendMessage(id, content);
      if (saved) {
        setMessages((list) => merge(list, [saved]));
        setDraft("");
        setEmoji(false);
        fetchConversations();
      } else setStatus("Message not sent. Your text is still here.");
    }
    setSending(false);
  };

  const remove = async (message, scope) => {
    if (!window.confirm(scope === "everyone" ? "Delete for everyone?" : "Delete for you?")) return;
    const result = await deleteMessage(message._id, scope);
    if (!result?.success) return setStatus(result?.message || "Could not delete the message.");
    setMessages((list) =>
      scope === "me" ? list.filter((m) => m._id !== message._id) : list.map((m) => (m._id === message._id ? { ...m, isDeleted: true, content: "" } : m)));
  };

  return (
    <section className="ms-thread">
      <header>
        <Link to="/messages" className="ms-back">←</Link>
        {other && <Link to={`/profile/${other._id}`}><strong>{nameOf(other)}</strong></Link>}
      </header>
      <div className="ms-feed">
        {oldestPage > 1 && <button type="button" onClick={loadEarlier}>Load earlier</button>}
        {messages.map((m) => {
          const mine = String(m.senderId) === myId;
          const recent = now - new Date(m.createdAt) <= EDIT_WINDOW_MS;
          return (
            <div key={m._id} className={`ms-msg ${mine ? "mine" : ""}`}>
              <p>{m.isDeleted ? <em>This message was deleted</em> : m.content}</p>
              <small>
                {timeOf(m.createdAt)}{m.isEdited ? " · edited" : ""}
                {!m.isDeleted && (
                  <>
                    {mine && recent && <button type="button" onClick={() => { setEditing(m._id); setDraft(m.content); }}>Edit</button>}
                    <button type="button" onClick={() => remove(m, "me")}>Delete</button>
                    {mine && recent && <button type="button" onClick={() => remove(m, "everyone")}>Unsend</button>}
                  </>
                )}
              </small>
            </div>
          );
        })}
        <div ref={end} />
      </div>
      <p className="ms-status" role="status">{status || (typing ? `${nameOf(other)} is typing…` : "")}</p>
      {emoji && (
        <Suspense fallback={null}>
          <EmojiPicker theme="dark" width="100%" height={300} emojiStyle="native" onEmojiClick={(e) => type(draft + e.emoji)} />
        </Suspense>
      )}
      <form onSubmit={submit}>
        <button type="button" onClick={() => setEmoji((v) => !v)} aria-label="Emoji">🙂</button>
        <textarea rows="1" value={draft} placeholder="Write a message" aria-label="Message" onChange={(e) => type(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && !e.shiftKey && submit(e)} />
        {editing && <button type="button" onClick={stopEditing}>Cancel</button>}
        <button type="submit" className="ms-gold" disabled={sending || !draft.trim()}>{editing ? "Save" : "Send"}</button>
      </form>
    </section>
  );
}

export default function Messages() {
  const { conversationId } = useParams();
  const [params] = useSearchParams();
  const target = params.get("user");
  const navigate = useNavigate();
  const { user } = useAppContext();
  const { connected, conversations, fetchConversations, startConversation, searchUsers } = useMessages();
  const myId = String(user?._id || user?.id || "");
  const [query, setQuery] = useState("");
  const [found, setFound] = useState([]);
  const [error, setError] = useState("");

  useEffect(() => {
    fetchConversations();
  }, [fetchConversations, connected]);

  const open = useCallback(async (userId) => {
    const conversation = await startConversation(userId);
    if (!conversation) return setError("You cannot message this user.");
    setError("");
    setQuery("");
    navigate(`/messages/${conversation._id}`, { replace: true });
  }, [startConversation, navigate]);

  // Links such as /messages?user=<id> from a profile.
  useEffect(() => {
    if (!target) return undefined;
    const timer = setTimeout(() => open(target), 0);
    return () => clearTimeout(timer);
  }, [target, open]);

  useEffect(() => {
    let active = true;
    const timer = setTimeout(async () => {
      const list = query.trim().length >= 2 ? await searchUsers(query.trim()) : [];
      if (active) setFound(list);
    }, 300);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query, searchUsers]);

  return (
    <main className={`ms ${conversationId ? "ms-open" : ""}`}>
      <aside>
        <h1>Messages</h1>
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find people" aria-label="Find people" />
        {error && <p className="ms-status" role="alert">{error}</p>}
        {found.map((u) => (
          <button type="button" key={u._id} className="ms-row" onClick={() => open(u._id)}>
            {u.username || u.firstName}
          </button>
        ))}
        {conversations.length === 0 && <p className="ms-status">No conversations yet.</p>}
        {conversations.map((c) => {
          const unread = c.participants?.find((p) => String(p.participantId) === myId)?.unreadCount || 0;
          return (
            <Link key={c._id} to={`/messages/${c._id}`} className={`ms-row ${c._id === conversationId ? "on" : ""}`}>
              <span>
                <strong>{nameOf(c.otherParticipant)}</strong>
                <small>{c.lastMessage?.content || "No messages yet"}</small>
              </span>
              {unread > 0 && <em>{unread}</em>}
            </Link>
          );
        })}
      </aside>
      {conversationId ? <Thread key={conversationId} id={conversationId} myId={myId} /> : <p className="ms-empty">Choose a conversation.</p>}
    </main>
  );
}

// ═══ END OF FILE: frontend/src/pages/Messages.jsx ═══