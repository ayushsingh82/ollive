// Tracks in-flight generations so the UI can cancel them.
// Keyed by conversationId; a conversation has at most one active generation.
// (In a multi-instance deployment this would move to Redis pub/sub so a cancel
//  hitting any instance reaches the instance running the stream — noted in docs.)

const controllers = new Map<string, AbortController>();

export function register(conversationId: string): AbortController {
  cancel(conversationId); // abort any previous in-flight call for this convo
  const ctrl = new AbortController();
  controllers.set(conversationId, ctrl);
  return ctrl;
}

export function release(conversationId: string, ctrl: AbortController): void {
  if (controllers.get(conversationId) === ctrl) controllers.delete(conversationId);
}

export function cancel(conversationId: string): boolean {
  const ctrl = controllers.get(conversationId);
  if (!ctrl) return false;
  ctrl.abort();
  controllers.delete(conversationId);
  return true;
}
