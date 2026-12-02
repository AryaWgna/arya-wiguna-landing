"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useFlyGame } from "@/hooks/useFlyGame";
import { useLang } from "@/components/providers";

const NICKNAME_KEY = "aw-fly-nickname";
const TOP_LIMIT = 10;

type LeaderboardEntry = {
  id: string;
  name: string;
  score: number;
  createdAt: number;
};

export function FlyGameModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { lang } = useLang();
  const isId = lang === "id";

  const {
    canvasRef,
    running,
    over,
    score,
    high,
    durationMs,
    runId,
    start,
    stop,
    setPointerY,
  } = useFlyGame();

  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [loadingBoard, setLoadingBoard] = useState(false);
  const [boardError, setBoardError] = useState<string | null>(null);

  const [nickname, setNickname] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submittedEntryId, setSubmittedEntryId] = useState<string | null>(null);
  const [submittedRank, setSubmittedRank] = useState<number | null>(null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(NICKNAME_KEY);
      if (saved) setNickname(saved);
    } catch {
      // ignore storage errors
    }
  }, []);

  const fetchLeaderboard = useCallback(async () => {
    setLoadingBoard(true);
    setBoardError(null);
    try {
      const res = await fetch(`/api/leaderboard?_ts=${Date.now()}`, {
        cache: "no-store",
      });
      if (!res.ok) {
        throw new Error("failed");
      }
      const data = (await res.json()) as { entries?: LeaderboardEntry[] };
      setEntries(Array.isArray(data.entries) ? data.entries : []);
    } catch {
      setBoardError(
        isId ? "Gagal memuat leaderboard." : "Could not load leaderboard."
      );
    } finally {
      setLoadingBoard(false);
    }
  }, [isId]);

  useEffect(() => {
    if (!open) {
      stop();
      return;
    }
    fetchLeaderboard();

    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (
        document.activeElement &&
        document.activeElement.tagName === "INPUT"
      ) {
        (document.activeElement as HTMLInputElement).blur();
        return;
      }
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose, stop, fetchLeaderboard]);

  // Reset submission status for each new run
  useEffect(() => {
    setSubmittedEntryId(null);
    setSubmittedRank(null);
    setSubmitError(null);
  }, [runId]);

  const handleStart = useCallback(() => {
    setSubmittedEntryId(null);
    setSubmittedRank(null);
    setSubmitError(null);
    start();
  }, [start]);

  const lowestTopScore =
    entries.length >= TOP_LIMIT ? entries[entries.length - 1].score : 0;
  const qualifiesForTop10 =
    over && score > 0 && (entries.length < TOP_LIMIT || score >= lowestTopScore);

  const handleSubmitScore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || submittedEntryId || score <= 0) return;

    const trimmed = nickname.trim();
    if (trimmed.length < 2 || trimmed.length > 16) {
      setSubmitError(
        isId
          ? "Nickname harus 2–16 karakter."
          : "Nickname must be 2–16 characters."
      );
      return;
    }

    setSubmitting(true);
    setSubmitError(null);

    try {
      const res = await fetch("/api/leaderboard", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: trimmed,
          score,
          durationMs,
        }),
      });

      const data = (await res.json()) as {
        entries?: LeaderboardEntry[];
        entry?: LeaderboardEntry;
        rank?: number | null;
        error?: string;
      };

      if (!res.ok) {
        setSubmitError(
          data.error ||
            (isId ? "Gagal menyimpan skor." : "Failed to save score.")
        );
        return;
      }

      if (Array.isArray(data.entries)) {
        setEntries(data.entries);
      }
      setSubmittedEntryId(data.entry?.id ?? "saved");
      setSubmittedRank(typeof data.rank === "number" ? data.rank : null);

      try {
        localStorage.setItem(NICKNAME_KEY, trimmed);
      } catch {
        // ignore storage errors
      }
    } catch {
      setSubmitError(
        isId
          ? "Koneksi bermasalah. Coba lagi."
          : "Network error. Please try again."
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (!open) return null;

  return (
    <div
      className="game-overlay"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="game-panel"
        role="dialog"
        aria-modal="true"
        aria-label="Fly Dodge Minigame"
      >
        <div className="game-head">
          <strong>FLY DODGE</strong>
          <button
            type="button"
            className="game-close-btn"
            onClick={onClose}
            aria-label={isId ? "Tutup game" : "Close game"}
          >
            ✕
          </button>
        </div>

        <div className="game-layout">
          <div className="game-stage">
            <canvas
              ref={canvasRef}
              className="game-canvas"
              onPointerMove={(e) => {
                if (running) setPointerY(e.clientY);
              }}
              onPointerDown={(e) => {
                if (!running) handleStart();
                else setPointerY(e.clientY);
              }}
            />

            <div className="game-hud">
              <span>
                {isId ? "Skor" : "Score"}: <strong>{score}</strong>
              </span>
              <span>
                {isId ? "Terbaikmu" : "Best"}: <strong>{high}</strong>
              </span>
              <span>
                {running
                  ? isId
                    ? "Bermain…"
                    : "Playing…"
                  : over
                    ? "Game Over"
                    : isId
                      ? "Siap"
                      : "Ready"}
              </span>
            </div>

            <div className="game-actions">
              {running ? (
                <button type="button" onClick={stop}>
                  {isId ? "Jeda" : "Pause"}
                </button>
              ) : (
                <button type="button" onClick={handleStart}>
                  {over
                    ? isId
                      ? "Main Lagi"
                      : "Restart"
                    : isId
                      ? "Mulai"
                      : "Start"}
                </button>
              )}
            </div>

            {over && qualifiesForTop10 && !submittedEntryId ? (
              <form
                className="game-submit"
                onSubmit={handleSubmitScore}
                noValidate
              >
                <div className="game-submit-header">
                  <span className="game-badge">TOP 10</span>
                  <span>
                    {isId
                      ? `Skor ${score}! Masukkan nickname untuk papan peringkat:`
                      : `Score ${score}! Enter your nickname for the leaderboard:`}
                  </span>
                </div>
                <div className="game-submit-row">
                  <input
                    type="text"
                    value={nickname}
                    onChange={(e) => {
                      setNickname(e.target.value);
                      if (submitError) setSubmitError(null);
                    }}
                    minLength={2}
                    maxLength={16}
                    placeholder={isId ? "Nickname kamu..." : "Your nickname..."}
                    aria-label={isId ? "Nickname" : "Nickname"}
                    autoComplete="nickname"
                    disabled={submitting}
                    className="game-nickname-input"
                  />
                  <button
                    type="submit"
                    className="game-submit-btn"
                    disabled={submitting || nickname.trim().length < 2}
                  >
                    {submitting
                      ? isId
                        ? "Menyimpan…"
                        : "Saving…"
                      : isId
                        ? "Simpan Skor"
                        : "Save Score"}
                  </button>
                </div>
                {submitError ? (
                  <p className="game-error" role="alert">
                    {submitError}
                  </p>
                ) : null}
              </form>
            ) : submittedEntryId ? (
              <p className="game-success" role="status">
                {submittedRank !== null
                  ? isId
                    ? `Tersimpan! Kamu masuk peringkat #${submittedRank} di Top 10.`
                    : `Saved! You ranked #${submittedRank} on the Top 10.`
                  : isId
                    ? "Skor terkirim, sedikit lagi masuk Top 10."
                    : "Score submitted — just outside the Top 10."}
              </p>
            ) : over ? (
              <p className="game-note">
                {entries.length >= TOP_LIMIT && score < lowestTopScore
                  ? isId
                    ? `Skor kamu ${score}. Lampaui ${lowestTopScore} untuk masuk Top 10!`
                    : `You scored ${score}. Beat ${lowestTopScore} to enter the Top 10!`
                  : isId
                    ? `Kamu bertahan hingga ${score} poin. Coba lagi!`
                    : `You dodged for ${score} points. Try again!`}
              </p>
            ) : (
              <p className="game-note">
                {isId
                  ? "Gerakkan dengan mouse / sentuh / geser. Hindari rintangan."
                  : "Move with mouse / touch / drag. Dodge the bars."}
              </p>
            )}
          </div>

          <aside
            className="game-leaderboard"
            aria-label={isId ? "Papan Peringkat Top 10" : "Top 10 Leaderboard"}
          >
            <div className="game-lb-head">
              <span>{isId ? "TOP 10 SKOR" : "TOP 10 SCORES"}</span>
              <button
                type="button"
                className="game-lb-refresh"
                onClick={fetchLeaderboard}
                disabled={loadingBoard}
                aria-label={isId ? "Muat ulang skor" : "Refresh scores"}
                title={isId ? "Muat ulang" : "Refresh"}
              >
                ↻
              </button>
            </div>

            {loadingBoard && entries.length === 0 ? (
              <p className="game-lb-empty">
                {isId ? "Memuat skor…" : "Loading scores…"}
              </p>
            ) : boardError && entries.length === 0 ? (
              <div className="game-lb-empty">
                <p>{boardError}</p>
                <button
                  type="button"
                  className="game-lb-retry"
                  onClick={fetchLeaderboard}
                >
                  {isId ? "Coba lagi" : "Retry"}
                </button>
              </div>
            ) : entries.length === 0 ? (
              <p className="game-lb-empty">
                {isId
                  ? "Belum ada skor. Jadilah yang pertama!"
                  : "No scores yet. Be the first!"}
              </p>
            ) : (
              <ol className="game-lb-list">
                {entries.map((entry, idx) => {
                  const rank = idx + 1;
                  const isYou = entry.id === submittedEntryId;
                  const rankClass =
                    rank === 1
                      ? "is-rank-1"
                      : rank === 2
                        ? "is-rank-2"
                        : rank === 3
                          ? "is-rank-3"
                          : "";
                  return (
                    <li
                      key={entry.id}
                      className={`game-lb-row ${rankClass} ${isYou ? "is-you" : ""}`}
                    >
                      <span className="game-lb-rank">#{rank}</span>
                      <span className="game-lb-name" title={entry.name}>
                        {entry.name}
                      </span>
                      <span className="game-lb-score">{entry.score}</span>
                    </li>
                  );
                })}
              </ol>
            )}
          </aside>
        </div>
      </div>
    </div>
  );
}
