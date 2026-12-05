// @vitest-environment jsdom

import type { HotUpdaterInstallProgress } from "@hot-updater/protocol";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createWrap,
  type HotUpdaterFallbackComponentProps,
  type WrapContext,
} from "./wrap";

function App({ name }: { name: string }) {
  return createElement("p", null, `app ${name}`);
}

function Splash({ status, progress }: HotUpdaterFallbackComponentProps) {
  return createElement("p", null, `${status} ${progress}`);
}

function setup(overrides: Partial<WrapContext> = {}) {
  const listeners = new Set<(progress: HotUpdaterInstallProgress) => void>();
  const context = {
    checkForUpdate: vi.fn<WrapContext["checkForUpdate"]>(async () => null),
    reload: vi.fn(async () => {}),
    getBundleId: () => "running-release",
    subscribe: vi.fn<WrapContext["subscribe"]>((listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    }),
    onError: vi.fn(),
    ...overrides,
  };
  const progress = (downloadedBytes: number, totalBytes: number) =>
    act(() => {
      for (const listener of listeners)
        listener({
          phase: "downloading",
          releaseId: "release",
          bundleId: "artifact",
          downloadedBytes,
          totalBytes,
          transfers: [],
        });
    });
  return { context, wrap: createWrap(context), progress };
}

describe("HotUpdater.wrap", () => {
  afterEach(cleanup);

  it("renders the app and reports the running release when no update applies", async () => {
    const { context, wrap } = setup();
    const onUpdateProcessCompleted = vi.fn();
    const Root = wrap({
      updateStrategy: "appVersion",
      fallbackComponent: Splash,
      onUpdateProcessCompleted,
    })(App);
    render(createElement(Root, { name: "home" }));

    expect(screen.getByText("CHECK_FOR_UPDATE 0")).toBeTruthy();
    await screen.findByText("app home");
    expect(context.checkForUpdate).toHaveBeenCalledWith({
      updateStrategy: "appVersion",
    });
    expect(onUpdateProcessCompleted).toHaveBeenCalledWith({
      status: "UP_TO_DATE",
      shouldForceUpdate: false,
      message: null,
      id: "running-release",
    });
  });

  it("installs an optional update in the background without reloading", async () => {
    const updateBundle = vi.fn(async () => true);
    const { context, wrap } = setup({
      checkForUpdate: async () => ({
        id: "release",
        status: "UPDATE",
        shouldForceUpdate: false,
        message: "Fixes",
        updateBundle,
      }),
    });
    const onUpdateProcessCompleted = vi.fn();
    const Root = wrap({
      updateStrategy: "fingerprint",
      fallbackComponent: Splash,
      onUpdateProcessCompleted,
    })(App);
    render(createElement(Root, { name: "home" }));

    await screen.findByText("app home");
    expect(updateBundle).toHaveBeenCalledOnce();
    expect(context.reload).not.toHaveBeenCalled();
    expect(onUpdateProcessCompleted).toHaveBeenCalledWith({
      id: "release",
      status: "UPDATE",
      shouldForceUpdate: false,
      message: "Fixes",
    });
  });

  it("shows the download's progress during a forced update, then reloads", async () => {
    let finish: (installed: boolean) => void = () => {};
    const { context, wrap, progress } = setup({
      checkForUpdate: async () => ({
        id: "release",
        status: "UPDATE",
        shouldForceUpdate: true,
        updateBundle: () =>
          new Promise<boolean>((resolve) => {
            finish = resolve;
          }),
      }),
    });
    const onProgress = vi.fn();
    const Root = wrap({
      updateStrategy: "appVersion",
      fallbackComponent: Splash,
      onProgress,
    })(App);
    render(createElement(Root, { name: "home" }));

    await screen.findByText("UPDATING 0");
    progress(25, 100);
    expect(screen.getByText("UPDATING 0.25")).toBeTruthy();
    expect(onProgress).toHaveBeenLastCalledWith(0.25);
    await act(async () => finish(true));
    await screen.findByText("app home");
    expect(context.reload).toHaveBeenCalledOnce();
  });

  it("leaves the reload to the app when reloadOnForceUpdate is false", async () => {
    const { context, wrap } = setup({
      checkForUpdate: async () => ({
        id: "release",
        status: "UPDATE",
        shouldForceUpdate: true,
        updateBundle: async () => true,
      }),
    });
    const onUpdateProcessCompleted = vi.fn();
    const Root = wrap({
      updateStrategy: "appVersion",
      reloadOnForceUpdate: false,
      onUpdateProcessCompleted,
    })(App);
    render(createElement(Root, { name: "home" }));

    expect(screen.getByText("app home")).toBeTruthy();
    await waitFor(() => expect(onUpdateProcessCompleted).toHaveBeenCalled());
    expect(context.reload).not.toHaveBeenCalled();
    expect(context.subscribe).not.toHaveBeenCalled();
  });

  it("reports a failed check or forced download and renders the app", async () => {
    const failure = new Error("offline");
    const { context, wrap } = setup({
      checkForUpdate: async () => {
        throw failure;
      },
    });
    const Root = wrap({
      updateStrategy: "appVersion",
      fallbackComponent: Splash,
    })(App);
    render(createElement(Root, { name: "home" }));
    await screen.findByText("app home");
    expect(context.onError).toHaveBeenCalledWith(failure);

    cleanup();
    const forced = setup({
      checkForUpdate: async () => ({
        id: "release",
        status: "UPDATE",
        shouldForceUpdate: true,
        updateBundle: async () => false,
      }),
    });
    const Forced = forced.wrap({ updateStrategy: "appVersion" })(App);
    render(createElement(Forced, { name: "home" }));
    await screen.findByText("app home");
    expect(forced.context.onError).toHaveBeenCalledWith(
      new Error("New update was found but failed to download the bundle."),
    );
    expect(forced.context.reload).not.toHaveBeenCalled();
  });
});
