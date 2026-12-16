const BASE = process.env.API_URL || "http://127.0.0.1:8080/api/v1";
const WS_BASE = process.env.WS_URL || BASE.replace(/^http/, "ws").replace(/\/api\/v1\/?$/, "/api/v1/ws");
const suffix = String(Date.now()).slice(-8);
let failures = 0;
let checks = 0;

function ok(name, condition, extra) {
  checks += 1;
  if (condition) {
    console.log(`PASS ${name}`);
  } else {
    failures += 1;
    console.log(`FAIL ${name}`, extra ?? "");
  }
}

async function request(path, { method = "GET", token, body, raw, headers: extraHeaders } = {}) {
  const headers = { ...(extraHeaders || {}) };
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
  return { status: response.status, data, text, headers: response.headers };
}

async function expectStatus(name, path, options, allowed) {
  const response = await request(path, options);
  const statuses = Array.isArray(allowed) ? allowed : [allowed];
  ok(name, statuses.includes(response.status), { status: response.status, data: response.data });
  return response;
}

async function call(path, options) {
  const response = await request(path, options);
  if (response.status < 200 || response.status >= 300) {
    const error = new Error(`${options?.method || "GET"} ${path} -> ${response.status}`);
    error.status = response.status;
    error.data = response.data;
    throw error;
  }
  return response.data;
}

function registerBody(name) {
  return {
    email: `${name}.${suffix}@security.example.com`,
    username: `${name}${suffix}`,
    password: "ValidPassword123!",
    display_name: name[0].toUpperCase() + name.slice(1),
  };
}

