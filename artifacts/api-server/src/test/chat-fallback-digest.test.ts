import { describe, expect, it } from "vitest";
import {
  groupChatFallbackEntries,
  type ResolvedChatFallbackEntry,
} from "../lib/backgroundJobs.js";
import { chatMessageFallbackDigestEmail } from "../lib/email.js";

function entry(overrides: Partial<ResolvedChatFallbackEntry> = {}): ResolvedChatFallbackEntry {
  return {
    participantId: "participant-1",
    conversationId: "conversation-1",
    unreadSince: new Date("2026-08-26T12:00:00.000Z"),
    recipientEmail: "manager@example.com",
    lang: "en",
    jobRef: "HD-0030",
    viewUrl: "https://hasiaruba.com/org/requests/assignment-1",
    ...overrides,
  };
}

describe("chat fallback digest", () => {
  it("groups multiple conversations into one email per normalized recipient", () => {
    const groups = groupChatFallbackEntries([
      entry(),
      entry({
        participantId: "participant-2",
        conversationId: "conversation-2",
        recipientEmail: "Manager@Example.com",
        jobRef: "HD-0031",
        viewUrl: "https://hasiaruba.com/org/requests/assignment-2",
      }),
    ]);

    expect(groups).toHaveLength(1);
    expect(groups[0].entries).toHaveLength(2);
    expect(groups[0].items).toEqual([
      {
        jobRef: "HD-0030",
        viewUrl: "https://hasiaruba.com/org/requests/assignment-1",
      },
      {
        jobRef: "HD-0031",
        viewUrl: "https://hasiaruba.com/org/requests/assignment-2",
      },
    ]);
  });

  it("deduplicates duplicate participant rows for the same conversation link", () => {
    const groups = groupChatFallbackEntries([
      entry(),
      entry({ participantId: "participant-duplicate" }),
    ]);

    expect(groups[0].entries).toHaveLength(2);
    expect(groups[0].items).toHaveLength(1);
  });

  it("renders every job reference and secure link without message content", () => {
    const html = chatMessageFallbackDigestEmail("en", [
      { jobRef: "HD-0030", viewUrl: "https://hasiaruba.com/org/requests/assignment-1" },
      { jobRef: "HD-0034", viewUrl: "https://hasiaruba.com/org/requests/assignment-2" },
    ]);

    expect(html).toContain("2 conversations");
    expect(html).toContain("HD-0030");
    expect(html).toContain("HD-0034");
    expect(html).toContain("https://hasiaruba.com/org/requests/assignment-1");
    expect(html).toContain("https://hasiaruba.com/org/requests/assignment-2");
    expect(html).not.toContain("customer message body");
  });
});