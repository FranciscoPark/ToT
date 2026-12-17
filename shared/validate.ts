import { MAX_MESSAGE_BYTES, MAX_WINS_TO_MATCH, MIN_WINS_TO_MATCH, NAME_MAX_LENGTH, ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH } from './constants.ts';
import { decodeBoard } from './snapshot.ts';
import { PIECE_KINDS, type PieceKind } from './pieces.ts';
import { type ClientMsg, type Handicap, HANDICAP_STEPS, type HandicapStep, type RoomSettings, type ServerMsg, TARGET_MODES, type TargetMode } from './protocol.ts';

/*
 * Runtime checks for what comes off the wire. The server runs parseClientMsg on every frame and drops what fails;
 * the client runs parseServerMsg (a lighter shape check: the server is ours).
 */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
const isStr = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;
const isId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 32;
const isMode = (v: unknown): v is TargetMode => TARGET_MODES.includes(v as TargetMode);

/** Trim and squeeze spaces; null when empty, too long, or with control characters. */
export function cleanName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.replace(/\s+/g, ' ').trim();
  if (s.length === 0 || [...s].length > NAME_MAX_LENGTH) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(s)) return null;
  return s;
}

/** Upper-case and check a room code; null when it cannot be one. */
export function cleanCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim().toUpperCase();
  if (s.length !== ROOM_CODE_LENGTH || [...s].some((c) => !ROOM_CODE_ALPHABET.includes(c))) return null;
  return s;
}

export function isHandicap(v: unknown): v is Handicap {
  return isObj(v) && HANDICAP_STEPS.includes(v.send as HandicapStep) && HANDICAP_STEPS.includes(v.receive as HandicapStep);
}

export function isSettingsPatch(v: unknown): v is Partial<RoomSettings> {
  if (!isObj(v)) return false;
  for (const [k, val] of Object.entries(v)) {
    if (k === 'winsToMatch' && !isInt(val, MIN_WINS_TO_MATCH, MAX_WINS_TO_MATCH)) return false;
    else if (k === 'allowedTargeting' && !(Array.isArray(val) && val.length > 0 && val.length <= 3 && val.every(isMode))) return false;
    else if (k === 'tspinBonus' && typeof val !== 'boolean') return false;
    else if (k !== 'winsToMatch' && k !== 'allowedTargeting' && k !== 'tspinBonus') return false;
  }
  return true;
}

function checkClient(m: Obj): boolean {
  switch (m.t) {
    case 'create':
      return isStr(m.name, 64) && typeof m.v === 'number';
    case 'join':
      return isStr(m.code, 16) && isStr(m.name, 64) && typeof m.v === 'number' && (m.token === undefined || isStr(m.token, 64)) && (m.ack === undefined || isInt(m.ack, 0, 1e9)) && (m.spectate === undefined || typeof m.spectate === 'boolean') && (m.fresh === undefined || typeof m.fresh === 'boolean') && (m.reload === undefined || typeof m.reload === 'boolean');
    case 'leave':
    case 'start':
    case 'rematch':
      return true;
    case 'ready':
      return typeof m.ready === 'boolean';
    case 'settings':
      return isSettingsPatch(m.settings);
    case 'handicap':
      return isId(m.player) && isHandicap(m.handicap);
    case 'target':
      return isMode(m.mode) && (m.player === undefined || m.player === null || isId(m.player));
    case 'board':
      return typeof m.cells === 'string' && decodeBoard(m.cells) !== null && isInt(m.pending, 0, 999) && isInt(m.pieces, 0, 1e6) && (m.hold === null || PIECE_KINDS.includes(m.hold as PieceKind)) && (m.gid === undefined || isInt(m.gid, 0, 1e9));
    case 'attack':
      return isInt(m.lines, 1, 99) && isInt(m.seq, 0, 1e9);
    case 'dead':
      return typeof m.at === 'number' && Number.isFinite(m.at) && m.at >= 0;
    case 'spectate':
      return typeof m.on === 'boolean';
    case 'ping':
      return typeof m.n === 'number' && Number.isFinite(m.n);
    default:
      return false;
  }
}

/** Parse one raw frame from a browser; null for anything malformed, oversized or unknown. */
export function parseClientMsg(raw: string): ClientMsg | null {
  if (typeof raw !== 'string' || raw.length > MAX_MESSAGE_BYTES) return null;
  let m: unknown;
  try {
    m = JSON.parse(raw);
  } catch {
    return null;
  }
  return isObj(m) && checkClient(m) ? (m as ClientMsg) : null;
}

const SERVER_TYPES = new Set(['resume', 'welcome', 'room', 'error', 'start', 'board', 'garbage', 'targets', 'dead', 'roundEnd', 'matchEnd', 'pong']);

/** Parse one raw frame from the server; null when it is not a known message. */
export function parseServerMsg(raw: string): ServerMsg | null {
  let m: unknown;
  try {
    m = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObj(m) || typeof m.t !== 'string' || !SERVER_TYPES.has(m.t)) return null;
  if (m.t === 'board' && (typeof m.cells !== 'string' || !isId(m.from))) return null;
  if (m.t === 'garbage' && !(isInt(m.lines, 1, 999) && isInt(m.hole, 0, 9))) return null;
  return m as ServerMsg;
}
