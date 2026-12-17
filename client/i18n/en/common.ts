/** English strings owned by the base. Keys: '<area>.<name>'. Every key here must exist in ../ko/common.ts too. */
export const common = {
  'app.name': 'ToT',
  'conn.connecting': 'Connecting…',
  'conn.reconnecting': 'Reconnecting… {seconds}s',
  'conn.lost': 'Connection lost',
  'error.roomNotFound': 'No room with that code.',
  'error.nameTaken': 'Someone in the room already uses that name.',
  'error.nameInvalid': 'Enter a name of 1-12 characters.',
  'error.notHost': 'Only the host can do that.',
  'error.notEnoughPlayers': 'At least 2 ready players are needed.',
  'error.wrongPhase': 'Not now.',
  'error.badToken': 'Your seat has expired.',
  'error.roomFull': 'The room is full.',
  'error.badVersion': 'Reload the page: the server has a newer version.',
  'error.badMessage': 'Something went wrong.',
  'error.rateLimited': 'Slow down a little.',
  'error.replaced': 'This room was opened in another tab.',
} as const;
