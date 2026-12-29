/**
 * The size main spawns every Claude Code pty at. The renderer creates its terminal at the same size, so a terminal
 * that is not on screen yet (folded, or behind the phone's closed bar) lays out what Claude Code draws at the width
 * it was drawn for, until the first fit reports the real size.
 */
export const PTY_INITIAL_SIZE = { cols: 120, rows: 32 } as const
