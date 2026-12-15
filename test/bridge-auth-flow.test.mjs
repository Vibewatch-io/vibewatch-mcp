import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import os from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const { DEFAULT_URL, authMarkerPath, serverHash } = require("../lib/common.js");

// The real bridge run against a fake mcp-remote that replays auth stderr
// signatures (see test/fixtures/) — exercises the marker write/clear paths
// that the pure-unit tests can't reach.
const fixtures = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "fixtures"
);

function runBridge(tmp, script, extraEnv = {}) {
  const env = {
    ...process.env,
    MCP_REMOTE_CONFIG_DIR: tmp,
    VW_TEST_FAKE_MCP_REMOTE: path.join(fixtures, "fake-mcp-remote.cjs"),
    VW_TEST_SCRIPT: script,
    ...extraEnv,
  };
  delete env.VIBEWATCH_MCP_KEY;
  delete env.VIBEWATCH_MCP_URL;
  return spawnSync(
    process.execPath,
    [path.join(fixtures, "bridge-driver.cjs")],
    { encoding: "utf8", env, timeout: 30_000 }
  );
}

function markerFor(tmp) {
  const saved = process.env.MCP_REMOTE_CONFIG_DIR;
  process.env.MCP_REMOTE_CONFIG_DIR = tmp;
  try {
    return authMarkerPath(DEFAULT_URL);
  } finally {
    if (saved === undefined) delete process.env.MCP_REMOTE_CONFIG_DIR;
    else process.env.MCP_REMOTE_CONFIG_DIR = saved;
  }
}

test("bridge writes the marker when the authorize prompt appears", () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "vw-mcp-bridge-"));
  const result = runBridge(tmp, "prompt");
  assert.equal(result.status, 0);
  assert.ok(
    existsSync(markerFor(tmp)),
    "an opened-but-uncompleted prompt must leave a marker for the next spawn"
  );
});

test("bridge writes the marker on the shared-auth wait line too", () => {
  // The loser of a sign-in lockfile race never sees the authorize-URL
  // prompt, but the winner's tab is open — this spawn must count as the
  // one attempt as well.
  const tmp = mkdtempSync(path.join(os.tmpdir(), "vw-mcp-bridge-"));
  runBridge(tmp, "wait");
  assert.ok(existsSync(markerFor(tmp)));
});

test("bridge writes the marker on mcp-remote 0.18's follower line", () => {
  // A 0.18 follower never prints "Authentication required" — without this
  // line counting as an auth phase, a respawned follower whose owner's tab
  // went unanswered would leave no trace for the next spawn.
  const tmp = mkdtempSync(path.join(os.tmpdir(), "vw-mcp-bridge-"));
  runBridge(tmp, "follower");
  assert.ok(existsSync(markerFor(tmp)));
});

test("bridge carries a legacy sign-in into mcp-remote-v1 before spawning", () => {
  // The bridge's former mcp-remote (0.1.38) cached in mcp-remote-0.1.37/;
  // the bundled one reads only mcp-remote-v1/. An upgrade must not cost the
  // user a fresh browser sign-in.
  const tmp = mkdtempSync(path.join(os.tmpdir(), "vw-mcp-bridge-"));
  const hash = serverHash(DEFAULT_URL);
  const legacy = path.join(tmp, "mcp-remote-0.1.37");
  mkdirSync(legacy, { recursive: true });
  writeFileSync(path.join(legacy, `${hash}_client_info.json`), '{"client_id":"c"}');
  writeFileSync(path.join(legacy, `${hash}_tokens.json`), '{"access_token":"t"}');
  // The fake exits 3 unless the pair is already in mcp-remote-v1 when it
  // starts — carrying after the spawn would be too late for mcp-remote.
  const result = runBridge(tmp, "proxy-up", { VW_TEST_REQUIRE_V1_PAIR: "1" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /carried your existing Vibewatch sign-in over/);
  const v1 = path.join(tmp, "mcp-remote-v1");
  assert.equal(
    readFileSync(path.join(v1, `${hash}_tokens.json`), "utf8"),
    '{"access_token":"t"}'
  );
  assert.ok(statSync(path.join(v1, `${hash}_client_info.json`)).isFile());
  // Once carried, later spawns leave it alone.
  const again = runBridge(tmp, "proxy-up");
  assert.doesNotMatch(again.stderr, /carried your existing/);
});

for (const [name, script] of [
  ["the owner's", "proxy-up,prompt,reauthorized"],
  ["a follower's", "proxy-up,follower,follower-retry"],
]) {
  test(`a mid-session re-auth that completes in place (${name}) keeps the session`, () => {
    // mcp-remote 0.18 recovers a revoked/unrefreshable session without
    // reconnecting. The recovery line must close the auth phase like
    // proxy-up does, or the auth timer kills the recovered session.
    const tmp = mkdtempSync(path.join(os.tmpdir(), "vw-mcp-bridge-"));
    const result = runBridge(tmp, script, {
      VW_TEST_AUTH_WAIT_MS: "500",
      VW_TEST_HOLD_MS: "1500",
    });
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stderr, /not signed in|sign-in expired/);
    assert.equal(existsSync(markerFor(tmp)), false);
  });
}

