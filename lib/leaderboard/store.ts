import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const LEADERBOARD_LIMIT = 10;
export const MAX_STORED_ENTRIES = 25;
export const NICKNAME_MIN_LEN = 2;
export const NICKNAME_MAX_LEN = 16;
export const MAX_REASONABLE_SCORE = 100_000;

export interface LeaderboardEntry {
  id: string;
  name: string;
  score: number;
  createdAt: number;
}

export interface LeaderboardSubmitResult {
  entries: LeaderboardEntry[];
  entry: LeaderboardEntry;
  rank: number | null;
  madeTop10: boolean;
}

export interface LeaderboardStore {
  readonly backend: "upstash" | "local";
  getTop(limit?: number): Promise<LeaderboardEntry[]>;
  submit(name: string, score: number): Promise<LeaderboardSubmitResult>;
}

const LEADERBOARD_FILE = path.join(
  process.cwd(),
  ".next",
  "cache",
  "fly-leaderboard.json"
);

// Disallow control chars, zero-width chars, and angle brackets; allow Unicode letters/marks/numbers + common punctuation
const DISALLOWED_CHARS_RE = /[\u0000-\u001F\u007F-\u009F\u200B-\u200D\uFEFF<>]/g;
const ALLOWED_NICKNAME_RE = /^[\p{L}\p{N} _.\-]+$/u;

export function sanitizeNickname(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw
    .replace(DISALLOWED_CHARS_RE, "")
    .replace(/\s+/g, " ")
    .trim();

  if (cleaned.length < NICKNAME_MIN_LEN || cleaned.length > NICKNAME_MAX_LEN) {
    return null;
  }

  if (!ALLOWED_NICKNAME_RE.test(cleaned)) {
    return null;
  }

  return cleaned;
}

export function validateScore(
  rawScore: unknown,
  rawDurationMs?: unknown
): number | null {
  if (typeof rawScore !== "number" || !Number.isFinite(rawScore)) {
    return null;
  }
  const score = Math.floor(rawScore);
  if (score < 1 || score > MAX_REASONABLE_SCORE) {
    return null;
  }

  // Optional sanity check against client-reported play duration.
  // In useFlyGame, score increases at ~60 points/second; allow generous tolerance
  // for frame timing jitter while blocking instant spoofed scores.
  if (rawDurationMs !== undefined) {
    if (typeof rawDurationMs !== "number" || !Number.isFinite(rawDurationMs)) {
      return null;
    }
    if (rawDurationMs < 0) return null;
    const maxPlausible = Math.ceil((rawDurationMs / 1000) * 80) + 40;
    if (score > maxPlausible) {
      return null;
    }
  }

  return score;
}

export function sortEntries(entries: LeaderboardEntry[]): LeaderboardEntry[] {
  return [...entries].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.createdAt - b.createdAt;
  });
}

function createEntryId(now: number): string {
  const rand = crypto.randomBytes(4).toString("hex");
  return `${now.toString(36)}-${rand}`;
}

function loadLocalEntries(): LeaderboardEntry[] {
  try {
    if (!fs.existsSync(LEADERBOARD_FILE)) return [];
    const raw = fs.readFileSync(LEADERBOARD_FILE, "utf8");
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return sortEntries(
      parsed.filter(
        (item): item is LeaderboardEntry =>
          item &&
          typeof item.id === "string" &&
          typeof item.name === "string" &&
          typeof item.score === "number" &&
          Number.isFinite(item.score) &&
          typeof item.createdAt === "number"
      )
    ).slice(0, MAX_STORED_ENTRIES);
  } catch {
    return [];
  }
}

function saveLocalEntries(entries: LeaderboardEntry[]): void {
  try {
    const dir = path.dirname(LEADERBOARD_FILE);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(
      LEADERBOARD_FILE,
      JSON.stringify(entries.slice(0, MAX_STORED_ENTRIES)),
      "utf8"
    );
  } catch {
    // ignore write errors on read-only filesystems
  }
}

export class LocalLeaderboardStore implements LeaderboardStore {
  readonly backend = "local" as const;
  private entries: LeaderboardEntry[];

  constructor(private readonly persistToDisk = true) {
    this.entries = persistToDisk ? loadLocalEntries() : [];
  }

  async getTop(limit = LEADERBOARD_LIMIT): Promise<LeaderboardEntry[]> {
    return sortEntries(this.entries).slice(0, limit);
  }

