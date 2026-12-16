import { expect, test, type APIRequestContext } from "@playwright/test";

const API = process.env.PLAYWRIGHT_API_URL || "http://127.0.0.1:8080/api/v1";
const PASSWORD = "ValidPassword123!";

function registerBody(name: string) {
  const suffix = `${Date.now().toString().slice(-6)}${Math.floor(Math.random() * 1000)}`;
  return {
    email: `${name}.browser.${suffix}@example.com`,
    username: `${name}${suffix}`,
    password: PASSWORD,
    display_name: name[0].toUpperCase() + name.slice(1),
  };
}

async function call<T>(
  request: APIRequestContext,
  path: string,
  options: { method?: string; token?: string; data?: unknown; expectStatus?: number } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  const response = await request.fetch(`${API}${path}`, {
    method: options.method || "GET",
    headers,
    data: options.data,
  });
  expect(response.status(), `${options.method || "GET"} ${path}`).toBe(options.expectStatus ?? 200);
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

type Session = {
  access_token: string;
  user: { id: string; email: string; username: string };
  dev_verification_token?: string;
};

async function createUser(request: APIRequestContext, name: string): Promise<Session> {
  const body = registerBody(name);
  const session = await call<Session>(request, "/auth/register", { method: "POST", data: body });
  expect(session.dev_verification_token).toBeTruthy();
  await call(request, "/auth/verify-email", {
    method: "POST",
    data: { token: session.dev_verification_token },
  });
  return session;
}

async function signIn(page: import("@playwright/test").Page, email: string) {
  await page.goto("/login");
  await page.locator("#identifier").fill(email);
  await page.locator("#password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname === "/app");
}

test("two signed-in users exchange a realtime message and report it", async ({ browser, request }) => {
  const alex = await createUser(request, "alex");
  const maya = await createUser(request, "maya");
  const direct = await call<{ id: string }>(request, "/conversations", {
    method: "POST",
    token: alex.access_token,
    data: { type: "direct", member_ids: [maya.user.id] },
  });

  const alexContext = await browser.newContext();
  const mayaContext = await browser.newContext();
  try {
    const alexPage = await alexContext.newPage();
    const mayaPage = await mayaContext.newPage();

    await signIn(alexPage, alex.user.email);
    await signIn(mayaPage, maya.user.email);
    await alexPage.goto(`/app/c/${direct.id}`);
    await mayaPage.goto(`/app/c/${direct.id}`);

    const alexComposer = alexPage.getByRole("textbox", { name: "Message" });
    await expect(alexComposer).toBeVisible();
    await expect(mayaPage.getByRole("textbox", { name: "Message" })).toBeVisible();

    await alexComposer.fill("Draft");
    await alexComposer.press("Control+Enter");
    await expect(alexComposer).toHaveValue("Draft\n");
    await expect(alexPage.locator(".message-row", { hasText: "Draft" })).toHaveCount(0);
    await alexComposer.fill("");

    const content = `Realtime hello ${Date.now()}`;
    await alexComposer.fill(content);
    await alexComposer.press("Enter");

    await expect(alexPage.locator(".message-row", { hasText: content })).toBeVisible();
    const incoming = mayaPage.locator(".message-row", { hasText: content });
    await expect(incoming).toBeVisible();

    await incoming.hover();
    await incoming.getByRole("button", { name: "More actions" }).click();
    await mayaPage.getByRole("button", { name: "Report message" }).click();
    await mayaPage.locator("#report-reason").selectOption("Spam");
    await mayaPage.locator("#report-details").fill("Browser test report");
    await mayaPage.getByRole("button", { name: "Submit report" }).click();
    await expect(mayaPage.getByText("Report submitted")).toBeVisible();

    const messages = await call<Array<{ id: string; content: string }>>(
      request,
      `/conversations/${direct.id}/messages?limit=10`,
      { token: maya.access_token },
    );
    const sent = messages.find((message) => message.content === content);
    expect(sent).toBeTruthy();

    await call(request, "/reports", {
      method: "POST",
      token: maya.access_token,
      data: { message_id: sent!.id, reason: "Spam", details: "Duplicate from test" },
      expectStatus: 400,
    });
  } finally {
    await alexContext.close();
    await mayaContext.close();
  }
});
