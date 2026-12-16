import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import type { Message } from "../types";
import {
  collectConversationCursors,
  mergeMessagesIntoCache,
  patchReactionsInCache,
} from "./cache";

function message(reactions: Message["reactions"]): Message {
  return {
    id: "message-1",
    conversation_id: "conversation-1",
    reactions,
  } as unknown as Message;
}

describe("patchReactionsInCache", () => {
  it("recomputes reacted_by_me for the viewing user", () => {
    const queryClient = new QueryClient();
    const reactions = [
      { emoji: "fire", count: 1, users: ["alex"], reacted_by_me: true },
    ];
    queryClient.setQueryData(["messages", "conversation-1"], {
      pages: [[message(reactions)]],
      pageParams: [null],
    });

    patchReactionsInCache(
      queryClient,
      "conversation-1",
      "message-1",
      reactions,
      "maya",
    );

    const data = queryClient.getQueryData<{ pages: Message[][] }>([
      "messages",
      "conversation-1",
    ]);
    expect(data?.pages[0][0].reactions[0].reacted_by_me).toBe(false);

    patchReactionsInCache(
      queryClient,
      "conversation-1",
      "message-1",
      reactions,
      "alex",
    );
    const alexData = queryClient.getQueryData<{ pages: Message[][] }>([
      "messages",
      "conversation-1",
    ]);
    expect(alexData?.pages[0][0].reactions[0].reacted_by_me).toBe(true);
  });
});


function sequenced(id: string, sequence: number): Message {
  return {
    id,
    conversation_id: "conversation-1",
    sequence_number: sequence,
    reactions: [],
  } as unknown as Message;
}

describe("reconnect message synchronization", () => {
  it("collects the highest cached sequence per conversation", () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(["messages", "conversation-1"], {
      pages: [[sequenced("m3", 3), sequenced("m2", 2)], [sequenced("m1", 1)]],
      pageParams: [null, 2],
    });

    expect(collectConversationCursors(queryClient)).toEqual([
      { conversation_id: "conversation-1", last_sequence: 3 },
    ]);
  });

  it("merges missed messages in sequence order and deduplicates", () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(["messages", "conversation-1"], {
      pages: [[sequenced("m2", 2)]],
      pageParams: [null],
    });

    mergeMessagesIntoCache(queryClient, [sequenced("m2", 2), sequenced("m4", 4), sequenced("m3", 3)]);

    const data = queryClient.getQueryData<{ pages: Message[][] }>([
      "messages",
      "conversation-1",
    ]);
    expect(data?.pages[0].map((item) => item.id)).toEqual(["m2", "m3", "m4"]);
  });
});
