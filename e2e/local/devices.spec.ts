import { describe, expect, it } from "vitest";

import { selectLocalDevice } from "./devices.ts";

describe("local OTA device selection", () => {
  it("prefers a free booted simulator and requires an ID for duplicate names", () => {
    const simulator = { kind: "simulator", target: "mobile" } as const;
    const booted = { ...simulator, id: "booted", name: "iPhone", booted: true };
    const stopped = { ...simulator, id: "stopped", name: "iPhone" };
    const devices = [booted, stopped];
    expect(selectLocalDevice("ios", devices)).toBe(booted);
    expect(selectLocalDevice("ios", devices, "stopped")).toBe(stopped);
    expect(() => selectLocalDevice("ios", devices, "iPhone")).toThrow(
      "--devices",
    );
  });

  it("selects a stopped AVD by name without selecting a real phone", () => {
    const avd = {
      id: "api35",
      name: "api35",
      kind: "emulator",
      target: "mobile",
      booted: false,
    } as const;
    const phone = {
      id: "usb",
      name: "Pixel",
      kind: "device",
      target: "mobile",
      booted: true,
    } as const;
    expect(selectLocalDevice("android", [phone, avd])).toBe(avd);
    expect(selectLocalDevice("android", [phone, avd], "api35")).toBe(avd);
    expect(() => selectLocalDevice("android", [phone, avd], "usb")).toThrow(
      "--devices",
    );
  });

  it("keeps an AVD name selectable after Android assigns the serial", () => {
    const avd = {
      id: "emulator-5554",
      name: "API 35",
      avd: "api35",
      kind: "emulator",
      target: "mobile",
      booted: true,
    } as const;
    expect(selectLocalDevice("android", [avd], "api35").id).toBe(
      "emulator-5554",
    );
  });
});
