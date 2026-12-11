'use strict';

/**
 * Main-process entry: the WebContentsView kernel plus the loopback control bridge.
 *
 * The host owns window lifecycle, IPC channels and the agent process; this module
 * only owns tabs, navigation policy and the operation primitives.
 */
const channels = require('./channels.cjs');
const panel = require('./browser-panel.cjs');
const bridge = require('./browser-bridge.cjs');

module.exports = {
  ...channels,
  ...panel,
  createBrowserBridge: bridge.createBrowserBridge,
  buildBrowserBridgeEnv: bridge.buildBrowserBridgeEnv,
  DEFAULT_ENV_PREFIX: bridge.DEFAULT_ENV_PREFIX,
};
