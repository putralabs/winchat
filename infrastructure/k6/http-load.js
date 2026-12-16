import http from "k6/http";
import { check } from "k6";

const BASE_URL = (__ENV.BASE_URL || "http://127.0.0.1:8080").replace(/\/$/, "");
const API_URL = `${BASE_URL}/api/v1`;
const RATE = Number(__ENV.RATE || 50);
const DURATION = __ENV.DURATION || "30s";
const PRE_ALLOCATED_VUS = Number(__ENV.PRE_ALLOCATED_VUS || 20);
const MAX_VUS = Number(__ENV.MAX_VUS || 80);

export const options = {
  scenarios: {
    common_api: {
      executor: "constant-arrival-rate",
      rate: RATE,
      timeUnit: "1s",
      duration: DURATION,
      preAllocatedVUs: PRE_ALLOCATED_VUS,
      maxVUs: MAX_VUS,
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.01"],
    http_req_duration: ["p(95)<200"],
    checks: ["rate>0.99"],
  },
};

function post(path, body, token) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = http.post(`${API_URL}${path}`, JSON.stringify(body), { headers });
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`${path} failed with ${response.status}: ${response.body}`);
  }
  return response.json();
}

export function setup() {
  const suffix = String(Date.now()).slice(-8);
  const password = "ValidPassword123!";

  function register(name) {
    const account = post("/auth/register", {
      email: `${name}.${suffix}@http-load.example.com`,
      username: `${name}${suffix}`,
      password,
      display_name: name[0].toUpperCase() + name.slice(1),
    });
    if (account.dev_verification_token) {
      post("/auth/verify-email", { token: account.dev_verification_token });
    }
    return account;
  }

  const reader = register("httpa");
  const writer = register("httpb");
  const direct = post(
    "/conversations",
    { type: "direct", member_ids: [writer.user.id] },
    reader.access_token,
  );

  for (let index = 0; index < 20; index += 1) {
    post(
      `/conversations/${direct.id}/messages`,
      { content: `http benchmark message ${index} benchmark` },
      writer.access_token,
    );
  }

  return {
    token: reader.access_token,
    conversationId: direct.id,
  };
}

export default function (data) {
  const headers = { Authorization: `Bearer ${data.token}` };
  const endpoints = [
    { name: "conversations", path: "/conversations" },
    { name: "messages", path: `/conversations/${data.conversationId}/messages?limit=20` },
    { name: "notifications", path: "/notifications?limit=20" },
    { name: "profile", path: "/users/me" },
    { name: "search", path: "/search/messages?q=benchmark&limit=10" },
  ];
  const endpoint = endpoints[__ITER % endpoints.length];
  const response = http.get(`${API_URL}${endpoint.path}`, {
    headers,
    tags: { endpoint: endpoint.name },
  });
  check(response, {
    "status is 200": (result) => result.status === 200,
  });
}
