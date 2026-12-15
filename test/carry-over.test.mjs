import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const common = require("../lib/common.js");
const connect = require("../lib/connect.js");
const { carryOverLegacySignIn, latestTokenMtime, serverHash } = common;

// Sign-in carry-over: the bridge's former mcp-remote (0.1.38) cached sign-ins
// in mcp-remote-0.1.37/, the bundled one reads only mcp-remote-v1/.

const URL = "https://example.test/mcp/";
const HASH = serverHash(URL);

function withCacheBase(fn) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vw-mcp-carry-"));
  const saved = process.env.MCP_REMOTE_CONFIG_DIR;
  process.env.MCP_REMOTE_CONFIG_DIR = tmp;
  try {
    return fn(tmp);
  } finally {
    if (saved === undefined) delete process.env.MCP_REMOTE_CONFIG_DIR;
    else process.env.MCP_REMOTE_CONFIG_DIR = saved;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// Simulates a filesystem without hard links (FAT, some network mounts).
// lib/common.js calls fs.linkSync on the shared module object at call time.
function withoutHardLinks(fn, beforeFail = () => {}) {
  const realLink = fs.linkSync;
  fs.linkSync = (existing, newPath) => {
    beforeFail(newPath);
    const err = new Error("operation not permitted, link");
    err.code = "EPERM";
    throw err;
  };
  try {
    return fn();
  } finally {
    fs.linkSync = realLink;
  }
}

function writePair(base, dir, { tokens = "tokens", client = "client", mtimeMs } = {}) {
  const d = path.join(base, dir);
  fs.mkdirSync(d, { recursive: true });
  if (client !== null) {
    fs.writeFileSync(path.join(d, `${HASH}_client_info.json`), client);
  }
  if (tokens !== null) {
    const p = path.join(d, `${HASH}_tokens.json`);
    fs.writeFileSync(p, tokens);
    if (mtimeMs !== undefined) {
      fs.utimesSync(p, mtimeMs / 1000, mtimeMs / 1000);
    }
  }
}

const v1 = (base, name) => path.join(base, "mcp-remote-v1", `${HASH}_${name}`);

test("carries the client_info + tokens pair into mcp-remote-v1", () => {
  withCacheBase((base) => {
    writePair(base, "mcp-remote-0.1.37");
    assert.equal(carryOverLegacySignIn(URL), true);
    assert.equal(fs.readFileSync(v1(base, "tokens.json"), "utf8"), "tokens");
    assert.equal(fs.readFileSync(v1(base, "client_info.json"), "utf8"), "client");
    // The originals stay: an older bridge still installed elsewhere reads them.
    assert.ok(fs.existsSync(path.join(base, "mcp-remote-0.1.37", `${HASH}_tokens.json`)));
    // No temp files left behind.
    assert.deepEqual(
      fs.readdirSync(path.join(base, "mcp-remote-v1")).sort(),
      [`${HASH}_client_info.json`, `${HASH}_tokens.json`]
    );
  });
});

test("the copies keep the source mtime, so the marker gate sees no new sign-in", () => {
  withCacheBase((base) => {
    const old = Date.now() - 3 * 24 * 60 * 60 * 1000;
    writePair(base, "mcp-remote-0.1.37", { mtimeMs: old });
    const before = latestTokenMtime(URL);
    assert.equal(carryOverLegacySignIn(URL), true);
    assert.equal(latestTokenMtime(URL), before);
    assert.ok(Math.abs(fs.statSync(v1(base, "tokens.json")).mtimeMs - old) < 2_000);
  });
});

test("copied files are owner-only", { skip: process.platform === "win32" }, () => {
  withCacheBase((base) => {
    writePair(base, "mcp-remote-0.1.37");
    fs.chmodSync(path.join(base, "mcp-remote-0.1.37", `${HASH}_tokens.json`), 0o644);
    carryOverLegacySignIn(URL);
    assert.equal(fs.statSync(v1(base, "tokens.json")).mode & 0o777, 0o600);
    assert.equal(fs.statSync(v1(base, "client_info.json")).mode & 0o777, 0o600);
  });
});

test("without hard links it still carries the pair, owner-only, mtime kept", () => {
  withCacheBase((base) => {
    const old = Date.now() - 3 * 24 * 60 * 60 * 1000;
    writePair(base, "mcp-remote-0.1.37", { mtimeMs: old });
    withoutHardLinks(() => assert.equal(carryOverLegacySignIn(URL), true));
    assert.equal(fs.readFileSync(v1(base, "tokens.json"), "utf8"), "tokens");
    assert.equal(fs.readFileSync(v1(base, "client_info.json"), "utf8"), "client");
    assert.ok(Math.abs(fs.statSync(v1(base, "tokens.json")).mtimeMs - old) < 2_000);
    if (process.platform !== "win32") {
      assert.equal(fs.statSync(v1(base, "tokens.json")).mode & 0o777, 0o600);
    }
    assert.deepEqual(
      fs.readdirSync(path.join(base, "mcp-remote-v1")).sort(),
      [`${HASH}_client_info.json`, `${HASH}_tokens.json`]
    );
  });
});

test("without hard links it never replaces a file written meanwhile", () => {
  // Another process creates the destination after the v1 check and before
  // the copy lands — the fallback must lose that race, not clobber it.
  withCacheBase((base) => {
    writePair(base, "mcp-remote-0.1.37");
    const carried = withoutHardLinks(
      () => carryOverLegacySignIn(URL),
      (dest) => fs.writeFileSync(dest, "written meanwhile")
    );
    assert.equal(carried, false);
    assert.equal(fs.readFileSync(v1(base, "client_info.json"), "utf8"), "written meanwhile");
    assert.equal(fs.existsSync(v1(base, "tokens.json")), false);
  });
});

test("the newest legacy token file wins", () => {
  withCacheBase((base) => {
    writePair(base, "mcp-remote-0.1.30", { tokens: "older", mtimeMs: Date.now() - 60_000 });
    writePair(base, "mcp-remote-0.1.37", { tokens: "newer", mtimeMs: Date.now() - 1_000 });
    assert.equal(carryOverLegacySignIn(URL), true);
    assert.equal(fs.readFileSync(v1(base, "tokens.json"), "utf8"), "newer");
  });
});

test("anything of this server's already in v1 wins — no copy, no mixing", () => {
  for (const existing of ["tokens.json", "client_info.json"]) {
    withCacheBase((base) => {
      writePair(base, "mcp-remote-0.1.37");
      fs.mkdirSync(path.join(base, "mcp-remote-v1"), { recursive: true });
      fs.writeFileSync(v1(base, existing), "fresh");
      assert.equal(carryOverLegacySignIn(URL), false, existing);
      assert.equal(fs.readFileSync(v1(base, existing), "utf8"), "fresh");
      const other = existing === "tokens.json" ? "client_info.json" : "tokens.json";
      assert.equal(fs.existsSync(v1(base, other)), false, existing);
    });
  }
});

test("a legacy dir without the full pair has nothing to carry", () => {
  withCacheBase((base) => {
    writePair(base, "mcp-remote-0.1.37", { client: null });
    writePair(base, "mcp-remote-0.1.36", { tokens: null });
    assert.equal(carryOverLegacySignIn(URL), false);
    assert.equal(fs.existsSync(path.join(base, "mcp-remote-v1")), false);
  });
});

test("only version-named dirs are sources; other servers are untouched", () => {
  withCacheBase((base) => {
    // A future stable dir is not a legacy source.
    writePair(base, "mcp-remote-v2");
    assert.equal(carryOverLegacySignIn(URL), false);
    // Another server's files in a legacy dir are never copied.
    const d = path.join(base, "mcp-remote-0.1.37");
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, "otherhash_tokens.json"), "x");
    fs.writeFileSync(path.join(d, "otherhash_client_info.json"), "x");
    assert.equal(carryOverLegacySignIn(URL), false);
    assert.equal(fs.existsSync(path.join(base, "mcp-remote-v1")), false);
  });
});

