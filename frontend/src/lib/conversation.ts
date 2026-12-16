import type { ConversationSummary } from "../types";

export function conversationName(conversation: ConversationSummary) {
  if (conversation.type === "group") return conversation.name ?? "Group chat";
  return conversation.other_user?.display_name ?? "Direct message";
}

export function conversationHandle(conversation: ConversationSummary) {
  if (conversation.type === "group") {
    return `${conversation.member_count} ${conversation.member_count === 1 ? "member" : "members"}`;
  }
  return conversation.other_user ? `@${conversation.other_user.username}` : "Private conversation";
}

export function conversationOnline(
  conversation: ConversationSummary,
  online: Record<string, boolean>,
) {
  if (conversation.type !== "direct" || !conversation.other_user) return false;
  return Boolean(online[conversation.other_user.id]);
}

export function isMuted(conversation: ConversationSummary) {
  return Boolean(conversation.muted_until && new Date(conversation.muted_until) > new Date());
}

export function lastPreview(conversation: ConversationSummary) {
  if (!conversation.last_message) return "No messages yet";
  const prefix =
    conversation.type === "group" && conversation.last_message.sender_name
      ? `${conversation.last_message.sender_name.split(" ")[0]}: `
      : "";
  if (conversation.last_message.deleted) return `${prefix}Message deleted`;
  if (conversation.last_message.message_type === "image") return `${prefix}Photo`;
  if (conversation.last_message.message_type === "video") return `${prefix}Video`;
  if (conversation.last_message.message_type === "audio") return `${prefix}Audio`;
  if (conversation.last_message.message_type === "document") return `${prefix}File`;
  return `${prefix}${conversation.last_message.content}`;
}
