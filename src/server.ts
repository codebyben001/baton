import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { streamSSE } from "hono/streaming";
import { watch } from "chokidar";
import { readFileSync } from "node:fs";
import { EventEmitter } from "node:events";
import type { Board } from "./store.js";
const host = "127.0.0.1:4178";
export function localApp(board: Board, bus: EventEmitter) {
  const app = new Hono();
  app.use("*", async (c, next) => {
    if (
      c.req.header("host") !== host ||
      ![undefined, "http://" + host].includes(c.req.header("origin")) ||
      !["GET", "HEAD"].includes(c.req.method)
    )
      return c.text("Forbidden", 403);
    c.header("Cache-Control", "no-store");
    c.header("X-Content-Type-Options", "nosniff");
    c.header(
      "Content-Security-Policy",
      "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
    );
    await next();
  });
  app.get("/events", (c) =>
    streamSSE(c, async (stream) => {
      let last = "";
      const send = () => {
        let data: string;
        try {
          data = JSON.stringify(board.dashboard());
        } catch {
          data = "null";
        }
        if (data !== last) {
          last = data;
          void stream.writeSSE({ data });
        }
      };
      await new Promise<void>((resolve) => {
        const tick = setInterval(send, 15000);
        bus.on("update", send);
        stream.onAbort(() => {
          clearInterval(tick);
          bus.off("update", send);
          resolve();
        });
        send();
      });
    }),
  );
  app.get("*", (c) => {
    const file = c.req.path === "/" ? "index.html" : c.req.path.slice(1);
    if (
      file !== "index.html" &&
      !/^assets\/[A-Za-z0-9_-]+\.(js|css)$/.test(file)
    )
      return c.notFound();
    try {
      return new Response(
        readFileSync(new URL("./web/" + file, import.meta.url)),
        {
          headers: {
            "content-type": file.endsWith(".html")
              ? "text/html"
              : file.endsWith(".css")
                ? "text/css"
                : "text/javascript",
          },
        },
      );
    } catch {
      return c.notFound();
    }
  });
  return app;
}
export function serveBoard(board: Board) {
  board.dashboard();
  const bus = new EventEmitter();
  const watcher = watch(board.jobs, {
    depth: 2,
    followSymlinks: false,
    ignored: (p) => {
      const a = p.slice(board.jobs.length + 1).split("/");
      return (
        a.length > 1 &&
        (a[1] !== ".baton" ||
          (a.length > 2 && !["STATUS.md", "ANSWERS.md"].includes(a[2])))
      );
    },
  });
  watcher.on("all", () => bus.emit("update"));
  const server = serve(
    { fetch: localApp(board, bus).fetch, hostname: "127.0.0.1", port: 4178 },
    () => console.log("http://" + host),
  );
  server.on("error", () => {
    console.error("Local dashboard unavailable");
    process.exit(1);
  });
}
