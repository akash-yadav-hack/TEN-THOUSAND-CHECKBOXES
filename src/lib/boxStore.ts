import fs from "fs";
import path from "path";

export const TOTAL_BOXES = 10_000;

/**
 * A claimed box keeps the display name and the browser that claimed it.
 * ownerId is null for names that were saved before ownership existed: those
 * stay permanent, because no browser can prove it owns them.
 */
export type BoxOwner = { name: string; ownerId: string | null } | null;

const STATE_FILE = path.join(process.cwd(), "state.json");
let saveTimer: NodeJS.Timeout | null = null;

/**
 * Loads the 10,000-box state from state.json on startup.
 * If state.json doesn't exist or is invalid, initializes 10,000 unchecked (null) boxes.
 */
export function loadBoxes(): BoxOwner[] {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const raw = fs.readFileSync(STATE_FILE, "utf-8");
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length === TOTAL_BOXES) {
        // Old files hold plain names; convert them to the current shape.
        return parsed.map((entry): BoxOwner => {
          if (entry === null) return null;
          if (typeof entry === "string") return { name: entry, ownerId: null };
          if (typeof entry === "object" && typeof entry.name === "string") {
            return {
              name: entry.name,
              ownerId: typeof entry.ownerId === "string" ? entry.ownerId : null,
            };
          }
          return null;
        });
      }
    }
  } catch (err) {
    console.error("Failed to read state.json, initializing fresh state:", err);
  }

  const initial: BoxOwner[] = Array(TOTAL_BOXES).fill(null);
  saveBoxesSync(initial);
  return initial;
}

/**
 * Debounced save to state.json so rapid clicks don't thrash the disk.
 */
export function scheduleSave(boxes: BoxOwner[], delayMs = 500): void {
  if (saveTimer) {
    clearTimeout(saveTimer);
  }
  saveTimer = setTimeout(() => {
    saveTimer = null;
    fs.writeFile(STATE_FILE, JSON.stringify(boxes), (err) => {
      if (err) {
        console.error("Failed to save state.json:", err);
      }
    });
  }, delayMs);
}

/**
 * Synchronous save used on initialization and graceful server shutdown.
 */
export function saveBoxesSync(boxes: BoxOwner[]): void {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  try {
    fs.writeFileSync(STATE_FILE, JSON.stringify(boxes), "utf-8");
  } catch (err) {
    console.error("Failed to synchronously save state.json:", err);
  }
}
