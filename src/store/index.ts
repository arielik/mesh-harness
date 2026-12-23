// Database wrappers and migrations (plan §8). Only this module touches SQLite or Postgres.
export { loadSqlite, openDb, openSyncDb, openSyncDbNow, type SqliteCtor, SOLE_LEADER, SqliteDb, SyncDb, type Channel, type Db, type Leader, type RunResult, type SqlValue } from "./db.ts";
export { describeDbTarget, isPostgresUrl, LOCKS, POSTGRES, SQLITE, toPgPlaceholders, type Dialect, type DialectName, type LockKey } from "./dialect.ts";
export { openPgDb, PgDb } from "./pg.ts";
export { copyHubToPostgres, type HubCopyReport } from "./hub-copy.ts";
export {
  AIDE_DIGEST_MIGRATIONS,
  AIDE_MIGRATIONS,
  AIDE_PROPOSAL_MIGRATIONS,
  AIDE_SESSION_MIGRATIONS,
  AideDigestStore,
  AideProposalStore,
  AideSessionStore,
  EMPTY_DIGEST_STATE,
  turnOrigin,
  type DigestState,
  type ProposalSeen,
  AideStore,
  type AideAsk,
  type AideInstruction,
  type AideLaunch,
  type AideNote,
  type AideTurn,
  type AskState,
  type LaunchExt,
  type LaunchState,
  type StoredProposal,
  type SupervisorRow,
  type TurnState,
  type TurnText,
} from "./aide-store.ts";
export { DISPATCH_MIGRATIONS, DispatchStore, type DispatchRow, type TargetRow } from "./dispatch-store.ts";
export { DAEMON_MIGRATIONS, DaemonStore, type HubMessageRef, type HubMessageSeen, type PendingCall } from "./daemon-store.ts";
export {
  HUB_MIGRATIONS,
  HUB_MIGRATIONS_PG,
  HubStore,
  type AlertEpisodeRow,
  type EventRow,
  type FleetPauseRow,
  type HubSession,
  type StepTimeRow,
  type MachineRow,
  type MachineUsageLimit,
  type MessageRow,
  type NewEvent,
  type StoredProfile,
  type TokenKind,
  type TokenRow,
  type UserRow,
} from "./hub-store.ts";
