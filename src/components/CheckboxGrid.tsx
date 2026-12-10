"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import { useVirtualizer } from "@tanstack/react-virtual";

const TOTAL_BOXES = 10_000;
const TILE = 32; // px, matches h-8 w-8
const GAP = 8; // px, matches gap-2
const ROW_HEIGHT = TILE + GAP;
const DEFAULT_COLUMNS = 20;
const LAST_NAME_KEY = "10k_checkboxes_last_name";
const CLIENT_ID_KEY = "10k_checkboxes_client_id";

function readClientId(): string {
  let id = localStorage.getItem(CLIENT_ID_KEY);
  if (!id || id.length < 8) {
    id =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `c${Date.now()}${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(CLIENT_ID_KEY, id);
  }
  return id;
}

export default function CheckboxGrid() {
  const [boxes, setBoxes] = useState<(string | null)[]>(() =>
    Array(TOTAL_BOXES).fill(null)
  );
  // Box ids this browser claimed. Only these can be unchecked.
  const [myBoxes, setMyBoxes] = useState<Set<number>>(() => new Set());
  const [onlineUsers, setOnlineUsers] = useState<number>(1);
  const [connected, setConnected] = useState<boolean>(false);
  const [columns, setColumns] = useState<number>(DEFAULT_COLUMNS);

  // Name popup state when clicking an unchecked box
  const [pendingBoxIndex, setPendingBoxIndex] = useState<number | null>(null);
  const [nameInput, setNameInput] = useState<string>("");

  // Shown when someone tries to check a second box.
  const [notice, setNotice] = useState<string | null>(null);

  // Single shared floating tooltip for locked boxes
  const [tooltip, setTooltip] = useState<{
    name: string;
    hint: string;
    x: number;
    y: number;
  } | null>(null);

  const socketRef = useRef<Socket | null>(null);
  const clientIdRef = useRef<string>("");
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);

  const totalRows = Math.ceil(TOTAL_BOXES / columns);

  useEffect(() => {
    const savedName = localStorage.getItem(LAST_NAME_KEY);
    if (savedName) {
      setNameInput(savedName);
    }

    const clientId = readClientId();
    clientIdRef.current = clientId;

    const socket = io();
    socketRef.current = socket;

    socket.on("connect", () => {
      setConnected(true);
      // Ask the server which boxes this browser already owns (for example
      // after a reload or a new visit).
      socket.emit(
        "boxes_i_own",
        { clientId },
        (owned: number[]) => {
          if (Array.isArray(owned)) setMyBoxes(new Set(owned));
        }
      );
    });

    socket.on("disconnect", () => {
      setConnected(false);
    });

    socket.on(
      "init",
      (data: { boxes: (string | null)[]; onlineUsers: number }) => {
        if (Array.isArray(data.boxes) && data.boxes.length === TOTAL_BOXES) {
          setBoxes(data.boxes);
        }
        if (typeof data.onlineUsers === "number") {
          setOnlineUsers(data.onlineUsers);
        }
      }
    );

    socket.on(
      "box-updated",
      (data: { boxId: number; username: string | null }) => {
        setBoxes((prev) => {
          if (prev[data.boxId] === data.username) return prev;
          const next = [...prev];
          next[data.boxId] = data.username;
          return next;
        });
      }
    );

    socket.on("users-count", (count: number) => {
      setOnlineUsers(count);
    });

    return () => {
      socket.disconnect();
    };
  }, []);

  useEffect(() => {
    if (pendingBoxIndex !== null) {
      setTimeout(() => nameInputRef.current?.focus(), 0);
    }
  }, [pendingBoxIndex]);

  useEffect(() => {
    if (notice === null) return;
    const timer = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  // Fit as many 32px tiles as the screen allows, so the grid also works on phones.
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    const update = () => {
      const available = el.clientWidth - 32; // px-4 on both sides
      const fit = Math.floor((available + GAP) / (TILE + GAP));
      const next = Math.min(DEFAULT_COLUMNS, Math.max(4, fit));
      setColumns((prev) => (prev === next ? prev : next));
    };

    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const rowVirtualizer = useVirtualizer({
    count: totalRows,
    getScrollElement: () => scrollContainerRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 8,
  });

  const totalChecked = useMemo(() => {
    let total = 0;
    for (let i = 0; i < boxes.length; i++) {
      if (boxes[i] !== null) total++;
    }
    return total;
  }, [boxes]);

  const progressPct = ((totalChecked / TOTAL_BOXES) * 100).toFixed(1);
  const myCount = myBoxes.size;
  const gridWidth = columns * TILE + (columns - 1) * GAP;

  const showTooltipForBox = (
    e: React.MouseEvent<HTMLElement>,
    name: string,
    hint: string
  ) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setTooltip({
      name,
      hint,
      x: rect.left + rect.width / 2,
      y: rect.top - 8,
    });
  };

  const releaseBox = (index: number) => {
    if (!socketRef.current) return;
    socketRef.current.emit(
      "release_box",
      { boxId: index, clientId: clientIdRef.current },
      (result?: { ok: boolean }) => {
        if (result?.ok) {
          setMyBoxes((prev) => {
            const next = new Set(prev);
            next.delete(index);
            return next;
          });
        }
      }
    );
  };

  const handleBoxClick = (
    e: React.MouseEvent<HTMLButtonElement>,
    index: number
  ) => {
    const checkedBy = boxes[index];

    if (checkedBy !== null) {
      if (myBoxes.has(index)) {
        setTooltip(null);
        releaseBox(index);
      } else {
        showTooltipForBox(e, checkedBy, "Claimed");
      }
      return;
    }

    // One box per person.
    if (myBoxes.size > 0) {
      setNotice("You can check only one box. Click your green box to remove it first.");
      return;
    }

    setPendingBoxIndex(index);
  };

  const handleConfirmName = (e: React.FormEvent) => {
    e.preventDefault();
    if (pendingBoxIndex === null || !socketRef.current) return;

    const trimmed = nameInput.trim().slice(0, 30);
    if (!trimmed) return;

    localStorage.setItem(LAST_NAME_KEY, trimmed);

    const boxId = pendingBoxIndex;
    setPendingBoxIndex(null);

    socketRef.current.emit(
      "claim_box",
      { boxId, username: trimmed, clientId: clientIdRef.current },
      (result?: { ok: boolean; reason?: string }) => {
        if (result?.ok) {
          setMyBoxes((prev) => new Set(prev).add(boxId));
        } else if (result?.reason === "already-claimed") {
          setNotice(
            "You already checked a box. Click your green box to remove it first."
          );
          // Sync in case another tab of this browser owns a box.
          socketRef.current?.emit(
            "boxes_i_own",
            { clientId: clientIdRef.current },
            (owned: number[]) => {
              if (Array.isArray(owned)) setMyBoxes(new Set(owned));
            }
          );
        }
      }
    );
  };

  return (
    <div className="flex h-dvh flex-col bg-[#FAF7F2] text-stone-800 selection:bg-emerald-200/60">
      {/* Top Dashboard */}
      <header className="border-b border-stone-200/80 bg-white/90 px-4 pb-3 pt-4 shadow-2xs backdrop-blur-md">
        <div className="mx-auto flex max-w-5xl flex-wrap items-start justify-between gap-x-4 gap-y-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center rounded-full bg-stone-900 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-white">
                10,000 boxes
              </span>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${
                  connected
                    ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200"
                    : "bg-amber-50 text-amber-700 ring-1 ring-amber-200"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    connected
                      ? "bg-emerald-500"
                      : "bg-amber-500"
                  }`}
                />
                {connected ? "Live now" : "Connecting..."}
              </span>
            </div>

            <h1 className="mt-2 text-xl font-extrabold leading-tight tracking-tight text-stone-900 sm:text-2xl">
              One box each. Ten thousand together.
            </h1>
            <p className="mt-1 max-w-xl text-[11px] leading-relaxed text-stone-500 sm:text-[13px]">
              Every box is one person who showed up. Pick an open box, sign your
              name, and watch the wall fill up — one check at a time.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs sm:gap-3 sm:text-sm">
            <div className="rounded-xl border border-stone-200 bg-[#FAF7F2] px-3 py-1.5">
              <div className="text-[10px] font-medium uppercase tracking-wider text-stone-400">
                Signed
              </div>
              <div className="font-semibold text-stone-900">
                {totalChecked.toLocaleString()}
                <span className="font-normal text-stone-400"> / 10,000</span>
              </div>
            </div>

            <div className="rounded-xl border border-stone-200 bg-[#FAF7F2] px-3 py-1.5">
              <div className="text-[10px] font-medium uppercase tracking-wider text-stone-400">
                Here now
              </div>
              <div className="font-semibold text-emerald-700">
                {onlineUsers}
              </div>
            </div>

            {myCount > 0 && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5">
                <div className="text-[10px] font-medium uppercase tracking-wider text-emerald-600">
                  Your box
                </div>
                <div className="font-semibold text-emerald-800">
                  {myCount}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Community Progress Bar */}
        <div className="mx-auto mt-3 max-w-5xl">
          <div className="mb-1 flex items-center justify-between text-[10px] font-medium uppercase tracking-wider text-stone-400">
            <span>Community progress</span>
            <span className="tabular-nums">{progressPct}% filled</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-stone-200">
            <div
              className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-emerald-600 transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>
      </header>

      {/* Virtualized 10K Grid */}
      <main
        ref={scrollContainerRef}
        className="flex-1 overflow-auto px-4 py-6 sm:py-8"
      >
        <div
          className="relative mx-auto"
          style={{
            height: `${rowVirtualizer.getTotalSize()}px`,
            width: `${gridWidth}px`,
          }}
        >
          {rowVirtualizer.getVirtualItems().map((virtualRow) => {
            const rowIndex = virtualRow.index;
            const startIdx = rowIndex * columns;

            return (
              <div
                key={virtualRow.key}
                className="absolute left-0 top-0 flex"
                style={{
                  height: `${virtualRow.size}px`,
                  gap: `${GAP}px`,
                  transform: `translateY(${virtualRow.start}px)`,
                }}
              >
                {Array.from({ length: columns }).map((_, colIdx) => {
                  const boxIndex = startIdx + colIdx;
                  if (boxIndex >= TOTAL_BOXES) return null;
                  const checkedBy = boxes[boxIndex];
                  const isChecked = checkedBy !== null;
                  const isMine = myBoxes.has(boxIndex);

                  return (
                    <button
                      key={boxIndex}
                      type="button"
                      role="checkbox"
                      aria-checked={isChecked}
                      onClick={(e) => handleBoxClick(e, boxIndex)}
                      onMouseEnter={(e) => {
                        if (checkedBy !== null) {
                          showTooltipForBox(
                            e,
                            checkedBy,
                            isMine ? "Yours · click to remove" : "Claimed"
                          );
                        }
                      }}
                      onMouseLeave={() => setTooltip(null)}
                      aria-label={
                        isChecked
                          ? `Box ${boxIndex + 1}, checked by ${checkedBy}${
                              isMine ? ", yours" : ""
                            }`
                          : `Box ${boxIndex + 1}, unchecked`
                      }
                      style={{ height: `${TILE}px`, width: `${TILE}px` }}
                      className={`flex shrink-0 items-center justify-center rounded-lg border transition-all duration-150 ${
                        isMine
                          ? "border-emerald-600 bg-emerald-600 text-white shadow-xs hover:bg-emerald-700"
                          : isChecked
                            ? "border-emerald-500 bg-emerald-50 text-emerald-600 shadow-xs hover:bg-emerald-100"
                            : "border-stone-200 bg-white text-transparent shadow-2xs hover:scale-105 hover:border-stone-300 hover:bg-stone-50"
                      }`}
                    >
                      {isChecked && (
                        <svg
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth={3}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          className="h-4 w-4"
                        >
                          <polyline points="20 6 9 17 4 12" />
                        </svg>
                      )}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      </main>

      {/* Legend and tips */}
      <footer className="border-t border-stone-200/80 bg-white/90 px-4 py-2 backdrop-blur-md">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-x-4 gap-y-1.5 text-[11px] text-stone-500">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-[3px] border border-stone-300 bg-white" />
              Open
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-[3px] border border-emerald-500 bg-emerald-50" />
              Signed
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-[3px] border border-emerald-700 bg-emerald-600" />
              Yours
            </span>
          </div>
          <span className="text-stone-400">
            One box per person. Tap a signed box to see the name.
          </span>
        </div>
      </footer>

      {/* One-box notice */}
      {notice && (
        <div
          role="status"
          className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex justify-center px-4"
        >
          <div className="rounded-full bg-stone-900 px-4 py-2 text-xs font-medium text-white shadow-lg">
            {notice}
          </div>
        </div>
      )}

      {/* Single Shared Floating Tooltip */}
      {tooltip && (
        <div
          className="pointer-events-none fixed z-40 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-md bg-stone-900 px-2 py-0.5 text-[11px] font-medium text-white shadow-md"
          style={{ left: tooltip.x, top: tooltip.y }}
        >
          {tooltip.name}
          <span className="ml-1 font-normal text-stone-300">
            · {tooltip.hint}
          </span>
        </div>
      )}

      {/* Name Popup Modal */}
      {pendingBoxIndex !== null && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/30 p-4 backdrop-blur-xs"
          onClick={() => setPendingBoxIndex(null)}
        >
          <form
            onSubmit={handleConfirmName}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl border border-stone-200 bg-white p-5 shadow-xl"
          >
            <h2 className="text-base font-semibold text-stone-900">
              Sign box #{pendingBoxIndex + 1}
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-stone-500">
              Add your name to this box. You get one box only, and it is yours —
              you can remove it later from this browser. Nobody else can change
              it.
            </p>
            <input
              ref={nameInputRef}
              type="text"
              maxLength={30}
              required
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              placeholder="Your name..."
              className="mt-3 w-full rounded-lg border border-stone-300 bg-[#FAF7F2] px-3 py-2 text-sm text-stone-900 placeholder-stone-400 focus:border-emerald-500 focus:outline-none"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingBoxIndex(null)}
                className="rounded-lg px-3 py-1.5 text-sm font-medium text-stone-500 hover:bg-stone-100 hover:text-stone-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-emerald-600 px-4 py-1.5 text-sm font-semibold text-white shadow-xs transition hover:bg-emerald-500"
              >
                Sign this box
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