test("a missing cache base is nothing to carry, not an error", () => {
  withCacheBase((base) => {
    fs.rmSync(base, { recursive: true, force: true });
    assert.equal(carryOverLegacySignIn(URL), false);
  });
});

test("--reset clears the carried copy and its source, so nothing comes back", () => {
  withCacheBase((base) => {
    writePair(base, "mcp-remote-0.1.37");
    carryOverLegacySignIn(URL);
    assert.equal(connect.resetCachedAuth(URL), 4);
    assert.equal(carryOverLegacySignIn(URL), false);
    assert.equal(fs.existsSync(v1(base, "tokens.json")), false);
  });
});

test("the spawn-path wrapper reports a failed carry-over instead of throwing", () => {
  withCacheBase((base) => {
    writePair(base, "mcp-remote-0.1.37");
    // A file where the v1 directory should be: mkdir fails with ENOTDIR/EEXIST.
    fs.writeFileSync(path.join(base, "mcp-remote-v1"), "");
    const written = [];
    const realWrite = process.stderr.write;
    process.stderr.write = (chunk) => (written.push(String(chunk)), true);
    try {
      common.carryOverLegacySignInOrWarn(URL);
    } finally {
      process.stderr.write = realWrite;
    }
    assert.match(written.join(""), /could not carry your existing sign-in over/);
  });
});
