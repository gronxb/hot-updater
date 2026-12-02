import React from "react";
import { NativeModules, Platform } from "react-native";

import { readE2eRuntimeConfig } from "../../e2eRuntimeConfig";
import { Button, ValueText } from "../components";

async function armBackgroundTransfer() {
  const { headlessTransferURL } = await readE2eRuntimeConfig();
  if (!headlessTransferURL) throw new Error("No background transfer was armed");
  await NativeModules.E2ELaunchArguments.armBackgroundTransfer(
    headlessTransferURL,
  );
}

export const ReadyScreen = () => (
  <>
    <ValueText testID="e2e-ready-status" value="Ready" />
    {Platform.OS === "ios" && (
      <Button
        testID="action-arm-headless-transfer"
        title="Schedule background download"
        onPress={armBackgroundTransfer}
      />
    )}
  </>
);
