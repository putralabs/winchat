import http from "k6/http";
import ws from "k6/ws";
import { check, sleep } from "k6";
import { Counter, Rate, Trend } from "k6/metrics";

const BASE_URL = (__ENV.BASE_URL || "http://127.0.0.1:8080").replace(/\/$/, "");
const API_URL = `${BASE_URL}/api/v1`;
const WS_URL = (__ENV.WS_URL || `${BASE_URL.replace(/^http/, "ws")}/api/v1/ws`).replace(/\/$/, "");
const TARGET_VUS = Number(__ENV.TARGET_VUS || 1000);
const HOLD = __ENV.HOLD || "1m";
const RAMP = __ENV.RAMP || "30s";
const SESSION_MS = Number(__ENV.SESSION_MS || 90000);
const MESSAGE_INTERVAL_MS = Number(__ENV.MESSAGE_INTERVAL_MS || 5000);
const SEND_PROBABILITY = Number(__ENV.SEND_PROBABILITY || 0.02);
const LOAD_USERS = Math.max(1, Math.min(20, Number(__ENV.LOAD_USERS || 10)));
const PING_INTERVAL_MS = Number(__ENV.PING_INTERVAL_MS || 20000);

const connectTime = new Trend("ws_connect_time", true);
const deliveryLatency = new Trend("message_delivery_latency", true);
const connectionsOpened = new Counter("ws_connections_opened");
const messagesSent = new Counter("messages_sent");
const messagesReceived = new Counter("messages_received");
const wsErrors = new Counter("ws_errors");
const wsSessionRate = new Rate("ws_session_success");

function buildStages() {
  const steps = [100, 500, 1000, 5000].filter((value) => value <= TARGET_VUS);
  if (steps.length === 0) steps.push(TARGET_VUS);
  const stages = [];
  for (const target of steps) {
    stages.push({ duration: RAMP, target });
    stages.push({ duration: HOLD, target });
  }
  stages.push({ duration: RAMP, target: 0 });
  return stages;
}

export const options = {
  scenarios: {
    realtime_users: {
      executor: "ramping-vus",
      startVUs: 0,
      stages: buildStages(),
      gracefulRampDown: "30s",
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.01"],
    checks: ["rate>0.99"],
    ws_session_success: ["rate>0.99"],
    ws_connect_time: ["p(95)<1000"],
    message_delivery_latency: ["p(95)<300"],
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
    const body = {
      email: `${name}.${suffix}@load.example.com`,
      username: `${name}${suffix}`,
      password,
      display_name: name[0].toUpperCase() + name.slice(1),
    };
    const account = post("/auth/register", body);
    if (account.dev_verification_token) {
      post("/auth/verify-email", { token: account.dev_verification_token });
    }
    return account;
  }

  const identities = [];
  for (let index = 0; index < LOAD_USERS; index += 1) {
    const account = register(`load${index}`);
    const group = post(
      "/conversations",
      {
        type: "group",
        name: `Load test ${suffix} ${index}`,
        description: "k6 realtime load benchmark",
        member_ids: [],
      },
      account.access_token,
    );
    identities.push({
      token: account.access_token,
      conversationId: group.id,
    });
  }

  return { identities };
}

export default function (data) {
  const identity = data.identities[__VU % data.identities.length];
  const url = `${WS_URL}?token=${encodeURIComponent(identity.token)}`;
  const startedAt = Date.now();
  const pending = {};

  const response = ws.connect(url, { tags: { name: "realtime" } }, (socket) => {
    socket.on("open", () => {
      connectionsOpened.add(1);
      connectTime.add(Date.now() - startedAt);
      wsSessionRate.add(true);

      const send = () => {
        const clientId = `${__VU}-${__ITER}-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
        pending[clientId] = Date.now();
        socket.send(
          JSON.stringify({
            event: "message.send",
            data: {
              conversation_id: identity.conversationId,
              content: `load message ${clientId}`,
              client_id: clientId,
            },
          }),
        );
        messagesSent.add(1);
      };

      if (Math.random() < SEND_PROBABILITY) send();
      if (MESSAGE_INTERVAL_MS > 0) {
        socket.setInterval(() => {
          if (Math.random() < SEND_PROBABILITY) send();
        }, MESSAGE_INTERVAL_MS);
      }
      if (PING_INTERVAL_MS > 0) {
        socket.setInterval(() => socket.ping(), PING_INTERVAL_MS);
      }
    });

    socket.on("message", (raw) => {
      messagesReceived.add(1);
      try {
        const event = JSON.parse(raw);
        if (event.event === "message.ack" && event.data?.client_id) {
          const sentAt = pending[event.data.client_id];
          if (sentAt) {
            deliveryLatency.add(Date.now() - sentAt);
            delete pending[event.data.client_id];
          }
        }
      } catch {
        wsErrors.add(1);
      }
    });

    socket.on("error", () => {
      wsErrors.add(1);
      wsSessionRate.add(false);
    });

    socket.setTimeout(() => socket.close(), SESSION_MS);
  });

  check(response, {
    "websocket upgraded": (result) => result && result.status === 101,
  });
  if (!response || response.status !== 101) {
    wsSessionRate.add(false);
  }
  sleep(1);
}
