'use strict';

const { createBrowserChannels, DEFAULT_PREFIX } = require('../main/channels.cjs');

/**
 * Builds the object a preload script exposes to the renderer, for example
 * `contextBridge.exposeInMainWorld('agentBrowser', { browser: createBrowserPreloadApi({ ipcRenderer }) })`.
 *
 * The main process must register handlers for the same channel prefix, and the
 * renderer must be given the same object (or read it from the window global).
 */
function createBrowserPreloadApi(options = {}) {
  const { ipcRenderer } = options;
  if (!ipcRenderer) throw new Error('createBrowserPreloadApi requires options.ipcRenderer');
  const channels = createBrowserChannels(options.prefix || DEFAULT_PREFIX);
  const invoke = (channel, ...args) => ipcRenderer.invoke(channel, ...args);

  return {
    isAvailable: true,
    open: (url) => invoke(channels.open, url),
    close: () => invoke(channels.close),
    navigate: (url) => invoke(channels.navigate, url),
    back: () => invoke(channels.back),
    forward: () => invoke(channels.forward),
    reload: () => invoke(channels.reload),
    getState: () => invoke(channels.state),
    setAiRead: (enabled) => invoke(channels.aiRead, enabled),
    setAutoReveal: (enabled) => invoke(channels.autoReveal, enabled),
    setBounds: (rect) => invoke(channels.setBounds, { rect }),
    freeze: () => invoke(channels.freeze),
    tabs: {
      open: (url) => invoke(channels.tabOpen, url),
      close: (tabId) => invoke(channels.tabClose, tabId),
      activate: (tabId) => invoke(channels.tabActivate, tabId),
      closeAll: () => invoke(channels.tabCloseAll),
      list: () => invoke(channels.tabs),
    },
    onStateChange: (listener) => subscribe(ipcRenderer, channels.state, listener),
    onShowRequest: (listener) => subscribe(ipcRenderer, channels.show, listener),
    onCommand: (listener) => subscribe(ipcRenderer, channels.command, listener),
  };
}

function subscribe(ipcRenderer, channel, listener) {
  const handler = (_event, payload) => listener(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.off(channel, handler);
}

module.exports = { createBrowserPreloadApi };
