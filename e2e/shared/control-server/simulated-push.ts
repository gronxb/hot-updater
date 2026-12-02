/** UserNotifications refused the payload before delivery. Transport failures do not prove that. */
export function isRejectedSimulatedPush(error: unknown): error is Error {
  if (!(error instanceof Error)) return false;
  return (
    (/domain=UNErrorDomain, code=1401\)/.test(error.message) &&
      error.message.includes("Notification has no user visible content")) ||
    (/domain=UNErrorDomain, code=2003\)/.test(error.message) &&
      error.message.includes("Source is not authorized"))
  );
}
