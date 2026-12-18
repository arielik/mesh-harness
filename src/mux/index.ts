// Terminal multiplexer (tmux) and desktop notification adapters (plan §6.4).
export { run, spawnDetached, type Runner } from "./exec.ts";
export { desktopNotify, osc9, processTty, terminalNotify, tmuxPassthrough, type TerminalTarget } from "./notify.ts";
export {
  attachArgv,
  bindReturnKey,
  capturePane,
  hasSession,
  jumpToPane,
  killPane,
  killServer,
  listWindows,
  moveClientsBack,
  newSession,
  newWindow,
  paneExists,
  paneSocket,
  paneText,
  paneWhere,
  pasteToPane,
  sendKeyToPane,
  serverFromEnv,
  setSessionOption,
  tmuxVersion,
  windowName,
  type TmuxOpts,
  type TmuxServer,
  type WindowSpec,
} from "./tmux.ts";
