"use strict";

/**
 * `--require` preload for the bundled mcp-remote (issue #10): mcp-remote
 * opens the browser itself on every auth phase (redirectToAuthorization →
 * the `open` package, and on Linux, when that fails, its own fallbacks
 * /usr/bin/xdg-open, gio, x-www-browser, sensible-browser) with no flag or
 * env to turn that off (0.18's --no-oauth disables the sign-in itself). Under the bridge that auto-open is the tab storm: N live proxies
 * hitting 401 at once each open their own authorize tab via the takeover
 * cascade in mcp-remote's lock coordination. The bridge therefore spawns
 * mcp-remote with this shim, which neuters the platform-opener spawn, and
 * opens the sign-in tab itself — at most once machine-wide per auth phase
 * (see tryClaimAuthPrompt in lib/common.js).
 *
 * Active only when VIBEWATCH_MCP_SUPPRESS_BROWSER_OPEN=1, which only the
 * bridge sets on its child: direct mcp-remote use and connect-buzz (the
 * explicit interactive sign-in) keep their native auto-open.
 *
 * Interception point: the `open` package funnels every platform through one
 * childProcess.spawn(command, args) — darwin "open", win32 "powershell"
 * variants, linux "xdg-open" or its own bundled xdg-open script (an absolute
 * path, hence the substring check as well as the basename set). mcp-remote's
 * Linux fallbacks spawn through the same function (an ESM named import of a
 * builtin binds to the patched export, since the preload runs first). Its
 * only other spawn is the user-supplied --header-command (via exec, which
 * this never touches), so anything matching the opener filter is a browser
 * open. With the shim's no-op opener exiting 0, `open` reports success and
 * the fallbacks never run; they are listed anyway, in case that changes. A matched spawn is replaced with a no-op node child
 * (process.execPath -e ""): a real ChildProcess that exits 0, preserving the
 * `open` package's success contract (it attaches error/close listeners and
 * unrefs), unlike a stub object would.
 *
 * VIBEWATCH_MCP_SUPPRESS_LOG (optional): a file path; each suppressed open
 * appends one JSON line {command, args}. Test seam and debugging aid.
 */

const childProcess = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

if (process.env.VIBEWATCH_MCP_SUPPRESS_BROWSER_OPEN === "1") {
  const OPENER_BASENAMES = new Set([
    "open",
    "xdg-open",
    "wslview",
    "powershell",
    "powershell.exe",
    "pwsh",
    "pwsh.exe",
    "cmd",
    "cmd.exe",
    "explorer.exe",
    // mcp-remote's own Linux fallbacks (src/lib/open-browser.ts).
    "gio",
    "x-www-browser",
    "sensible-browser",
  ]);

  const isOpenerCommand = (command) => {
    if (typeof command !== "string" || command === "") return false;
    const base = path.basename(command).toLowerCase();
    if (OPENER_BASENAMES.has(base)) return true;
    // The `open` package's bundled fallback is an absolute path ending in
    // xdg-open; basename covers it, but keep the substring check as belt
    // and braces against renamed wrappers (e.g. "xdg-open-wrapper").
    return command.toLowerCase().includes("xdg-open");
  };

  let noted = false;
  const realSpawn = childProcess.spawn;
  childProcess.spawn = function spawn(command, args, options) {
    // Node allows spawn(command, options) with no args array.
    const argList = Array.isArray(args) ? args : [];
    const opts = Array.isArray(args) ? options : args;
    if (!isOpenerCommand(command)) {
      return realSpawn.call(this, command, args, options);
    }
    if (!noted) {
      noted = true;
      try {
        process.stderr.write(
          "vibewatch-mcp: suppressed mcp-remote's browser auto-open " +
            "(the bridge manages sign-in tabs).\n"
        );
      } catch {
        /* stderr may be gone during teardown */
      }
    }
    const logPath = process.env.VIBEWATCH_MCP_SUPPRESS_LOG;
    if (logPath) {
      try {
        fs.appendFileSync(
          logPath,
          JSON.stringify({ command, args: argList }) + "\n"
        );
      } catch {
        /* the log is best-effort */
      }
    }
    // Preserve the caller's options (detached/stdio) so unref() and the
    // wait-mode close listener behave as with a real opener — except
    // windowsVerbatimArguments: the `open` package sets it for PowerShell's
    // sake, and verbatim (unquoted) joining would hand node a bare `-e`
    // with no value, making the no-op child exit non-zero on win32 and
    // breaking open()'s wait-mode success contract. `shell` likewise must
    // not reinterpret the replacement argv.
    const replacementOpts = { ...(opts || {}) };
    delete replacementOpts.windowsVerbatimArguments;
    delete replacementOpts.shell;
    return realSpawn.call(this, process.execPath, ["-e", ""], replacementOpts);
  };
}
