import { createServer } from "http";
import next from "next";
import { Server } from "socket.io";
import {
  loadBoxes,
  saveBoxesSync,
  scheduleSave,
  TOTAL_BOXES,
  type BoxOwner,
} from "./src/lib/boxStore";

const dev = process.env.NODE_ENV !== "production";
// Do not read HOSTNAME from the shell: on Windows and Git Bash it is the
// machine name, not the address the server should bind to.
const hostname = "localhost";
// PORT may be unset or "0", which would pick a random port.
const port = Number(process.env.PORT) || 3000;

const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();

app.prepare().then(() => {
  const boxes: BoxOwner[] = loadBoxes();

  const httpServer = createServer((req, res) => {
    handle(req, res);
  });

  // Next serves its dev HMR websocket on /_next/hmr. Without this listener the
  // upgrade is dropped by Socket.IO and the page never hydrates in dev.
  // Next ignores paths it does not own, so Socket.IO keeps /socket.io.
  const upgradeHandler = app.getUpgradeHandler();
  httpServer.on("upgrade", (req, socket, head) => {
    if (req.url && req.url.startsWith("/socket.io")) return;
    upgradeHandler(req, socket as never, head as never);
  });

  const io = new Server(httpServer, {
    cors: {
      origin: "*",
    },
  });

  // engine.clientsCount also counts half-open browsers that never finished the
  // Socket.IO handshake, so count real connected sockets instead.
  const onlineCount = () => io.of("/").sockets.size;

  // Box ids claimed by one browser. The browser sends the same id with every
  // claim, so it can only release boxes it claimed itself.
  const boxesOwnedBy = (clientId: string) => {
    const owned: number[] = [];
    for (let i = 0; i < boxes.length; i++) {
      if (boxes[i]?.ownerId === clientId) owned.push(i);
    }
    return owned;
  };

  io.on("connection", (socket) => {
    // Send full initial state and current online user count to the newly connected client
    socket.emit("init", {
      boxes: boxes.map((box) => box?.name ?? null),
      onlineUsers: onlineCount(),
    });

    // Notify everyone of updated online user count
    io.emit("users-count", onlineCount());

    socket.on(
      "boxes_i_own",
      (payload: { clientId?: string }, ack?: (owned: number[]) => void) => {
        const clientId = typeof payload?.clientId === "string" ? payload.clientId : "";
        ack?.(clientId ? boxesOwnedBy(clientId) : []);
      }
    );

    socket.on(
      "claim_box",
      (
        payload: { boxId: number; username: string; clientId: string },
        ack?: (result: { ok: boolean; reason?: string }) => void
      ) => {
        const { boxId, username, clientId } = payload ?? {};

        if (
          typeof boxId !== "number" ||
          !Number.isInteger(boxId) ||
          boxId < 0 ||
          boxId >= TOTAL_BOXES ||
          typeof username !== "string" ||
          typeof clientId !== "string" ||
          clientId.length < 8 ||
          clientId.length > 64
        ) {
          return ack?.({ ok: false });
        }

        const trimmedName = username.trim().slice(0, 30);
        if (!trimmedName) return ack?.({ ok: false });

        // One box per person: a browser that already owns a box cannot take another.
        if (boxesOwnedBy(clientId).length > 0) {
          return ack?.({ ok: false, reason: "already-claimed" });
        }

        // Only claim if still unclaimed (prevents race conditions).
        if (boxes[boxId] !== null) {
          return ack?.({ ok: false });
        }

        boxes[boxId] = { name: trimmedName, ownerId: clientId };
        scheduleSave(boxes);
        io.emit("box-updated", { boxId, username: trimmedName });
        ack?.({ ok: true });
      }
    );

    socket.on(
      "release_box",
      (
        payload: { boxId: number; clientId: string },
        ack?: (result: { ok: boolean }) => void
      ) => {
        const { boxId, clientId } = payload ?? {};

        if (
          typeof boxId !== "number" ||
          !Number.isInteger(boxId) ||
          boxId < 0 ||
          boxId >= TOTAL_BOXES ||
          typeof clientId !== "string" ||
          !clientId
        ) {
          return ack?.({ ok: false });
        }

        const box = boxes[boxId];
        // Only the browser that claimed a box may clear it. Old entries have
        // no owner, so nobody can clear them.
        if (box === null || box.ownerId === null || box.ownerId !== clientId) {
          return ack?.({ ok: false });
        }

        boxes[boxId] = null;
        scheduleSave(boxes);
        io.emit("box-updated", { boxId, username: null });
        ack?.({ ok: true });
      }
    );

    socket.on("disconnect", () => {
      // Read the count after the socket is removed from the namespace.
      setTimeout(() => io.emit("users-count", onlineCount()), 0);
    });
  });

  const shutdown = () => {
    saveBoxesSync(boxes);
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  httpServer.listen(port, () => {
    console.log(`> Ready on http://${hostname}:${port}`);
  });
});
