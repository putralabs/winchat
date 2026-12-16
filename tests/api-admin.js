const BASE = process.env.API_URL || "http://127.0.0.1:8080/api/v1";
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

async function request(path, { method = "GET", token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers["Content-Type"] = "application/json";
  const response = await fetch(BASE + path, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: response.status, data };
}

async function call(path, options) {
  const response = await request(path, options);
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`${options?.method || "GET"} ${path} -> ${response.status}: ${JSON.stringify(response.data)}`);
  }
  return response.data;
}

function registerBody(name) {
  return {
    email: `${name}.${suffix}@admin.example.com`,
    username: `${name}${suffix}`,
    password: "ValidPassword123!",
    display_name: name[0].toUpperCase() + name.slice(1),
  };
}

(async () => {
  const identifier = process.env.ADMIN_IDENTIFIER;
  const password = process.env.ADMIN_PASSWORD;
  if (!identifier || !password) {
    console.error("Set ADMIN_IDENTIFIER and ADMIN_PASSWORD for an existing administrator account.");
    process.exit(1);
  }

  const admin = await call("/auth/login", {
    method: "POST",
    body: { identifier, password, device_name: "admin-suite" },
  });
  const token = admin.access_token;

  const reporter = await call("/auth/register", { method: "POST", body: registerBody("reporter") });
  const target = await call("/auth/register", { method: "POST", body: registerBody("target") });
  const direct = await call("/conversations", {
    method: "POST",
    token: reporter.access_token,
    body: { type: "direct", member_ids: [target.user.id] },
  });
  const message = await call(`/conversations/${direct.id}/messages`, {
    method: "POST",
    token: target.access_token,
    body: { content: "Message reported by the admin suite" },
  });

  const messageReport = await call("/reports", {
    method: "POST",
    token: reporter.access_token,
    body: { message_id: message.id, reason: "Spam", details: "Automated report" },
  });
  ok("member reports message", messageReport.status === "open", messageReport);
  const duplicate = await request("/reports", {
    method: "POST",
    token: reporter.access_token,
    body: { message_id: message.id, reason: "Spam" },
  });
  ok("duplicate open report rejected", duplicate.status === 400, duplicate);
  const accountReport = await call("/reports", {
    method: "POST",
    token: reporter.access_token,
    body: { target_user_id: target.user.id, reason: "Harassment" },
  });
  ok("member reports account", accountReport.status === "open", accountReport);

  const stats = await call("/admin/stats", { token });
  ok(
    "admin stats include server health",
    stats.server &&
      typeof stats.server.database_up === "boolean" &&
      typeof stats.server.redis_connected === "boolean" &&
      typeof stats.server.uptime_seconds === "number" &&
      typeof stats.server.version === "string",
    stats.server,
  );

  const open = await call("/admin/reports?status=open&limit=50", { token });
  ok(
    "admin sees new reports",
    open.some((item) => item.id === messageReport.id) && open.some((item) => item.id === accountReport.id),
    open.length,
  );
  const messageItem = open.find((item) => item.id === messageReport.id);
  ok("report includes message content", messageItem?.message_content === message.content, messageItem);

  const reviewed = await call(`/admin/reports/${messageReport.id}`, {
    method: "PATCH",
    token,
    body: { status: "reviewing", resolution_note: "" },
  });
  ok("admin starts review", reviewed.status === "reviewing", reviewed);
  const resolved = await call(`/admin/reports/${messageReport.id}`, {
    method: "PATCH",
    token,
    body: { status: "resolved", resolution_note: "Resolved by admin suite" },
  });
  ok("admin resolves report", resolved.status === "resolved", resolved);
  const dismissed = await call(`/admin/reports/${accountReport.id}`, {
    method: "PATCH",
    token,
    body: { status: "dismissed", resolution_note: "No action needed" },
  });
  ok("admin dismisses report", dismissed.status === "dismissed", dismissed);

  const original = await call("/admin/settings", { token });
  let registrationClosed = false;
  try {
    const badEmail = await request("/admin/settings", {
      method: "PATCH",
      token,
      body: { support_email: "not-an-email" },
    });
    ok("invalid support email rejected", badEmail.status === 422, badEmail);

    const disabled = await call("/admin/settings", {
      method: "PATCH",
      token,
      body: { registration_enabled: false, support_email: `help.${suffix}@example.com` },
    });
    registrationClosed = true;
    ok(
      "admin disables registration",
      disabled.registration_enabled === false && disabled.support_email === `help.${suffix}@example.com`,
      disabled,
    );
    const publicConfig = await call("/config");
    ok("public config exposes support email", publicConfig.support_email === `help.${suffix}@example.com`, publicConfig);

    const blocked = await request("/auth/register", {
      method: "POST",
      body: registerBody("blocked"),
    });
    ok("registration closed rejects new account", blocked.status === 403, blocked);

    const existingLogin = await request("/auth/login", {
      method: "POST",
      body: { identifier: target.user.email, password: "ValidPassword123!" },
    });
    ok("existing account can still sign in", existingLogin.status === 200, existingLogin.status);

    const restored = await call("/admin/settings", {
      method: "PATCH",
      token,
      body: { registration_enabled: true, support_email: original.support_email },
    });
    registrationClosed = false;
    ok(
      "admin restores settings",
      restored.registration_enabled === true && restored.support_email === original.support_email,
      restored,
    );
  } finally {
    if (registrationClosed) {
      await request("/admin/settings", {
        method: "PATCH",
        token,
        body: { registration_enabled: true, support_email: original.support_email },
      });
    }
  }

  const reopened = await call("/auth/register", { method: "POST", body: registerBody("reopened") });
  ok("registration works after reopening", Boolean(reopened.access_token));

  const logs = await call("/admin/audit-logs?limit=100", { token });
  const actions = new Set(logs.map((item) => item.action));
  ok(
    "admin actions are audited",
    ["report.create", "admin.report.update", "admin.settings"].every((action) => actions.has(action)),
    [...actions],
  );

  console.log(failures === 0 ? "ALL PASS" : `${failures} FAILURES`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
