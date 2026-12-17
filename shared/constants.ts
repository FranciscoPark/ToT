/*
 * Every rule number of ToT in one place. docs/PLAN.md quotes these; change them here, not in the lanes.
 * Times are milliseconds unless the name says otherwise.
 */

/** Board width in cells. */
export const COLS = 10;
/** Full matrix height: 20 visible rows plus a 20-row hidden buffer above (spawns and garbage pushes live there). */
export const ROWS = 40;
/** Rows a player sees (y = 0 .. VISIBLE_ROWS - 1, y = 0 is the bottom row). */
export const VISIBLE_ROWS = 20;
/** Upcoming pieces shown. */
export const NEXT_COUNT = 5;

/** Lock delay after the piece touches down. */
export const LOCK_DELAY_MS = 500;
/** Successful moves/rotations on the ground that restart the lock delay, per piece (reset when it reaches a new lowest row). */
export const MAX_LOCK_RESETS = 15;

/** Garbage lines that rise into the field on one non-clearing lock; the rest stays queued. */
export const GARBAGE_CAP_PER_LOCK = 8;
/** The garbage meter turns red above this many queued lines. */
export const GARBAGE_DANGER = 8;

/** Lines sent for 0..4 lines cleared at once (plan table). */
export const ATTACK_TABLE = [0, 0, 1, 2, 4] as const;
/** Bonus for back-to-back four-line clears (second and later in a row). */
export const B2B_BONUS = 1;
/** T-spin attack (only when the room enables the T-spin option): full T-spin by lines cleared. */
export const TSPIN_TABLE = [0, 2, 4, 6] as const;
/** T-spin mini attack by lines cleared. */
export const TSPIN_MINI_TABLE = [0, 0, 1] as const;

/** Sudden death starts this long after the round start ... */
export const SUDDEN_DEATH_START_MS = 120_000;
/** ... and goes up one stage every this long (stage 1 at 2:00, 2 at 2:30, ...). */
export const SUDDEN_DEATH_STEP_MS = 30_000;
/** Gravity level never goes above this. */
export const MAX_LEVEL = 15;

/** Soft drop speed as a multiple of gravity, unless the player's setting says otherwise. */
export const DEFAULT_SDF = 20;
/** Handling defaults (the play lane stores the player's own values in localStorage). */
export const DEFAULT_DAS_MS = 167;
export const DEFAULT_ARR_MS = 33;

/** Room rules. */
export const MAX_PLAYERS = 6;
export const MIN_PLAYERS_TO_START = 2;
export const ROOM_CODE_LENGTH = 4;
/** Room code letters: no 0/O, 1/I/L, so a code read aloud over voice chat is unambiguous. */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const NAME_MAX_LENGTH = 12;
export const DEFAULT_WINS_TO_MATCH = 3;
export const MIN_WINS_TO_MATCH = 1;
export const MAX_WINS_TO_MATCH = 5;
export const COUNTDOWN_MS = 3000;
/** Round result overlay before the next round starts. */
export const ROUND_RESULT_MS = 5000;
/** A dropped player may come back this long; after that they are out for the round. */
export const RECONNECT_GRACE_MS = 10_000;
/** Past the grace the seat, nickname and wins stay held for the rest of the match; in the lobby for this long. */
export const LOBBY_SEAT_HOLD_MS = 120_000;
/** A held seat whose player stayed away for this many whole rounds in a row is released (no farming wins on an empty board). */
export const MAX_ABSENT_ROUNDS = 2;
/** Ping interval (both sides); a link silent for HEARTBEAT_TIMEOUT_MS is treated as dead and closed. */
export const HEARTBEAT_MS = 1000;
export const HEARTBEAT_TIMEOUT_MS = 4000;
/** Largest WebSocket message the server accepts (bytes). */
export const MAX_MESSAGE_BYTES = 4096;
/** Client reconnect backoff steps (ms); the last one repeats. */
export const RECONNECT_BACKOFF_MS = [250, 500, 1000, 2000] as const;
/** Resend an unacked reliable message after this long. */
export const RESEND_MS = 1000;
