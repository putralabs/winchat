const BASE = process.env.API_URL || "http://127.0.0.1:8080/api/v1";
const WS_BASE = process.env.WS_URL || BASE.replace(/^http/, "ws").replace(/\/api\/v1\/?$/, "/api/v1/ws");
const suffix = String(Date.now()).slice(-8);
let failures = 0;

function ok(name, condition, extra) {
  if (condition) {
    console.log(`PASS ${name}`);
  } else {
    failures += 1;
    console.log(`FAIL ${name}`, extra ?? "");
  }
}

async function call(path, { method = "GET", token, body, raw } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body && !raw) headers["Content-Type"] = "application/json";
  const response = await fetch(BASE + path, {
    method,
    headers,
    body: raw ? body : body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!response.ok) {
    const error = new Error(`${method} ${path} -> ${response.status}`);
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}

function auth(token) {
  return { token };
}

function registerBody(name) {
  return {
    email: `${name}.${suffix}@example.com`,
    username: `${name}${suffix}`,
    password: "ValidPassword123!",
    display_name: name[0].toUpperCase() + name.slice(1),
  };
}

function waitSocket(socket, event, timeout = 5000, predicate = null) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout waiting for ${event}`)), timeout);
    const handler = (message) => {
      try {
        const data = JSON.parse(String(message.data));
        if (data.event === event && (!predicate || predicate(data))) {
          clearTimeout(timer);
          socket.removeEventListener("message", handler);
          resolve(data);
        }
      } catch {
        // Ignore non-JSON frames.
      }
    };
    socket.addEventListener("message", handler);
  });
}

function expectNoSocket(socket, event, timeout = 700, predicate = null) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      socket.removeEventListener("message", handler);
      resolve(true);
    }, timeout);
    const handler = (message) => {
      try {
        const data = JSON.parse(String(message.data));
        if (data.event === event && (!predicate || predicate(data))) {
          clearTimeout(timer);
          socket.removeEventListener("message", handler);
          resolve(false);
        }
      } catch {
        // Ignore non-JSON frames.
      }
    };
    socket.addEventListener("message", handler);
  });
}

function openSocket(url) {
  const socket = new WebSocket(url);
  const opened = new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  return { socket, opened };
}

(async () => {
  const health = await call("/health");
  ok("health", health.status === "ok", health);

  const alex = await call("/auth/register", { method: "POST", body: registerBody("alex") });
  const maya = await call("/auth/register", { method: "POST", body: registerBody("maya") });
  const theo = await call("/auth/register", { method: "POST", body: registerBody("theo") });
  ok("register returns tokens", Boolean(alex.access_token && maya.access_token && theo.access_token));
  ok("register exposes dev token", Boolean(alex.dev_verification_token));

  for (const account of [alex, maya, theo]) {
    await call("/auth/verify-email", { method: "POST", body: { token: account.dev_verification_token } });
  }
  const me = await call("/users/me", auth(alex.access_token));
  ok("me returns profile", me.username === alex.user.username, me);
  ok("email verified", me.email_verified === true, me.email_verified);

  const login = await call("/auth/login", {
    method: "POST",
    body: { identifier: alex.user.email, password: "ValidPassword123!", device_name: "e2e" },
  });
  ok("login works", Boolean(login.access_token));

  const direct = await call("/conversations", {
    method: "POST",
    token: alex.access_token,
    body: { type: "direct", member_ids: [maya.user.id] },
  });
  ok("create direct", direct.type === "direct" && direct.members.length === 2, direct);

  const group = await call("/conversations", {
    method: "POST",
    token: alex.access_token,
    body: { type: "group", name: "E2E crew", description: "Validation group", member_ids: [maya.user.id] },
  });
  ok("create group", group.type === "group" && group.members.length === 2, group);

  const conversations = await call("/conversations", auth(alex.access_token));
  ok("list conversations", conversations.length >= 2, conversations.length);

  const message = await call(`/conversations/${direct.id}/messages`, {
    method: "POST",
    token: alex.access_token,
    body: { content: "Hello from the e2e validation @maya" },
  });
  ok("send message", message.sequence_number >= 1, message);
  ok("message sender populated", message.sender?.username === alex.user.username, message.sender);

  const reply = await call(`/conversations/${direct.id}/messages`, {
    method: "POST",
    token: maya.access_token,
    body: { content: "Reply from Maya", reply_to_message_id: message.id },
  });
  ok("reply message", reply.reply_preview?.id === message.id, reply.reply_preview);

  const edited = await call(`/messages/${message.id}`, {
    method: "PATCH",
    token: alex.access_token,
    body: { content: "Hello edited" },
  });
  ok("edit message", edited.content === "Hello edited" && Boolean(edited.edited_at), edited);

  const reacted = await call(`/messages/${reply.id}/reactions`, {
    method: "POST",
    token: alex.access_token,
    body: { emoji: "thumbsup" },
  });
  ok(
    "reaction toggled",
    reacted.reactions?.some((item) => item.emoji === "thumbsup" && item.reacted_by_me),
    reacted,
  );

  const messages = await call(`/conversations/${direct.id}/messages?limit=10`, auth(maya.access_token));
  ok("list messages", messages.some((item) => item.id === reply.id), messages.length);
  const mayaReaction = messages.find((item) => item.id === reply.id)?.reactions?.find(
    (item) => item.emoji === "thumbsup",
  );
  ok(
    "reaction state is per viewer",
    Boolean(mayaReaction && mayaReaction.reacted_by_me === false && mayaReaction.users.includes(alex.user.id)),
    mayaReaction,
  );
  const reactionOff = await call(`/messages/${reply.id}/reactions`, {
    method: "POST",
    token: alex.access_token,
    body: { emoji: "thumbsup" },
  });
  ok(
    "reaction toggles off",
    !reactionOff.reactions?.some(
      (item) => item.emoji === "thumbsup" && item.users.includes(alex.user.id),
    ),
    reactionOff,
  );

  await call(`/conversations/${direct.id}/read`, {
    method: "POST",
    token: maya.access_token,
    body: { sequence: reply.sequence_number },
  });
  const listAfterRead = await call("/conversations", auth(maya.access_token));
  const mayaDirect = listAfterRead.find((item) => item.id === direct.id);
  ok("mark read clears unread", mayaDirect.unread_count === 0, mayaDirect);

  const pinned = await call(`/messages/${message.id}/pin`, {
    method: "POST",
    token: alex.access_token,
    body: { pinned: true },
  });
  ok("pin message", pinned.pinned === true, pinned);
  const pinnedList = await call(`/conversations/${direct.id}/pinned`, auth(alex.access_token));
  ok("pinned list", pinnedList.some((item) => item.id === message.id), pinnedList.length);

  const threadReply = await call(`/conversations/${direct.id}/messages`, {
    method: "POST",
    token: maya.access_token,
    body: { content: "Thread reply", thread_root_id: message.id },
  });
  const thread = await call(`/messages/${message.id}/thread`, auth(alex.access_token));
  ok("thread list", thread.some((item) => item.id === threadReply.id), thread.length);

  const burst = await Promise.all(
    Array.from({ length: 8 }, (_, index) =>
      call(`/conversations/${direct.id}/messages`, {
        method: "POST",
        token: maya.access_token,
        body: { content: `Burst message ${index}` },
      }),
    ),
  );
  const sequences = burst.map((item) => item.sequence_number);
  ok(
    "concurrent sends get unique sequences",
    new Set(sequences).size === sequences.length && sequences.every((value) => value > 0),
    sequences,
  );

  const uploadForm = new FormData();
  uploadForm.append("file", new Blob(["hello attachment"], { type: "text/plain" }), "hello.txt");
  const uploadResponse = await fetch(`${BASE}/attachments/upload`, {
    method: "POST",
    headers: { Authorization: `Bearer ${alex.access_token}` },
    body: uploadForm,
  });
  const upload = await uploadResponse.json();
  ok("upload attachment", uploadResponse.ok && Boolean(upload.id), upload);

  const withAttachment = await call(`/conversations/${direct.id}/messages`, {
    method: "POST",
    token: alex.access_token,
    body: { content: "File attached", attachment_ids: [upload.id] },
  });
  ok("send attachment message", withAttachment.attachments?.length === 1, withAttachment.attachments);

  const media = await call(`/conversations/${direct.id}/media`, auth(alex.access_token));
  ok("conversation media", media.some((item) => item.id === upload.id), media.length);

  const download = await fetch(`${BASE}/attachments/${upload.id}`, {
    headers: { Authorization: `Bearer ${maya.access_token}` },
  });
  const downloadText = await download.text();
  ok("download attachment", download.ok && downloadText === "hello attachment", download.status);

  const userSearch = await call(`/users/search?q=${encodeURIComponent(maya.user.username)}&limit=5`, auth(alex.access_token));
  ok("user search", userSearch.some((item) => item.id === maya.user.id), userSearch.length);
  const messageSearch = await call("/search/messages?q=edited&limit=5", auth(alex.access_token));
  ok("message search", messageSearch.some((item) => item.id === message.id), messageSearch.length);

  const linkMessage = await call(`/conversations/${direct.id}/messages`, {
    method: "POST",
    token: alex.access_token,
    body: { content: "Read https://example.com/e2e", message_type: "link" },
  });
  const linkTypeSearch = await call("/search/messages?message_type=link&limit=10", auth(alex.access_token));
  ok(
    "filter message type without a keyword",
    linkTypeSearch.some((item) => item.id === linkMessage.id),
    linkTypeSearch.length,
  );
  const linkSearch = await call("/search/messages?has_link=true&limit=10", auth(alex.access_token));
  ok(
    "filter shared links without a keyword",
    linkSearch.some((item) => item.id === linkMessage.id),
    linkSearch.length,
  );

  const notifications = await call("/notifications?limit=20", auth(maya.access_token));
  ok("notifications include mention/reply", notifications.items.length > 0, notifications.unread_count);

  const sessions = await call("/users/me/sessions", auth(alex.access_token));
  ok("list sessions", sessions.length >= 1, sessions.length);

  const { socket, opened } = openSocket(`${WS_BASE}?token=${encodeURIComponent(maya.access_token)}`);
  await opened;
  const ready = await waitSocket(socket, "ready");
  ok("ws ready", ready.data.user_id === maya.user.id, ready);

  const notificationNew = waitSocket(
    socket,
    "notification.new",
    5000,
    (data) => data.data?.user_id === maya.user.id,
  );
  await call(`/conversations/${direct.id}/messages`, {
    method: "POST",
    token: alex.access_token,
    body: { content: "Notification push test" },
  });
  await notificationNew;
  ok("notification.new is delivered to the recipient", true);

  const theoPresence = waitSocket(
    socket,
    "presence.updated",
    5000,
    (data) => data.data?.user_id === theo.user.id && data.data?.presence === "online",
  );
  const theoConnection = openSocket(`${WS_BASE}?token=${encodeURIComponent(theo.access_token)}`);
  await theoConnection.opened;
  await waitSocket(theoConnection.socket, "ready");
  await theoPresence;
  ok("presence connects propagate to peers", true);

  const inviteNotification = waitSocket(
    theoConnection.socket,
    "notification.new",
    5000,
    (data) => data.data?.user_id === theo.user.id && data.data?.conversation_id === group.id,
  );
  const membershipGranted = waitSocket(
    theoConnection.socket,
    "conversation.updated",
    5000,
    (data) => data.data?.conversation_id === group.id && data.data?.action === "members_added",
  );
  await call(`/conversations/${group.id}/members`, {
    method: "POST",
    token: alex.access_token,
    body: { user_ids: [theo.user.id] },
  });
  await inviteNotification;
  ok("group invitations are pushed to the new member", true);
  await membershipGranted;
  ok("new members receive conversation events on an open socket", true);
  const memberNotifications = await call("/notifications?limit=20", auth(maya.access_token));
  ok(
    "new member notification",
    memberNotifications.items.some(
      (item) =>
        item.type === "new_member" &&
        item.conversation_id === group.id &&
        item.actor?.id === theo.user.id,
    ),
    memberNotifications.items.slice(0, 3),
  );

  const membershipRemoved = waitSocket(
    theoConnection.socket,
    "conversation.updated",
    5000,
    (data) => data.data?.conversation_id === group.id && data.data?.action === "member_removed",
  );
  await call(`/conversations/${group.id}/members/${theo.user.id}`, {
    method: "DELETE",
    token: alex.access_token,
  });
  await membershipRemoved;
  await new Promise((resolve) => setTimeout(resolve, 150));
  const quiet = expectNoSocket(
    theoConnection.socket,
    "message.new",
    700,
    (data) => data.data?.conversation_id === group.id,
  );
  await call(`/conversations/${group.id}/messages`, {
    method: "POST",
    token: alex.access_token,
    body: { content: "Removed members must not receive this" },
  });
  ok("removed members stop receiving group events", await quiet);

  const theoOffline = waitSocket(
    socket,
    "presence.updated",
    5000,
    (data) => data.data?.user_id === theo.user.id && data.data?.presence === "offline",
  );
  theoConnection.socket.close();
  await theoOffline;
  ok("presence disconnects propagate to peers", true);

  const versionErrorPromise = waitSocket(socket, "error");
  socket.send(JSON.stringify({ event: "ping", data: {} }));
  const versionError = await versionErrorPromise;
  ok("ws requires client protocol version", versionError.data?.code === "unsupported_version", versionError);

  const incomingPromise = waitSocket(socket, "message.new");
  socket.send(
    JSON.stringify({
      event: "message.send",
      version: 1,
      data: { conversation_id: direct.id, content: "Realtime hello" },
    }),
  );
  const incoming = await incomingPromise;
  ok("ws message broadcast", incoming.data?.content === "Realtime hello", incoming.data);

  socket.send(
    JSON.stringify({ event: "typing.start", version: 1, data: { conversation_id: direct.id } }),
  );
  const typing = await waitSocket(socket, "typing.updated");
  ok("ws typing broadcast", typing.data?.typing === true, typing.data);
  socket.close();

  const beforeSync = await call(`/conversations/${direct.id}/messages?limit=1`, auth(maya.access_token));
  const cursor = beforeSync.at(-1)?.sequence_number ?? 0;
  const missedOne = await call(`/conversations/${direct.id}/messages`, {
    method: "POST",
    token: alex.access_token,
    body: { content: "Missed sync one" },
  });
  const missedTwo = await call(`/conversations/${direct.id}/messages`, {
    method: "POST",
    token: alex.access_token,
    body: { content: "Missed sync two" },
  });
  const syncConnection = openSocket(`${WS_BASE}?token=${encodeURIComponent(maya.access_token)}`);
  await syncConnection.opened;
  await waitSocket(syncConnection.socket, "ready");
  const syncPromise = waitSocket(syncConnection.socket, "sync.result");
  syncConnection.socket.send(
    JSON.stringify({
      event: "sync",
      version: 1,
      data: { cursors: [{ conversation_id: direct.id, last_sequence: cursor }] },
    }),
  );
  const syncResult = await syncPromise;
  const syncedConversation = syncResult.data?.conversations?.find((item) => item.conversation_id === direct.id);
  const syncedMessages = syncedConversation?.messages ?? [];
  ok(
    "ws sync returns missed messages after cursor",
    syncedMessages.some((item) => item.id === missedOne.id) &&
      syncedMessages.some((item) => item.id === missedTwo.id) &&
      syncedMessages.every((item, index) => index === 0 || syncedMessages[index - 1].sequence_number < item.sequence_number) &&
      syncedConversation?.latest_sequence >= missedTwo.sequence_number,
    syncedConversation,
  );
  syncConnection.socket.close();

  const refreshed = await call("/auth/refresh", {
    method: "POST",
    body: { refresh_token: alex.refresh_token, device_name: "e2e-refresh" },
  });
  ok("refresh session", Boolean(refreshed.access_token && refreshed.refresh_token));
  const refreshedMe = await call("/users/me", auth(refreshed.access_token));
  ok("refreshed token works", refreshedMe.id === alex.user.id);

  const block = await call(`/users/${maya.user.id}/block`, { method: "POST", token: refreshed.access_token });
  ok("block user", block.blocked === true, block);
  const blocks = await call("/users/me/blocks", auth(refreshed.access_token));
  ok("list blocks", blocks.some((item) => item.blocked_user_id === maya.user.id), blocks.length);
  await call(`/users/${maya.user.id}/block`, { method: "DELETE", token: refreshed.access_token });

  console.log(JSON.stringify({ suffix, alex: alex.user.id, maya: maya.user.id, direct: direct.id }));
  console.log(failures === 0 ? "ALL PASS" : `${failures} FAILURES`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((error) => {
  console.error("ERROR", error.message, error.data ?? "");
  process.exit(1);
});