test("a mid-session re-auth that never completes still ends on the auth timer", () => {
  // The control for the two above: same timing, no recovery line.
  const tmp = mkdtempSync(path.join(os.tmpdir(), "vw-mcp-bridge-"));
  const result = runBridge(tmp, "proxy-up,prompt", {
    VW_TEST_AUTH_WAIT_MS: "500",
    VW_TEST_HOLD_MS: "1500",
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /not signed in|sign-in expired/);
});

test("bridge clears the marker once the proxy comes up", () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "vw-mcp-bridge-"));
  const result = runBridge(tmp, "prompt,proxy-up");
  assert.equal(result.status, 0);
  assert.equal(
    existsSync(markerFor(tmp)),
    false,
    "a completed sign-in must lift the one-prompt cap"
  );
});

test("bridge with a completed prior session leaves no suppression for the next", () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "vw-mcp-bridge-"));
  runBridge(tmp, "prompt,proxy-up");
  // Next spawn: no marker → gate is clear → it must reach the (fake)
  // mcp-remote rather than exiting suppressed.
  const result = runBridge(tmp, "proxy-up");
  assert.equal(result.status, 0);
  assert.doesNotMatch(result.stderr, /already opened and never completed/);
});

test("bridge auth-failure exit still prints guidance (regression)", () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "vw-mcp-bridge-"));
  const result = runBridge(tmp, "auth-fail", { VW_TEST_EXIT: "1" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /not signed in|connect-buzz/);
});

// --- claim wiring (forced on via VW_TEST_CLAIM; win32-only in production) ---

test("claim-enabled bridge: acquires, connects, and releases the claim", () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "vw-mcp-bridge-"));
  const result = runBridge(tmp, "prompt,proxy-up", { VW_TEST_CLAIM: "1" });
  assert.equal(result.status, 0);
  const { claimPath } = require("../lib/common.js");
  const saved = process.env.MCP_REMOTE_CONFIG_DIR;
  process.env.MCP_REMOTE_CONFIG_DIR = tmp;
  try {
    assert.equal(existsSync(claimPath(DEFAULT_URL)), false);
  } finally {
    if (saved === undefined) delete process.env.MCP_REMOTE_CONFIG_DIR;
    else process.env.MCP_REMOTE_CONFIG_DIR = saved;
  }
});

test("claim-enabled bridge: a pre-auth stall aborts, exits 1, and frees the claim", () => {
  // The confirm-leg P1: the owner must EXIT on a pre-auth stall (child
  // killed, claim released), never release-and-keep-running — accumulated
  // running bridges would all prompt at once when the server recovered.
  const tmp = mkdtempSync(path.join(os.tmpdir(), "vw-mcp-bridge-"));
  const result = runBridge(tmp, "proxy-up", {
    VW_TEST_CLAIM: "1",
    VW_TEST_PREAUTH_ABORT_MS: "300",
    VW_TEST_LINE_DELAY_MS: "2000", // first output far after the abort bound
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /could not reach the Vibewatch MCP server/);
  const { claimPath } = require("../lib/common.js");
  const saved = process.env.MCP_REMOTE_CONFIG_DIR;
  process.env.MCP_REMOTE_CONFIG_DIR = tmp;
  try {
    assert.equal(existsSync(claimPath(DEFAULT_URL)), false);
  } finally {
    if (saved === undefined) delete process.env.MCP_REMOTE_CONFIG_DIR;
    else process.env.MCP_REMOTE_CONFIG_DIR = saved;
  }
});

test("claim-enabled bridge: a live foreign claim makes it wait, then exit named", () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "vw-mcp-bridge-"));
  const { claimPath } = require("../lib/common.js");
  const saved = process.env.MCP_REMOTE_CONFIG_DIR;
  process.env.MCP_REMOTE_CONFIG_DIR = tmp;
  try {
    writeFileSync(
      claimPath(DEFAULT_URL),
      JSON.stringify({
        ownerId: "999-feedface0000",
        claimedAt: Date.now(),
        renewedAt: Date.now(),
      })
    );
  } finally {
    if (saved === undefined) delete process.env.MCP_REMOTE_CONFIG_DIR;
    else process.env.MCP_REMOTE_CONFIG_DIR = saved;
  }
  const result = runBridge(tmp, "proxy-up", { VW_TEST_CLAIM: "1" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /still connecting or signing in/);
});
