import React from "react";
import { NativeModules, Platform } from "react-native";

import { readE2eRuntimeConfig } from "../../e2eRuntimeConfig";
import { ActionButtonScreen } from "./action-button-screen";

async function armBackgroundTransfer() {
  const { headlessTransferURL } = await readE2eRuntimeConfig();
  if (!headlessTransferURL) throw new Error("No background transfer was armed");
  await NativeModules.E2ELaunchArguments.armBackgroundTransfer(
    headlessTransferURL,
  );
}

export const ArmHeadlessTransferActionScreen = () =>
  Platform.OS === "ios" ? (
    <ActionButtonScreen
      testID="action-arm-headless-transfer"
      title="Schedule background download"
      onPress={armBackgroundTransfer}
    />
  ) : null;
