import React from "react";

import { Stack } from "../route-stack";
import { ArmHeadlessTransferActionScreen } from "../screens/arm-headless-transfer-action-screen";

export const armHeadlessTransferActionRoute = (
  <Stack.Screen
    name="ArmHeadlessTransferAction"
    component={ArmHeadlessTransferActionScreen}
  />
);
