import { NextResponse } from "next/server";
import {
  getLeaderboardStore,
  LEADERBOARD_LIMIT,
  sanitizeNickname,
  validateScore,
} from "@/lib/leaderboard/store";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = { "Cache-Control": "no-store, max-age=0" };
const SUBMIT_COOLDOWN_MS = 2_500;

const globalForRateLimit = globalThis as unknown as {
  __awLeaderboardCooldown?: Map<string, number>;
};

function getClientKey(request: Request): string {
  const fwd = request.headers.get("x-forwarded-for");
  if (fwd) {
    const first = fwd.split(",")[0]?.trim();
    if (first) return first;
  }
  return request.headers.get("x-real-ip")?.trim() || "unknown";
}

function isRateLimited(clientKey: string): boolean {
  if (!globalForRateLimit.__awLeaderboardCooldown) {
    globalForRateLimit.__awLeaderboardCooldown = new Map();
  }
  const map = globalForRateLimit.__awLeaderboardCooldown;
  const now = Date.now();
  const prev = map.get(clientKey);
  if (prev !== undefined && now - prev < SUBMIT_COOLDOWN_MS) {
    return true;
  }
  map.set(clientKey, now);
  if (map.size > 500) {
    const cutoff = now - SUBMIT_COOLDOWN_MS * 10;
    for (const [k, ts] of map) {
      if (ts < cutoff) map.delete(k);
    }
  }
  return false;
}

export async function GET() {
  try {
    const store = getLeaderboardStore();
    const entries = await store.getTop(LEADERBOARD_LIMIT);
    return NextResponse.json(
      {
        entries,
        persistent: store.backend === "upstash",
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch {
    return NextResponse.json(
      { entries: [], persistent: false, error: "leaderboard unavailable" },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }
}

export async function POST(request: Request) {
  try {
    const clientKey = getClientKey(request);
    if (isRateLimited(clientKey)) {
      return NextResponse.json(
        { error: "too many submissions, please wait a moment" },
        { status: 429, headers: NO_STORE_HEADERS }
      );
    }

    let body: Record<string, unknown> | null = null;
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return NextResponse.json(
        { error: "invalid json payload" },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const name = sanitizeNickname(body?.name);
    if (!name) {
      return NextResponse.json(
        {
          error:
            "nickname must be 2-16 characters (letters, numbers, spaces, _, -, .)",
        },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const score = validateScore(body?.score, body?.durationMs);
    if (score === null) {
      return NextResponse.json(
        { error: "invalid score" },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const store = getLeaderboardStore();
    const result = await store.submit(name, score);

    return NextResponse.json(
      {
        ...result,
        persistent: store.backend === "upstash",
      },
      { status: 201, headers: NO_STORE_HEADERS }
    );
  } catch {
    return NextResponse.json(
      { error: "failed to save score" },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }
}
