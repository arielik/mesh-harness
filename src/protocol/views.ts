// RL-58 WP7: the replies of the daemon's read views for the TUI's Detail layout (src/daemon/views.ts):
// `GET /local/views/activity` and `GET /local/views/preview`.

/** What an activity item is about, for its icon. */
export type ActivityKind = "turn" | "needs" | "done" | "failed" | "plan" | "offer" | "question" | "aide" | "info";

export interface ActivityItem {
  at: number;
  kind: ActivityKind;
  /** One line, no control characters, at most 200 characters. */
  text: string;
  /** What the item is about: a session id, a step or goal id, or an aide proposal (`p<id>`). */
  ref?: string | undefined;
  source: "hub" | "local";
}

/** Reply of `GET /local/views/activity`. */
export interface ActivityFeedView {
  /** Newest first, at most 50. */
  items: ActivityItem[];
  /** When this reply was built. */
  at: number;
  /** The hub part: read now or from the cache (`ok`), not logged in (`none`), offline, or failed. */
  hub: "ok" | "none" | "offline" | "error";
  /** When the hub part was read (absent when there is none). */
  hubAt?: number | undefined;
  hubError?: string | undefined;
}

/** Reply of `GET /local/views/preview`. */
export interface PreviewView {
  sid: string;
  pane: string;
  at: number;
  /** The last lines of the pane, oldest first; SGR colour codes kept (a line that has any ends with a reset), nothing else. */
  lines: string[];
}