function waitSocketEvent(socket, event, timeout = 4000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout waiting for ${event}`)), timeout);
    const handler = (message) => {
      try {
        const data = JSON.parse(String(message.data));
        if (data.event === event) {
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

function waitSocketClose(socket, timeout = 4000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("socket stayed open after session revocation")), timeout);
    socket.addEventListener(
      "close",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}

function waitForSocketFailure(url, timeout = 4000) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let opened = false;
    const socket = new WebSocket(url);
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        socket.close();
      } catch {
        // Ignore close failures on an already closed socket.
      }
      if (error) reject(error);
      else resolve();
    };
    const timer = setTimeout(() => finish(new Error("websocket stayed open without valid authentication")), timeout);
    socket.addEventListener("open", () => {
      opened = true;
      finish(new Error("websocket upgraded without valid authentication"));
    });
    socket.addEventListener("error", () => finish());
    socket.addEventListener("close", () => {
      if (opened) finish(new Error("websocket upgraded without valid authentication"));
      else finish();
    });
  });
}

(async () => {
  const health = await request("/health");
  ok("health endpoint reachable", health.status === 200 && health.data?.status === "ok", health.data);

  const alex = await call("/auth/register", { method: "POST", body: registerBody("alex") });
  const maya = await call("/auth/register", { method: "POST", body: registerBody("maya") });
  const mallory = await call("/auth/register", { method: "POST", body: registerBody("mallory") });

  for (const account of [alex, maya, mallory]) {
    await call("/auth/verify-email", { method: "POST", body: { token: account.dev_verification_token } });
  }

  const direct = await call("/conversations", {
    method: "POST",
    token: alex.access_token,
    body: { type: "direct", member_ids: [maya.user.id] },
  });

  const group = await call("/conversations", {
    method: "POST",
    token: alex.access_token,
    body: { type: "group", name: "Security crew", member_ids: [maya.user.id] },
  });

  const message = await call(`/conversations/${direct.id}/messages`, {
    method: "POST",
    token: alex.access_token,
    body: { content: "Security baseline message" },
  });
  const groupMessage = await call(`/conversations/${group.id}/messages`, {
    method: "POST",
    token: alex.access_token,
    body: { content: "Security group baseline message" },
  });

  await expectStatus("unauthenticated profile access rejected", "/users/me", {}, 401);
  await expectStatus(
    "invalid bearer token rejected",
    "/users/me",
    { token: "not-a-real-token" },
    401,
  );

  await expectStatus(
    "non-member cannot read conversation",
    `/conversations/${direct.id}`,
    { token: mallory.access_token },
    403,
  );
  await expectStatus(
    "non-member cannot list conversation messages",
    `/conversations/${direct.id}/messages`,
    { token: mallory.access_token },
    403,
  );
  await expectStatus(
    "non-member cannot send into conversation",
    `/conversations/${direct.id}/messages`,
    { method: "POST", token: mallory.access_token, body: { content: "IDOR attempt" } },
    403,
  );
  await expectStatus(
    "non-member cannot read a message by id",
    `/messages/${message.id}`,
    { token: mallory.access_token },
    403,
  );
  await expectStatus(
    "non-member cannot read a message thread",
    `/messages/${message.id}/thread`,
    { token: mallory.access_token },
    403,
  );
  await expectStatus(
    "non-member cannot react to a message",
    `/messages/${message.id}/reactions`,
    { method: "POST", token: mallory.access_token, body: { emoji: "fire" } },
    403,
  );

  await expectStatus(
    "oversized message rejected",
    `/conversations/${direct.id}/messages`,
    { method: "POST", token: alex.access_token, body: { content: "x".repeat(8001) } },
    422,
  );
  await expectStatus(
    "empty message rejected",
    `/conversations/${direct.id}/messages`,
    { method: "POST", token: alex.access_token, body: { content: "   " } },
    422,
  );
  await expectStatus(
    "unsupported message type rejected",
    `/conversations/${direct.id}/messages`,
    { method: "POST", token: alex.access_token, body: { content: "hello", message_type: "html" } },
    422,
  );
  await expectStatus(
    "empty reaction rejected",
    `/messages/${message.id}/reactions`,
    { method: "POST", token: alex.access_token, body: { emoji: "  " } },
    422,
  );

  await expectStatus(
    "member cannot edit another user's message",
    `/messages/${message.id}`,
    { method: "PATCH", token: maya.access_token, body: { content: "Tampered" } },
    403,
  );
  await expectStatus(
    "member cannot delete another user's message",
    `/messages/${message.id}`,
    { method: "DELETE", token: maya.access_token },
    403,
  );
  await expectStatus(
    "member cannot pin when pin permission is admin-only",
    `/messages/${groupMessage.id}/pin`,
    { method: "POST", token: maya.access_token, body: { pinned: true } },
    403,
  );
  await expectStatus(
    "member cannot edit group info when permission is admin-only",
    `/conversations/${group.id}`,
    { method: "PATCH", token: maya.access_token, body: { name: "Hijacked" } },
    403,
  );

  await expectStatus(
    "regular user cannot read admin stats",
    "/admin/stats",
    { token: mallory.access_token },
    403,
  );
  await expectStatus(
    "regular user cannot suspend another account",
    `/admin/users/${alex.user.id}/active`,
    { method: "PATCH", token: mallory.access_token, body: { is_active: false } },
    403,
  );
  await expectStatus(
    "regular user cannot publish announcements",
    "/admin/announcements",
    { method: "POST", token: mallory.access_token, body: { content: "Spam" } },
    403,
  );
  await expectStatus(
    "regular user cannot read abuse reports",
    "/admin/reports",
    { token: mallory.access_token },
    403,
  );
  await expectStatus(
    "regular user cannot change platform settings",
    "/admin/settings",
    { method: "PATCH", token: mallory.access_token, body: { registration_enabled: false } },
    403,
  );
  await expectStatus(
    "member can report another member's message",
    "/reports",
    {
      method: "POST",
      token: maya.access_token,
      body: { message_id: message.id, reason: "Spam", details: "Security test" },
    },
    200,
  );
  await expectStatus(
    "duplicate open report rejected",
    "/reports",
    { method: "POST", token: maya.access_token, body: { message_id: message.id, reason: "Spam" } },
    400,
  );
  await expectStatus(
    "own message cannot be reported",
    "/reports",
    { method: "POST", token: alex.access_token, body: { message_id: message.id, reason: "Spam" } },
    422,
  );
  await expectStatus(
    "non-member cannot report a message",
    "/reports",
    {
      method: "POST",
      token: mallory.access_token,
      body: { message_id: message.id, reason: "Spam" },
    },
    403,
  );

  const injectionLogin = await request("/auth/login", {
    method: "POST",
    body: { identifier: "' OR 1=1 --", password: "' OR 1=1 --" },
  });
  ok("SQL injection login rejected", injectionLogin.status === 401, injectionLogin.data);

  const injectionSearch = await request("/search/messages?q=%27%20OR%201%3D1--&limit=5", {
    token: mallory.access_token,
  });
  ok(
    "SQL injection search handled safely",
    injectionSearch.status === 200 && Array.isArray(injectionSearch.data),
    { status: injectionSearch.status, data: injectionSearch.data },
  );

  const xssPayload = `<img src=x onerror="alert('xss')"><script>alert(1)</script>`;
  const xssMessage = await call(`/conversations/${direct.id}/messages`, {
    method: "POST",
    token: alex.access_token,
    body: { content: xssPayload },
  });
  ok("HTML payload stored as inert text", xssMessage.content === xssPayload, xssMessage.content);
  const listed = await call(`/conversations/${direct.id}/messages?limit=20`, {
    token: maya.access_token,
  });
  const stored = listed.find((item) => item.id === xssMessage.id);
  ok("HTML payload returned unchanged to clients", stored?.content === xssPayload, stored?.content);

  const badUpload = new FormData();
  badUpload.append("file", new Blob(["this is not a png"], { type: "image/png" }), "evil.png");
  const badUploadResponse = await fetch(`${BASE}/attachments/upload`, {
    method: "POST",
    headers: { Authorization: `Bearer ${alex.access_token}` },
    body: badUpload,
  });
  ok("spoofed image upload rejected", badUploadResponse.status === 422, badUploadResponse.status);

  const uploadForm = new FormData();
  uploadForm.append("file", new Blob(["private attachment"], { type: "text/plain" }), "private.txt");
  const uploadResponse = await fetch(`${BASE}/attachments/upload`, {
    method: "POST",
    headers: { Authorization: `Bearer ${alex.access_token}` },
    body: uploadForm,
  });
  const upload = await uploadResponse.json();
  ok("legitimate upload accepted", uploadResponse.ok && Boolean(upload.id), upload);
  await expectStatus(
    "non-uploader cannot download unattached file",
    `/attachments/${upload.id}`,
    { token: mallory.access_token },
    403,
  );

  const refreshed = await call("/auth/refresh", {
    method: "POST",
    body: { refresh_token: alex.refresh_token, device_name: "security-refresh" },
  });
  const reused = await request("/auth/refresh", {
    method: "POST",
    body: { refresh_token: alex.refresh_token, device_name: "security-replay" },
  });
  ok("refresh token replay rejected", reused.status === 401, reused.data);
  const refreshedMe = await request("/users/me", { token: refreshed.access_token });
  ok(
    "rotated access token still valid",
    refreshedMe.status === 200 && refreshedMe.data?.id === alex.user.id,
    refreshedMe.data,
  );
  const preRotationAccess = await request("/users/me", { token: alex.access_token });
  ok("pre-rotation access token rejected", preRotationAccess.status === 401, preRotationAccess.data);

  const logoutAll = await request("/auth/logout-all", {
    method: "POST",
    token: refreshed.access_token,
  });
  ok("logout all sessions succeeds", logoutAll.status === 200, logoutAll.data);
  const revokedAccess = await request("/users/me", { token: refreshed.access_token });
  ok("revoked access token rejected", revokedAccess.status === 401, revokedAccess.data);
  const revokedRefresh = await request("/auth/refresh", {
    method: "POST",
    body: { refresh_token: refreshed.refresh_token, device_name: "security-revoked" },
  });
  ok("revoked session cannot refresh", revokedRefresh.status === 401, revokedRefresh.data);

  const mayaLogin = await call("/auth/login", {
    method: "POST",
    body: { identifier: maya.user.email, password: "ValidPassword123!", device_name: "security-live" },
  });
  const mayaSocket = new WebSocket(`${WS_BASE}?token=${encodeURIComponent(mayaLogin.access_token)}`);
  await new Promise((resolve, reject) => {
    mayaSocket.addEventListener("open", resolve, { once: true });
    mayaSocket.addEventListener("error", reject, { once: true });
  });
  await waitSocketEvent(mayaSocket, "ready");
  const socketClosed = waitSocketClose(mayaSocket);
  const currentLogout = await request("/auth/logout", {
    method: "POST",
    body: { refresh_token: mayaLogin.refresh_token },
  });
  ok("current session logout succeeds", currentLogout.status === 200, currentLogout.data);
  await socketClosed;
  ok("logout closes the live websocket", true);
  const mayaLoggedOut = await request("/users/me", { token: mayaLogin.access_token });
  ok("logged-out access token rejected", mayaLoggedOut.status === 401, mayaLoggedOut.data);

  await waitForSocketFailure(`${WS_BASE}?token=invalid-token`);
  ok("unauthenticated websocket rejected", true);
  await waitForSocketFailure(WS_BASE);
  ok("websocket without token rejected", true);

  if (process.env.SKIP_RATE_LIMIT !== "true") {
    let limited = 0;
    for (let attempt = 0; attempt < 35; attempt += 1) {
      const response = await request("/auth/login", {
        method: "POST",
        headers: { "X-Forwarded-For": `10.0.0.${attempt + 1}` },
        body: { identifier: "nobody@example.com", password: "wrong-password" },
      });
      if (response.status === 429) limited += 1;
    }
    ok("auth rate limit blocks repeated failures", limited > 0, { limited });
  }

  console.log(`\n${checks - failures}/${checks} security checks passed`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((error) => {
  console.error("ERROR", error.message, error.data ?? "");
  process.exit(1);
});
