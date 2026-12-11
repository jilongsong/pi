'use strict';

/**
 * IPC channel names for the browser panel.
 *
 * The prefix is the only app-specific part. A host that wants its own namespace
 * (or a second, isolated browser panel) creates one set per prefix and passes the
 * same prefix to createBrowserPreloadApi().
 */
const DEFAULT_PREFIX = 'agent-browser';

function createBrowserChannels(prefix = DEFAULT_PREFIX) {
  return {
    open: `${prefix}:open`,
    close: `${prefix}:close`,
    navigate: `${prefix}:navigate`,
    back: `${prefix}:back`,
    forward: `${prefix}:forward`,
    reload: `${prefix}:reload`,
    state: `${prefix}:state`,
    aiRead: `${prefix}:ai-read`,
    autoReveal: `${prefix}:auto-reveal`,
    setBounds: `${prefix}:set-bounds`,
    freeze: `${prefix}:freeze`,
    tabOpen: `${prefix}:tab-open`,
    tabClose: `${prefix}:tab-close`,
    tabActivate: `${prefix}:tab-activate`,
    tabCloseAll: `${prefix}:tab-close-all`,
    tabs: `${prefix}:tabs`,
    show: `${prefix}:show`,
    command: `${prefix}:command`,
  };
}

const DEFAULT_CHANNELS = createBrowserChannels(DEFAULT_PREFIX);

module.exports = { DEFAULT_PREFIX, createBrowserChannels, DEFAULT_CHANNELS };
