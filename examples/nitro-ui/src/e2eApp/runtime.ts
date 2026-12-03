import { HotUpdater, insights, remoteConfig } from "@hot-updater/nitro-ui";

import { QAHost } from "../../Modules/QAHost/src/QAHost.nitro";

const analytics = insights();
const configuration = remoteConfig({
  defaults: { e2e_message: "in-app default", e2e_limit: 1, e2e_flag: true },
  minimumFetchIntervalMs: 0,
});

export function initialize() {
  if (QAHost.isHeadless()) return null;
  // The controller passes its server with each launch; an app writes its own here.
  const { baseURL, clientKey } = JSON.parse(QAHost.updateServer()) as {
    baseURL: string;
    clientKey?: string;
  };
  const requestHeaders: Record<string, string> = clientKey
    ? { "x-api-key": clientKey }
    : {};
  const server = { baseURL, requestHeaders };
  if (!HotUpdater.supportsClientPlugins()) {
    HotUpdater.init(server);
    return null;
  }
  const sdk = HotUpdater.init({
    ...server,
    plugins: [analytics, configuration],
  });
  sdk.insights.setUser({ userId: "detox-e2e" });
  return sdk;
}

export const plugins = initialize();
export const configURL = QAHost.runtimeConfigURL();
export { QAHost };

export interface ScreenState {
  channelActionResult: string;
  cohortActionResult: string;
  cohortInput: string | null;
  runtimeChannelInput: string;
  updateActionResult: string;
  startupCheckEpoch: string;
  startupCheckSettledEpoch: string;
}

async function readConfig(): Promise<{
  screenState: Partial<ScreenState>;
  headlessTransferURL?: string;
}> {
  if (!configURL) return { screenState: {} };
  const response = await fetch(configURL);
  if (!response.ok)
    throw new Error(`Runtime config returned HTTP ${response.status}`);
  return (await response.json()) as {
    screenState: Partial<ScreenState>;
    headlessTransferURL?: string;
  };
}

export async function readScreenState(): Promise<Partial<ScreenState>> {
  return (await readConfig()).screenState;
}

export async function armHeadlessTransfer() {
  const { headlessTransferURL } = await readConfig();
  if (!headlessTransferURL)
    throw new Error("The controller has not prepared a background transfer.");
  await QAHost.armBackgroundTransfer(headlessTransferURL);
}

export async function publishScreenState(patch: Partial<ScreenState>) {
  if (!configURL) return;
  const response = await fetch(
    configURL.replace(/\/runtime-config$/, "/screen-state"),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    },
  );
  if (!response.ok)
    throw new Error(`Screen state returned HTTP ${response.status}`);
}
