import type { HotUpdaterInstallReport } from "@hot-updater/react-native";
import { useFocusEffect } from "@react-navigation/native";
import React, { useCallback, useState } from "react";

import { ValueText } from "../components";
import { hotUpdater } from "../runtime";
import { useE2eRuntimeModelContext } from "../runtime-model-context";

export const RuntimeReleaseStateScreen = () => {
  const model = useE2eRuntimeModelContext();
  const [report, setReport] = useState<HotUpdaterInstallReport | null>(null);
  const [isReady, setIsReady] = useState(false);
  useFocusEffect(
    useCallback(() => {
      let isActive = true;
      setIsReady(false);
      void Promise.all([
        model.refreshRuntimeSnapshot(),
        hotUpdater.getLastInstallReport?.(),
      ]).then(([, lastReport]) => {
        if (!isActive) return;
        setReport(lastReport ?? null);
        setIsReady(true);
      });
      return () => {
        isActive = false;
      };
    }, [model.refreshRuntimeSnapshot]),
  );
  const snapshot = model.runtimeSnapshot;
  if (!isReady) return null;
  return (
    <ValueText
      testID="runtime-release-state"
      value={JSON.stringify({
        appliedPatchReleaseId:
          report?.outcome === "staged" &&
          report.transfers.some(
            (t) =>
              t.method === "bsdiff" &&
              t.outcome === "applied" &&
              (t.downloadedBytes ?? 0) > 0,
          )
            ? report.releaseId
            : null,
        activeReleaseId: snapshot.activeReleaseId,
        appVersion: snapshot.appVersion,
        fingerprintHash: snapshot.fingerprintHash,
        catalogId: snapshot.catalogId,
        channel: snapshot.channel,
        generation: snapshot.generation,
        highWater: JSON.parse(snapshot.highWater),
        scopeKey: snapshot.scopeKey,
        selectionContextHash: snapshot.selectionContextHash,
        selectionKind: snapshot.selectionKind,
      })}
    />
  );
};
