"use strict";

/**
 * Pure editing logic for Goose's user config (~/.config/goose/config.yaml).
 *
 * Goose has no non-interactive CLI for adding extensions (`goose configure`
 * is a TUI), so connect-buzz edits the YAML directly. The Document API
 * preserves unrelated keys and comments (regression-tested below);
 * incidental formatting details may be normalized on reserialization —
 * byte-for-byte fidelity would need CST-level editing.
 */

const YAML = require("yaml");

const EXTENSION_NAME = "vibewatch";

/**
 * Return the config text with the vibewatch extension entry added or
 * replaced. `envs` carries VIBEWATCH_MCP_KEY / VIBEWATCH_MCP_URL only when
 * the user chose key mode or a non-default server; in OAuth mode it is empty
 * and the bridge reuses the cached sign-in.
 */
function upsertVibewatchExtension(
  configText,
  { envs = {}, cmd = "vibewatch-mcp", args = [] } = {}
) {
  const doc =
    configText.trim() === ""
      ? new YAML.Document({})
      : YAML.parseDocument(configText);
  if (doc.errors && doc.errors.length > 0) {
    throw new Error(
      `could not parse Goose config: ${doc.errors[0].message}`
    );
  }
  const entry = {
    enabled: true,
    name: EXTENSION_NAME,
    type: "stdio",
    cmd,
    args,
    envs,
    timeout: 300,
    description: "Vibewatch community sentiment and the Engage reply queue",
  };
  // A bare `extensions:` key parses as a null scalar, and setIn throws when
  // the intermediate node isn't a mapping — replace the null with an empty
  // map (carrying over any attached comment) so setIn can fill it. Any
  // OTHER value there — a scalar, or a sequence, which setIn would try to
  // index with a string key — is user data we must not silently destroy.
  const extensionsNode = doc.get("extensions", true);
  if (extensionsNode !== undefined && !YAML.isMap(extensionsNode)) {
    if (YAML.isScalar(extensionsNode) && extensionsNode.value == null) {
      const replacement = doc.createNode({});
      replacement.comment = extensionsNode.comment;
      replacement.commentBefore = extensionsNode.commentBefore;
      doc.set("extensions", replacement);
    } else {
      throw new Error(
        "could not parse Goose config: `extensions` is not a mapping"
      );
    }
  }
  doc.setIn(["extensions", EXTENSION_NAME], doc.createNode(entry));
  return doc.toString();
}

module.exports = { EXTENSION_NAME, upsertVibewatchExtension };
