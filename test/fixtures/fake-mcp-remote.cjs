"use strict";

// Fake mcp-remote for bridge tests: replays the stderr signatures named in
// VW_TEST_SCRIPT (comma-separated: prompt, wait, proxy-up, auth-fail) with a
// short delay between lines (the bridge's matcher is line-buffered and
// order-sensitive), then exits 0.
const lines = {
  // Two lines, like the real mcp-remote: the prompt sentence, then the URL
  // on its own line (the bridge's URL capture must not assume same-line).
  prompt:
    "Please authorize this client by visiting:\n" +
    "https://example.test/authorize?request_id=fixture&client_id=abc",
  // A prompt whose URL never arrives (reformatted output, unparseable URL) —
  // the bridge's fallback must still record a `wait` marker.
  "prompt-no-url": "Please authorize this client by visiting:",
  wait: "Authentication required. Waiting for authorization...",
  // mcp-remote 0.18: ownership is settled by callback port before
  // connecting, and a follower prints only this until the owner's sign-in
  // lands (no "Authentication required", no prompt).
  follower:
    "[123] Another instance is running the sign-in for this server on port 12345",
  // mcp-remote 0.18's mid-session re-auth completes in place — no reconnect,
  // so no proxy-established line follows. The owner's ending, then a
  // follower's (its owner finished the sign-in).
  reauthorized: "[123] Re-authorized with the remote server",
  "follower-retry":
    "[123] Another instance is completing the sign-in; retrying with the tokens it writes",
  "proxy-up": "Proxy established successfully between local STDIO and remote",
  "auth-fail": "Error POSTing to endpoint (HTTP 401): Unauthorized",
};
// VW_TEST_REQUIRE_V1_PAIR=1: the bridge must have carried a legacy sign-in
// into mcp-remote-v1/ BEFORE spawning — the real mcp-remote reads its
// tokens at startup, so a pair that lands later is no use to it.
if (process.env.VW_TEST_REQUIRE_V1_PAIR === "1") {
  const fs = require("node:fs");
  const path = require("node:path");
  const { serverHash } = require("../../lib/common.js");
  const base =
    process.env.MCP_REMOTE_CONFIG_DIR ||
    path.join(require("node:os").homedir(), ".mcp-auth");
  const url = process.env.VIBEWATCH_MCP_URL || "https://api.vibewatch.io/mcp/";
  const missing = ["client_info", "tokens"].filter(
    (kind) =>
      !fs.existsSync(
        path.join(base, "mcp-remote-v1", `${serverHash(url)}_${kind}.json`)
      )
  );
  if (missing.length > 0) {
    process.stderr.write(
      `fake-mcp-remote: no ${missing.join(" or ")} in mcp-remote-v1 at startup\n`
    );
    process.exit(3);
  }
}
const script = (process.env.VW_TEST_SCRIPT || "").split(",").filter(Boolean);
const lineDelayMs = Number(process.env.VW_TEST_LINE_DELAY_MS || "100");
// A typo'd key would otherwise emit the literal line "undefined" and fail
// the test on an unrelated assertion — abort loudly instead. "open" is a
// behavior key, not a line: it calls the real vendored `open` package, so
// the tests can prove the BRIDGE's spawn carries the suppression shim (a
// shim-only unit test would keep passing with the --require wiring deleted).
const validKeys = [...Object.keys(lines), "open"];
const unknown = script.filter((key) => !validKeys.includes(key));
if (unknown.length > 0) {
  process.stderr.write(
    `fake-mcp-remote: unknown VW_TEST_SCRIPT key(s) ${unknown.join(", ")} — ` +
      `valid keys: ${validKeys.join(", ")}\n`
  );
  process.exit(2);
}
const exitCode = Number(process.env.VW_TEST_EXIT || "0");
// VW_TEST_FRAGMENT=1 delivers each payload in small non-line-aligned writes,
// forcing the bridge's stderr splitter through partial prompt/URL chunks.
const emit = (text) => {
  if (process.env.VW_TEST_FRAGMENT === "1") {
    for (let j = 0; j < text.length; j += 7) {
      process.stderr.write(text.slice(j, j + 7));
    }
    return;
  }
  process.stderr.write(text);
};
let i = 0;
// VW_TEST_HOLD_MS keeps the child alive after the script is exhausted —
// for tests that need bridge timers (the URL fallback) to fire while the
// child still runs, rather than being satisfied by the on-close path.
const holdMs = Number(process.env.VW_TEST_HOLD_MS || "0");
const tick = () => {
  if (i >= script.length) {
    if (holdMs > 0) {
      setTimeout(() => process.exit(exitCode), holdMs);
      return;
    }
    process.exit(exitCode);
  }
  const key = script[i];
  i++;
  if (key === "proxy-up" || key === "reauthorized" || key === "follower-retry") {
    // The real mcp-remote persists tokens BEFORE printing the
    // proxy-established line (and, in 0.18, before its in-place re-auth
    // lines — the owner's finishAuth, or the owner a follower waited on);
    // the bridge's marker retirement is conditional on exactly that (a
    // marker with no newer tokens is a NEWER phase's claim and must
    // survive), so the fake must model it.
    const { serverHash } = require("../../lib/common.js");
    const base =
      process.env.MCP_REMOTE_CONFIG_DIR ||
      require("node:path").join(require("node:os").homedir(), ".mcp-auth");
    const url = process.env.VIBEWATCH_MCP_URL || "https://api.vibewatch.io/mcp/";
    const dir = require("node:path").join(base, "mcp-remote-0.0.0");
    require("node:fs").mkdirSync(dir, { recursive: true });
    require("node:fs").writeFileSync(
      require("node:path").join(dir, `${serverHash(url)}_tokens.json`),
      "{}\n"
    );
  }
  if (key === "open") {
    import("open")
      .then(({ default: open }) => open("https://example.test/from-fake"))
      .catch((err) =>
        process.stderr.write(`fake-mcp-remote: open() failed: ${err}\n`)
      )
      .then(() => setTimeout(tick, lineDelayMs));
    return;
  }
  emit(`[${process.pid}] ${lines[key]}\n`);
  setTimeout(tick, lineDelayMs);
};
setTimeout(tick, lineDelayMs);
