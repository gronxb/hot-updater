import { StackRouter, useNavigationBuilder } from "@react-navigation/native";
import React from "react";
import { View } from "react-native";

import { registeredRouteElements } from "./registered-route-elements";
import { styles } from "./styles";

// QA links reset to one screen. Render that route without UIKit navigation
// chrome, so its toolbar cannot cover the screen's controls in accessibility.
export function E2eStack(): React.JSX.Element {
  const { state, descriptors, NavigationContent } = useNavigationBuilder(
    StackRouter,
    { children: registeredRouteElements, initialRouteName: "Ready" },
  );
  const route = state.routes[state.index]!;
  return (
    <NavigationContent>
      <View style={styles.content}>{descriptors[route.key]!.render()}</View>
    </NavigationContent>
  );
}
