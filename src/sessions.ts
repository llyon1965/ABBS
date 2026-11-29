// A tiny in-memory registry of currently-connected, logged-in sessions,
// used for live chat (finding an available sysop to chat with), for
// "S - System Stats" (how many users are online right now), and for
// "L - List members" (marking who's online).
//
// Deliberately structural/interface-based rather than importing the
// Session class directly - this avoids any circular-import concerns and
// keeps this module honest about exactly what it needs from a session:
// just enough to find one and hand it a chat partner.

export interface ChatParticipant {
  handle: string;
  securityLevel: number;
  inChat: boolean;
  enterChatWith(partner: ChatParticipant): void;
  deliverChatMessage(text: string): void;
  endChatFromPartner(reason: string): void;
}

// Minimum security level considered "sysop enough" to receive chat
// requests. (Historically this matched the original's sysop-menu gate;
// that in-app menu no longer exists - see the Security principle in the
// project roadmap - so this is now simply "the level at which a user
// counts as staff for chat purposes," independent of any menu command.)
export const SYSOP_CHAT_MIN_LEVEL = 8;

const registry = new Map<string, ChatParticipant>(); // keyed by handle

export function registerSession(participant: ChatParticipant): void {
  registry.set(participant.handle, participant);
}

export function unregisterSession(participant: ChatParticipant): void {
  // Only remove if it's still this exact session under that handle - a
  // handle change (milestone 5) could otherwise let a stale unregister
  // from an old handle accidentally remove a different, newer session.
  if (registry.get(participant.handle) === participant) {
    registry.delete(participant.handle);
  }
}

/** Finds any connected session at or above SYSOP_CHAT_MIN_LEVEL, not
 *  already in a chat, other than the requester themselves. */
export function findAvailableSysop(excludeHandle: string): ChatParticipant | undefined {
  for (const participant of registry.values()) {
    if (
      participant.handle !== excludeHandle &&
      participant.securityLevel >= SYSOP_CHAT_MIN_LEVEL &&
      !participant.inChat
    ) {
      return participant;
    }
  }
  return undefined;
}

/** How many logged-in users are connected right now (for System Stats).
 *  Only counts sessions that have completed login - anyone still at the
 *  handle/password prompt isn't registered yet. */
export function countOnlineSessions(): number {
  return registry.size;
}

/** Is this handle connected right now? Case-insensitive, matching how
 *  handles behave everywhere else (the users table uses COLLATE NOCASE),
 *  so "tester" and "TESTER" are recognized as the same online user. */
export function isOnline(handle: string): boolean {
  const wanted = handle.toLowerCase();
  for (const key of registry.keys()) {
    if (key.toLowerCase() === wanted) return true;
  }
  return false;
}
