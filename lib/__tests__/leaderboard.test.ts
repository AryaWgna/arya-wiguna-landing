import { describe, expect, it } from "vitest";
import {
  LocalLeaderboardStore,
  sanitizeNickname,
  validateScore,
} from "../leaderboard/store";

describe("sanitizeNickname", () => {
  it("accepts valid nicknames and normalizes whitespace", () => {
    expect(sanitizeNickname("  Arya   Wiguna  ")).toBe("Arya Wiguna");
    expect(sanitizeNickname("budi_99")).toBe("budi_99");
    expect(sanitizeNickname("Rina.K-01")).toBe("Rina.K-01");
  });

  it("strips angle brackets and rejects invalid characters or lengths", () => {
    expect(sanitizeNickname("A")).toBeNull();
    expect(sanitizeNickname("   ")).toBeNull();
    expect(sanitizeNickname("a".repeat(17))).toBeNull();
    expect(sanitizeNickname("bad@name!")).toBeNull();
    expect(sanitizeNickname("<script>")).toBe("script");
    expect(sanitizeNickname(12345)).toBeNull();
  });
});

describe("validateScore", () => {
  it("accepts plausible scores and floors decimals", () => {
    expect(validateScore(120)).toBe(120);
    expect(validateScore(99.9)).toBe(99);
    expect(validateScore(300, 5000)).toBe(300);
  });

  it("rejects zero, negative, non-finite, excessive, or impossibly fast scores", () => {
    expect(validateScore(0)).toBeNull();
    expect(validateScore(-5)).toBeNull();
    expect(validateScore(Number.NaN)).toBeNull();
    expect(validateScore(200_000)).toBeNull();
    expect(validateScore(5000, 1000)).toBeNull();
    expect(validateScore(100, -10)).toBeNull();
  });
});

describe("LocalLeaderboardStore", () => {
  it("ranks scores descending and caps returned leaderboard at Top 10", async () => {
    const store = new LocalLeaderboardStore(false);

    for (let i = 1; i <= 12; i++) {
      await store.submit(`Player ${i}`, i * 100);
    }

    const top = await store.getTop();
    expect(top).toHaveLength(10);
    expect(top[0].name).toBe("Player 12");
    expect(top[0].score).toBe(1200);
    expect(top[9].name).toBe("Player 3");
    expect(top[9].score).toBe(300);

    // Submitting a score lower than #10 returns madeTop10 = false
    const outside = await store.submit("LowScore", 50);
    expect(outside.madeTop10).toBe(false);
    expect(outside.rank).toBeNull();
    expect(outside.entries).toHaveLength(10);

    // Submitting a new #1 returns rank = 1 and madeTop10 = true
    const champ = await store.submit("Champion", 9999);
    expect(champ.madeTop10).toBe(true);
    expect(champ.rank).toBe(1);
    expect(champ.entries[0].name).toBe("Champion");
  });
});
