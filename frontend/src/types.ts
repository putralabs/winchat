export type Theme = "light" | "dark" | "system";
export type PresenceState = "online" | "away" | "dnd" | "offline";
export type ConversationType = "direct" | "group";
export type MessageStatus = "sending" | "sent" | "failed";

export interface UserSettings {
  theme?: Theme;
  language?: string;
  font_size?: "sm" | "md" | "lg";
  chat_layout?: "comfortable" | "compact";
  enter_to_send?: boolean;
  time_format?: "12h" | "24h";
  notifications?: {
    sound?: boolean;
    desktop?: boolean;
    preview?: boolean;
    groups?: boolean;
    mentions?: boolean;
    dnd_start?: string;
    dnd_end?: string;
    dnd_offset_minutes?: number;
  };
  privacy?: {
    online_visibility?: boolean;
    last_seen_visibility?: boolean;
    read_receipts?: boolean;
    profile_visibility?: "everyone" | "contacts";
    message_permission?: "everyone" | "contacts";
  };
}

export interface PublicUser {
  id: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
  bio: string;
  custom_status: string;
  presence_state: PresenceState;
  last_seen_at: string | null;
  created_at: string;
}

export interface MeUser extends PublicUser {
  email: string;
  role: "user" | "admin";
  is_active: boolean;
  email_verified: boolean;
  privacy: Record<string, unknown>;
  settings: UserSettings;
}

export interface AuthResponse {
  user: MeUser;
  access_token: string;
  refresh_token: string;
  expires_in: number;
  dev_verification_token?: string;
}

export interface LastMessagePreview {
  content: string;
  message_type: string;
  sender_name: string;
  deleted: boolean;
}

export interface ConversationCapabilities {
  send_messages: boolean;
  invite_members: boolean;
  edit_info: boolean;
  pin_messages: boolean;
  delete_messages: boolean;
  mention_everyone: boolean;
}

export type ConversationPermissions = Partial<
  Record<keyof ConversationCapabilities, "everyone" | "admin">
>;

export interface ConversationSummary {
  id: string;
  type: ConversationType;
  name: string | null;
  description: string;
  avatar_url: string | null;
  created_by: string | null;
  last_message_at: string | null;
  role: "owner" | "admin" | "member";
  last_read_sequence: number;
  muted_until: string | null;
  archived_at: string | null;
  member_count: number;
  unread_count: number;
  last_message: LastMessagePreview | null;
  other_user: PublicUser | null;
  permissions: ConversationPermissions;
  capabilities: ConversationCapabilities;
}

export interface ConversationMember {
  id: string;
  user_id: string;
  role: "owner" | "admin" | "member";
  joined_at: string;
  last_read_sequence: number;
  muted_until: string | null;
  user: PublicUser;
}

export interface ConversationDetail extends ConversationSummary {
  members: ConversationMember[];
}

export interface ReactionGroup {
  emoji: string;
  count: number;
  users: string[];
  reacted_by_me: boolean;
}

export interface Attachment {
  id: string;
  message_id: string | null;
  file_name: string;
  mime_type: string;
  file_size: number;
  kind: "image" | "video" | "audio" | "document" | "file";
  url: string;
}

export interface MessagePreview {
  id: string;
  content: string;
  sender_id: string;
  sender_name: string;
  deleted: boolean;
}

export interface Message {
  id: string;
  conversation_id: string;
  sender_id: string;
  sequence_number: number;
  content: string;
  message_type: string;
  reply_to_message_id: string | null;
  thread_root_id: string | null;
  pinned_at: string | null;
  edited_at: string | null;
  deleted_at: string | null;
  delivered_at: string | null;
  created_at: string;
  sender: PublicUser | null;
  reply_preview: MessagePreview | null;
  reactions: ReactionGroup[];
  attachments: Attachment[];
  status?: MessageStatus;
  client_id?: string;
}

export interface NotificationItem {
  id: string;
  type: string;
  reference_id: string | null;
  conversation_id: string | null;
  actor: PublicUser | null;
  payload: Record<string, unknown>;
  read_at: string | null;
  created_at: string;
}

export interface NotificationPage {
  items: NotificationItem[];
  unread_count: number;
}

export interface SessionItem {
  id: string;
  device_name: string | null;
  user_agent: string | null;
  ip_address: string | null;
  created_at: string;
  last_used_at: string;
  expires_at: string;
}

export interface BlockItem {
  blocker_id: string;
  blocked_user_id: string;
  created_at: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
}

export interface GroupInvite {
  id: string;
  conversation_id: string;
  created_by: string;
  expires_at: string | null;
  max_uses: number | null;
  usage_count: number;
  created_at: string;
  code?: string;
}

export interface AdminStats {
  users: number;
  active_users: number;
  conversations: number;
  messages: number;
  messages_today: number;
  online_now: number;
  server: {
    database_up: boolean;
    redis_connected: boolean;
    uptime_seconds: number;
    version: string;
  };
}

export interface AbuseReport {
  id: string;
  reporter_id: string;
  reporter_name: string;
  target_user_id: string | null;
  target_name: string | null;
  message_id: string | null;
  message_content: string | null;
  reason: string;
  details: string;
  status: "open" | "reviewing" | "resolved" | "dismissed";
  handled_by: string | null;
  resolution_note: string;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
}

export interface PlatformSettings {
  registration_enabled: boolean;
  support_email: string;
}

export interface PublicConfig {
  support_email: string;
}

export interface AdminUser {
  id: string;
  username: string;
  email: string;
  display_name: string;
  avatar_url: string | null;
  role: "user" | "admin";
  is_active: boolean;
  email_verified_at: string | null;
  last_seen_at: string;
  created_at: string;
}

export interface AuditLog {
  id: string;
  actor_id: string | null;
  action: string;
  target_type: string;
  target_id: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface TypingEntry {
  user_id: string;
  display_name: string;
  typing: boolean;
  expires_at: number;
}

export interface SocketEnvelope<T = Record<string, unknown>> {
  event: string;
  version: number;
  data: T;
}

export interface ApiErrorShape {
  code: string;
  message: string;
  status: number;
}
