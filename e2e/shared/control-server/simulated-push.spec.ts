import { expect, it } from "vitest";

import { isRejectedSimulatedPush } from "./simulated-push.ts";

it("separates terminal simulator rejection from an unknown notification outcome", () => {
  expect(
    isRejectedSimulatedPush(
      new Error(
        "Underlying error (domain=UNErrorDomain, code=1401):\nNotification has no user visible content",
      ),
    ),
  ).toBe(true);
  expect(
    isRejectedSimulatedPush(
      new Error(
        "An error was encountered processing the command (domain=UNErrorDomain, code=2003):\nRepository could not save notification. Source is not authorized",
      ),
    ),
  ).toBe(true);
  expect(
    isRejectedSimulatedPush(
      new Error("simctl push connection interrupted after delivery"),
    ),
  ).toBe(false);
  expect(
    isRejectedSimulatedPush(
      new Error(
        "Underlying error (domain=UNErrorDomain, code=2003): repository timed out",
      ),
    ),
  ).toBe(false);
});
