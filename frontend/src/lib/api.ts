import { useAuthStore } from "../stores/auth";
import type {
  AdminStats,
  AdminUser,
  Attachment,
  AuditLog,
  AuthResponse,
  BlockItem,
  ConversationDetail,
  ConversationMember,
  ConversationPermissions,
  ConversationSummary,
  GroupInvite,
  Message,
  NotificationPage,
  PublicUser,
  SessionItem,
  UserSettings,
} from "../types";

const API_BASE = (import.meta.env.VITE_API_URL || "/api/v1").replace(/\/$/, "");

export class ApiError extends Error {
  code: string;
  status: number;

  constructor(message: string, code = "request_failed", status = 0) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
  }
}

let refreshPromise: Promise<AuthResponse | null> | null = null;

async function refreshSession(): Promise<AuthResponse | null> {
  const { refreshToken, setSession, clear } = useAuthStore.getState();
  if (!refreshToken) return null;

  if (!refreshPromise) {
    refreshPromise = (async () => {
      try {
        const response = await fetch(`${API_BASE}/auth/refresh`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ refresh_token: refreshToken }),
        });
        if (!response.ok) {
          clear();
          return null;
        }
        const data = (await response.json()) as AuthResponse;
        setSession(data);
        return data;
      } catch {
        clear();
        return null;
      } finally {
        refreshPromise = null;
      }
    })();
  }

  return refreshPromise;
}