  async submit(name: string, score: number): Promise<LeaderboardSubmitResult> {
    const now = Date.now();
    const entry: LeaderboardEntry = {
      id: createEntryId(now),
      name,
      score,
      createdAt: now,
    };

    const sorted = sortEntries([...this.entries, entry]);
    this.entries = sorted.slice(0, MAX_STORED_ENTRIES);
    if (this.persistToDisk) {
      saveLocalEntries(this.entries);
    }

    const top = this.entries.slice(0, LEADERBOARD_LIMIT);
    const idx = top.findIndex((item) => item.id === entry.id);

    return {
      entries: top,
      entry,
      rank: idx >= 0 ? idx + 1 : null,
      madeTop10: idx >= 0,
    };
  }
}

export class UpstashLeaderboardStore implements LeaderboardStore {
  readonly backend = "upstash" as const;
  private readonly scoresKey = "leaderboard:fly_dodge:scores";
  private readonly metaKey = "leaderboard:fly_dodge:meta";

  constructor(
    private readonly url: string,
    private readonly token: string
  ) {}

  private async command(cmd: unknown[]): Promise<unknown> {
    const res = await fetch(this.url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(cmd),
      cache: "no-store",
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`Upstash error ${res.status}: ${text}`);
    }
    const data = JSON.parse(text) as { result?: unknown };
    return data?.result;
  }

  async getTop(limit = LEADERBOARD_LIMIT): Promise<LeaderboardEntry[]> {
    const idsRaw = await this.command([
      "ZREVRANGE",
      this.scoresKey,
      0,
      Math.max(0, limit - 1),
    ]);
    if (!Array.isArray(idsRaw) || idsRaw.length === 0) {
      return [];
    }

    const ids = idsRaw.filter((id): id is string => typeof id === "string");
    if (ids.length === 0) return [];

    const metasRaw = await this.command(["HMGET", this.metaKey, ...ids]);
    if (!Array.isArray(metasRaw)) return [];

    const entries: LeaderboardEntry[] = [];
    for (const raw of metasRaw) {
      if (typeof raw !== "string") continue;
      try {
        const parsed = JSON.parse(raw) as Partial<LeaderboardEntry>;
        if (
          typeof parsed.id === "string" &&
          typeof parsed.name === "string" &&
          typeof parsed.score === "number" &&
          typeof parsed.createdAt === "number"
        ) {
          entries.push({
            id: parsed.id,
            name: parsed.name,
            score: parsed.score,
            createdAt: parsed.createdAt,
          });
        }
      } catch {
        // skip malformed metadata entry
      }
    }

    return sortEntries(entries).slice(0, limit);
  }

  async submit(name: string, score: number): Promise<LeaderboardSubmitResult> {
    const now = Date.now();
    const entry: LeaderboardEntry = {
      id: createEntryId(now),
      name,
      score,
      createdAt: now,
    };

    await this.command(["ZADD", this.scoresKey, score, entry.id]);
    await this.command([
      "HSET",
      this.metaKey,
      entry.id,
      JSON.stringify(entry),
    ]);

    // Trim entries beyond MAX_STORED_ENTRIES so Redis storage stays bounded.
    const totalRaw = await this.command(["ZCARD", this.scoresKey]);
    const total = typeof totalRaw === "number" ? totalRaw : Number(totalRaw) || 0;
    if (total > MAX_STORED_ENTRIES) {
      const excessCount = total - MAX_STORED_ENTRIES;
      const toRemoveRaw = await this.command([
        "ZRANGE",
        this.scoresKey,
        0,
        excessCount - 1,
      ]);
      if (Array.isArray(toRemoveRaw) && toRemoveRaw.length > 0) {
        const removeIds = toRemoveRaw.filter(
          (id): id is string => typeof id === "string"
        );
        if (removeIds.length > 0) {
          await this.command(["ZREM", this.scoresKey, ...removeIds]);
          await this.command(["HDEL", this.metaKey, ...removeIds]);
        }
      }
    }

    const top = await this.getTop(LEADERBOARD_LIMIT);
    const idx = top.findIndex((item) => item.id === entry.id);

    return {
      entries: top,
      entry,
      rank: idx >= 0 ? idx + 1 : null,
      madeTop10: idx >= 0,
    };
  }
}

const globalForLeaderboard = globalThis as unknown as {
  __awLeaderboardStore?: LeaderboardStore;
};

export function resolveUpstashConfig(): { url: string; token: string } | null {
  const url =
    process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || "";
  const token =
    process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || "";
  if (url && token) {
    return { url, token };
  }
  return null;
}

export function getLeaderboardStore(): LeaderboardStore {
  if (globalForLeaderboard.__awLeaderboardStore) {
    return globalForLeaderboard.__awLeaderboardStore;
  }

  const upstash = resolveUpstashConfig();
  globalForLeaderboard.__awLeaderboardStore = upstash
    ? new UpstashLeaderboardStore(upstash.url, upstash.token)
    : new LocalLeaderboardStore(true);

  return globalForLeaderboard.__awLeaderboardStore;
}
