/**
 * File: frontend/src/components/VideoComments.jsx
 * Purpose: Threaded comments with reply, like and delete.
 */

import { useEffect, useState } from "react";
import { addComment, deleteComment, getVideoComments, likeComment } from "../requests";

function Box({ label, onSend }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    if (!text.trim() || busy) return;
    setBusy(true);
    if (await onSend(text.trim())) setText("");
    setBusy(false);
  };
  return (
    <form className="vd-row" onSubmit={submit}>
      <input value={text} onChange={(e) => setText(e.target.value)} placeholder={label} aria-label={label} maxLength={1000} />
      <button type="submit" disabled={busy}>Post</button>
    </form>
  );
}

function Comment({ comment, actions, token, userId, creatorId }) {
  const [replying, setReplying] = useState(false);
  const author = comment.user || {};
  const mine = userId && (String(author._id) === userId || creatorId === userId);

  return (
    <li>
      <strong>{author.username || author.firstName || "User"}</strong>
      <p>{comment.content}</p>
      {token && (
        <div className="vd-row">
          <button type="button" onClick={() => actions.like(comment._id)}>👍 {comment.likeCount ?? comment.likes?.length ?? 0}</button>
          <button type="button" onClick={() => setReplying((r) => !r)}>Reply</button>
          {mine && <button type="button" onClick={() => actions.remove(comment._id)}>Delete</button>}
        </div>
      )}
      {replying && <Box label="Write a reply" onSend={(text) => actions.post(text, comment._id, author._id)} />}
      {comment.replies?.length > 0 && (
        <ul>
          {comment.replies.map((r) => (
            <Comment key={r._id} comment={r} actions={actions} token={token} userId={userId} creatorId={creatorId} />
          ))}
        </ul>
      )}
    </li>
  );
}

export default function VideoComments({ videoId, token, userId, creatorId }) {
  const [comments, setComments] = useState([]);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let active = true;
    getVideoComments(videoId).then((list) => active && setComments(list));
    return () => {
      active = false;
    };
  }, [videoId, version]);

  const run = async (work) => {
    try {
      await work();
      setError("");
      setVersion((v) => v + 1);
      return true;
    } catch (err) {
      setError(err.message || "Could not update comments.");
      return false;
    }
  };

  const actions = {
    post: (text, parentId = null, replyTo = null) => run(() => addComment(token, videoId, text, parentId, replyTo)),
    like: (commentId) => run(() => likeComment(token, commentId)),
    remove: (commentId) => window.confirm("Delete this comment?") && run(() => deleteComment(token, commentId)),
  };

  return (
    <section className="vd-comments">
      <h2>Comments</h2>
      {token && <Box label="Add a comment" onSend={(text) => actions.post(text)} />}
      {error && <p className="vd-notice" role="alert">{error}</p>}
      {comments.length === 0 && <p className="vd-muted">No comments yet.</p>}
      <ul>
        {comments.map((c) => (
          <Comment key={c._id} comment={c} actions={actions} token={token} userId={userId} creatorId={creatorId} />
        ))}
      </ul>
    </section>
  );
}

// ═══ END OF FILE: frontend/src/components/VideoComments.jsx ═══