async function request<T>(path: string, options: RequestInit = {}, retry = true): Promise<T> {
  const token = useAuthStore.getState().accessToken;
  const headers = new Headers(options.headers);
  if (options.body && !(options.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }
  if (token) headers.set("Authorization", `Bearer ${token}`);

  const response = await fetch(`${API_BASE}${path}`, { ...options, headers });

  if (response.status === 401 && retry) {
    const refreshed = await refreshSession();
    if (refreshed) return request<T>(path, options, false);
  }

  if (!response.ok) {
    let message = "Something went wrong. Please try again.";
    let code = "request_failed";
    try {
      const data = (await response.json()) as {
        error?: { code?: string; message?: string };
      };
      message = data.error?.message ?? message;
      code = data.error?.code ?? code;
    } catch {
      if (response.status === 401) message = "Your session has expired. Sign in again.";
    }
    throw new ApiError(message, code, response.status);
  }

  if (response.status === 204) return undefined as T;
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

function jsonBody(value: unknown): RequestInit {
  return { body: JSON.stringify(value) };
}

export interface UploadResult {
  id: string;
  file_name: string;
  mime_type: string;
  file_size: number;
  kind: string;
  url: string;
}

export interface MessageListParams {
  before?: number | null;
  limit?: number;
}

export interface SendMessagePayload {
  content?: string;
  message_type?: string;
  reply_to_message_id?: string | null;
  thread_root_id?: string | null;
  attachment_ids?: string[];
  mentions?: string[];
  client_id?: string;
}

export async function fetchAttachmentBlob(url: string, retry = true): Promise<Blob> {
  const absolute = /^https?:/.test(url) ? url : `${API_BASE}${url.startsWith("/") ? "" : "/"}${url}`;
  const token = useAuthStore.getState().accessToken;
  const response = await fetch(absolute, {
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  });

  if (response.status === 401 && retry) {
    const refreshed = await refreshSession();
    if (refreshed) return fetchAttachmentBlob(url, false);
  }
  if (!response.ok) {
    throw new ApiError("Could not load this file", "attachment_failed", response.status);
  }
  return response.blob();
}

export const api = {
  config: {
    public: () => request<import("../types").PublicConfig>("/config"),
  },
  auth: {
    register: (payload: {
      email: string;
      username: string;
      password: string;
      display_name?: string;
    }) => request<AuthResponse>("/auth/register", { method: "POST", ...jsonBody(payload) }),
    login: (payload: { identifier: string; password: string; device_name?: string }) =>
      request<AuthResponse>("/auth/login", { method: "POST", ...jsonBody(payload) }),
    logout: (refreshToken?: string | null) =>
      request<{ message: string }>("/auth/logout", {
        method: "POST",
        ...jsonBody({ refresh_token: refreshToken ?? null }),
      }),
    logoutAll: () => request<{ message: string }>("/auth/logout-all", { method: "POST" }),
    forgotPassword: (email: string) =>
      request<{ message: string; dev_token?: string }>("/auth/forgot-password", {
        method: "POST",
        ...jsonBody({ email }),
      }),
    resetPassword: (token: string, newPassword: string) =>
      request<{ message: string }>("/auth/reset-password", {
        method: "POST",
        ...jsonBody({ token, new_password: newPassword }),
      }),
    verifyEmail: (token: string) =>
      request<{ message: string }>("/auth/verify-email", {
        method: "POST",
        ...jsonBody({ token }),
      }),
  },

  users: {
    me: () => request<MeUserResponse>("/users/me"),
    updateMe: (payload: {
      display_name?: string;
      username?: string;
      bio?: string;
      avatar_url?: string | null;
      custom_status?: string;
      presence_state?: "online" | "away" | "dnd";
      privacy?: Record<string, unknown>;
      settings?: UserSettings;
    }) => request<MeUserResponse>("/users/me", { method: "PATCH", ...jsonBody(payload) }),
    get: (userId: string) => request<PublicUser>(`/users/${userId}`),
    search: (query: string, limit = 12) =>
      request<PublicUser[]>(`/users/search?q=${encodeURIComponent(query)}&limit=${limit}`),
    block: (userId: string) =>
      request<{ blocked: boolean }>(`/users/${userId}/block`, { method: "POST" }),
    unblock: (userId: string) =>
      request<{ blocked: boolean }>(`/users/${userId}/block`, { method: "DELETE" }),
    blocks: () => request<BlockItem[]>("/users/me/blocks"),
    sessions: () => request<SessionItem[]>("/users/me/sessions"),
    revokeSession: (sessionId: string) =>
      request<{ revoked: boolean }>(`/users/me/sessions/${sessionId}`, { method: "DELETE" }),
  },

  conversations: {
    list: () => request<ConversationSummary[]>("/conversations"),
    create: (payload: {
      type: "direct" | "group";
      name?: string;
      description?: string;
      member_ids?: string[];
    }) => request<ConversationDetail>("/conversations", { method: "POST", ...jsonBody(payload) }),
    get: (conversationId: string) =>
      request<ConversationDetail>(`/conversations/${conversationId}`),
    update: (
      conversationId: string,
      payload: {
        name?: string;
        description?: string;
        avatar_url?: string;
        permissions?: ConversationPermissions;
      },
    ) => request<ConversationDetail>(`/conversations/${conversationId}`, {
      method: "PATCH",
      ...jsonBody(payload),
    }),
    remove: (conversationId: string) =>
      request<{ left?: boolean; hidden?: boolean }>(`/conversations/${conversationId}`, {
        method: "DELETE",
      }),
    members: (conversationId: string) =>
      request<ConversationMember[]>(`/conversations/${conversationId}/members`),
    addMembers: (conversationId: string, userIds: string[]) =>
      request<ConversationMember[]>(`/conversations/${conversationId}/members`, {
        method: "POST",
        ...jsonBody({ user_ids: userIds }),
      }),
    removeMember: (conversationId: string, userId: string) =>
      request<{ removed: boolean }>(`/conversations/${conversationId}/members/${userId}`, {
        method: "DELETE",
      }),
    updateMemberRole: (conversationId: string, userId: string, role: "owner" | "admin" | "member") =>
      request<{ user_id: string; role: string }>(
        `/conversations/${conversationId}/members/${userId}`,
        { method: "PATCH", ...jsonBody({ role }) },
      ),
    invites: (conversationId: string) =>
      request<GroupInvite[]>(`/conversations/${conversationId}/invites`),
    createInvite: (conversationId: string, payload: { expires_in_hours?: number; max_uses?: number }) =>
      request<GroupInvite>(`/conversations/${conversationId}/invites`, {
        method: "POST",
        ...jsonBody(payload),
      }),
    revokeInvite: (conversationId: string, inviteId: string) =>
      request<{ revoked: boolean }>(`/conversations/${conversationId}/invites/${inviteId}`, {
        method: "DELETE",
      }),
    joinInvite: (code: string) =>
      request<{ conversation_id: string; joined: boolean }>(`/invites/${encodeURIComponent(code)}`, {
        method: "POST",
      }),
    preferences: (
      conversationId: string,
      payload: { muted_until?: string | null; archived?: boolean },
    ) => request<{ updated: boolean }>(`/conversations/${conversationId}/preferences`, {
      method: "PATCH",
      ...jsonBody(payload),
    }),
  },

  messages: {
    list: (conversationId: string, params: MessageListParams = {}) => {
      const search = new URLSearchParams();
      if (params.before) search.set("before", String(params.before));
      search.set("limit", String(params.limit ?? 50));
      return request<Message[]>(`/conversations/${conversationId}/messages?${search.toString()}`);
    },
    send: (conversationId: string, payload: SendMessagePayload) =>
      request<Message>(`/conversations/${conversationId}/messages`, {
        method: "POST",
        ...jsonBody(payload),
      }),
    get: (messageId: string) => request<Message>(`/messages/${messageId}`),
    edit: (messageId: string, content: string) =>
      request<Message>(`/messages/${messageId}`, { method: "PATCH", ...jsonBody({ content }) }),
    remove: (messageId: string) =>
      request<{ deleted: boolean }>(`/messages/${messageId}`, { method: "DELETE" }),
    react: (messageId: string, emoji: string) =>
      request<{ reactions: Message["reactions"] }>(`/messages/${messageId}/reactions`, {
        method: "POST",
        ...jsonBody({ emoji }),
      }),
    read: (conversationId: string, sequence: number) =>
      request<{ unread_count: number }>(`/conversations/${conversationId}/read`, {
        method: "POST",
        ...jsonBody({ sequence }),
      }),
    thread: (messageId: string) => request<Message[]>(`/messages/${messageId}/thread`),
    pin: (messageId: string, pinned: boolean) =>
      request<{ pinned: boolean }>(`/messages/${messageId}/pin`, {
        method: "POST",
        ...jsonBody({ pinned }),
      }),
    forward: (messageId: string, conversationIds: string[]) =>
      request<Message[]>(`/messages/${messageId}/forward`, {
        method: "POST",
        ...jsonBody({ conversation_ids: conversationIds }),
      }),
    pinned: (conversationId: string) =>
      request<Message[]>(`/conversations/${conversationId}/pinned`),
    media: (conversationId: string) =>
      request<Attachment[]>(`/conversations/${conversationId}/media`),
  },

  attachments: {
    upload: (file: File, onProgress?: (percent: number) => void) =>
      new Promise<UploadResult>((resolve, reject) => {
        const token = useAuthStore.getState().accessToken;
        const form = new FormData();
        form.append("file", file);
        const xhr = new XMLHttpRequest();
        xhr.open("POST", `${API_BASE}/attachments/upload`);
        if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);
        xhr.upload.onprogress = (event) => {
          if (event.lengthComputable) onProgress?.(Math.round((event.loaded / event.total) * 100));
        };
        xhr.onload = () => {
          try {
            const data = JSON.parse(xhr.responseText || "{}");
            if (xhr.status >= 200 && xhr.status < 300) {
              resolve(data as UploadResult);
              onProgress?.(100);
            } else {
              reject(
                new ApiError(
                  data?.error?.message ?? "Upload failed",
                  data?.error?.code ?? "upload_failed",
                  xhr.status,
                ),
              );
            }
          } catch {
            reject(new ApiError("Upload failed", "upload_failed", xhr.status));
          }
        };
        xhr.onerror = () => reject(new ApiError("Upload failed", "upload_failed", 0));
        xhr.send(form);
      }),
    fetchBlob: fetchAttachmentBlob,
    remove: (attachmentId: string) =>
      request<{ deleted: boolean }>(`/attachments/${attachmentId}`, { method: "DELETE" }),
  },

  notifications: {
    list: (limit = 30, unread = false) =>
      request<NotificationPage>(`/notifications?limit=${limit}&unread=${unread}`),
    unreadCount: () => request<{ unread_count: number }>("/notifications/unread-count"),
    read: (notificationId: string) =>
      request<{ read: boolean }>(`/notifications/${notificationId}/read`, { method: "POST" }),
    readAll: () => request<{ read: boolean }>("/notifications/read-all", { method: "POST" }),
  },

  search: {
    messages: (
      query: string,
      options: {
        conversationId?: string;
        senderId?: string;
        limit?: number;
        from?: string;
        to?: string;
        messageType?: string;
        hasLink?: boolean;
        before?: number;
      } = {},
    ) => {
      const search = new URLSearchParams({ q: query, limit: String(options.limit ?? 30) });
      if (options.conversationId) search.set("conversation_id", options.conversationId);
      if (options.senderId) search.set("sender_id", options.senderId);
      if (options.from) search.set("from", options.from);
      if (options.to) search.set("to", options.to);
      if (options.messageType) search.set("message_type", options.messageType);
      if (options.hasLink) search.set("has_link", "true");
      if (options.before) search.set("before", String(options.before));
      return request<Message[]>(`/search/messages?${search.toString()}`);
    },
    users: (query: string, limit = 12) =>
      request<PublicUser[]>(`/search/users?q=${encodeURIComponent(query)}&limit=${limit}`),
  },

  admin: {
    stats: () => request<AdminStats>("/admin/stats"),
    users: (query = "", limit = 50, offset = 0) =>
      request<AdminUser[]>(
        `/admin/users?q=${encodeURIComponent(query)}&limit=${limit}&offset=${offset}`,
      ),
    setActive: (userId: string, isActive: boolean) =>
      request<{ is_active: boolean }>(`/admin/users/${userId}/active`, {
        method: "PATCH",
        ...jsonBody({ is_active: isActive }),
      }),
    auditLogs: (limit = 50) => request<AuditLog[]>(`/admin/audit-logs?limit=${limit}`),
    reports: (status = "open") =>
      request<import("../types").AbuseReport[]>(
        `/admin/reports?status=${encodeURIComponent(status)}&limit=50`,
      ),
    updateReport: (reportId: string, status: string, resolutionNote = "") =>
      request<{ status: string }>(`/admin/reports/${reportId}`, {
        method: "PATCH",
        ...jsonBody({ status, resolution_note: resolutionNote }),
      }),
    settings: () => request<import("../types").PlatformSettings>("/admin/settings"),
    updateSettings: (settings: Partial<import("../types").PlatformSettings>) =>
      request<import("../types").PlatformSettings>("/admin/settings", {
        method: "PATCH",
        ...jsonBody(settings),
      }),
    createReport: (payload: {
      message_id?: string;
      target_user_id?: string;
      reason: string;
      details?: string;
    }) =>
      request<{ id: string; status: string }>("/reports", {
        method: "POST",
        ...jsonBody(payload),
      }),
    announce: (message: string) =>
      request<{ sent: number }>("/admin/announcements", {
        method: "POST",
        ...jsonBody({ message }),
      }),
  },
};

export type MeUserResponse = import("../types").MeUser;

export { API_BASE };
