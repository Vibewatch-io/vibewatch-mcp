"use strict";

// Test driver: runs the real bridge (bin/vibewatch-mcp.js) with
// resolveMcpRemoteBin patched to return a fake mcp-remote script, so the
// auth-signature handling can be exercised without the network. Works
// because the bin destructures lib/common.js's export object at require
// time — patching the object first is enough.
// node --test discovers every file under test/ — a bare run of this driver
// (no fake configured) is the runner, not a bridge test; exit as a no-op.
if (!process.env.VW_TEST_FAKE_MCP_REMOTE) process.exit(0);

const common = require("../../lib/common.js");
common.resolveMcpRemoteBin = () => process.env.VW_TEST_FAKE_MCP_REMOTE;
// Always stub the browser opener under the fake harness — a regression here
// must fail an assertion, never open a real tab on the machine running the
// tests. VW_TEST_OPEN_LOG records each would-be open (one URL per line);
// VW_TEST_OPEN_FAIL=1 simulates an opener that can't spawn.
common.openBrowser = (url) => {
  if (process.env.VW_TEST_OPEN_FAIL === "1") return Promise.resolve(false);
  if (process.env.VW_TEST_OPEN_LOG) {
    require("node:fs").appendFileSync(
      process.env.VW_TEST_OPEN_LOG,
      url + "\n"
    );
  }
  return Promise.resolve(true);
};
// VW_TEST_CLAIM=1 forces the win32-only spawn claim on, with test-speed
// wait/poll timings, so the bridge's claim wiring runs on macOS/Linux CI.
if (process.env.VW_TEST_CLAIM === "1") {
  common.spawnClaimEnabled = () => true;
  const realAcquire = common.acquireSpawnSlot;
  common.acquireSpawnSlot = (url, opts) =>
    realAcquire(url, { waitMs: 1_500, pollMs: 50, ...opts });
  if (process.env.VW_TEST_PREAUTH_ABORT_MS) {
    // Mutating the export before the bin destructures it below.
    common.CLAIM_PREAUTH_ABORT_MS = Number(process.env.VW_TEST_PREAUTH_ABORT_MS);
  }
}
// VW_TEST_AUTH_WAIT_MS shortens the bridge's sign-in wait (the auth timer),
// so tests can tell a session the timer would kill from one it must keep.
if (process.env.VW_TEST_AUTH_WAIT_MS) {
  common.BRIDGE_AUTH_WAIT_MS = Number(process.env.VW_TEST_AUTH_WAIT_MS);
}
// No subcommand, no passthrough args.
process.argv = process.argv.slice(0, 2);
require("../../bin/vibewatch-mcp.js");
