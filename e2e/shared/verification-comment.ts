export type VerificationRow = {
  example: string;
  platform: "ios" | "android";
  profile: string;
  scenarios: readonly string[];
  provider: string;
  device: string;
};

type ParsedRow = {
  example: string;
  platform: "ios" | "android";
  profile: string;
  scope: string;
  provider: string;
  device: string;
};

type Signal = "success" | "running" | "failure" | "queued";

export const verificationMarker = (sha: string) =>
  `<!-- hot-updater-sdk:${sha} -->`;

const ROW_RE =
  /^\| ([\w.-]+) \| (ios|android) \| ([\w.-]+) \| ([\w.-]+) \| (?:(?:🟢|🟡|🔴|⚪|⚫) )?([A-Za-z][A-Za-z ]*) \| (?:(?:🟢|🟡|🔴|⚪|⚫) )?([A-Za-z][A-Za-z ]*) \|$/;

function signalIcon(signal: Signal): string {
  switch (signal) {
    case "success":
      return "🟢";
    case "running":
      return "🟡";
    case "failure":
      return "🔴";
    case "queued":
      return "⚪";
  }
}

function cellSignal(status: string): Signal {
  if (status === "Passed") return "success";
  if (status === "Running") return "running";
  if (status === "Queued" || status === "Not requested") return "queued";
  return "failure";
}

function formatCell(status: string): string {
  return `${signalIcon(cellSignal(status))} ${status}`;
}

function rowSignal(row: ParsedRow): Signal {
  const provider = cellSignal(row.provider);
  const device = cellSignal(row.device);
  if (provider === "running" || device === "running") return "running";
  if (provider === "queued" || row.device === "Queued") return "queued";
  if (provider === "failure" || device === "failure") return "failure";
  if (
    provider === "success" &&
    (device === "success" || row.device === "Not requested")
  ) {
    return "success";
  }
  return "queued";
}

function overallSignal(rows: readonly ParsedRow[]): Signal {
  if (!rows.length) return "queued";
  const signals = rows.map(rowSignal);
  if (signals.includes("running")) return "running";
  if (signals.includes("queued")) return "queued";
  if (signals.includes("failure")) return "failure";
  return "success";
}

function formatCounts(rows: readonly ParsedRow[]): string {
  const signals = rows.map(rowSignal);
  const order: readonly [Signal, string][] = [
    ["success", "passed"],
    ["failure", "failed"],
    ["running", "running"],
    ["queued", "queued"],
  ];
  return order
    .map(
      ([signal, label]) =>
        [signals.filter((item) => item === signal).length, label] as const,
    )
    .filter(([count]) => count > 0)
    .map(([count, label]) => `${count} ${label}`)
    .join(", ");
}

function headingLine(rows: readonly ParsedRow[]): string {
  const status = overallSignal(rows);
  const counts = formatCounts(rows);
  const suffix = counts ? `: ${counts}.` : ".";
  const text =
    status === "running"
      ? `HotUpdater E2E is running${suffix}`
      : status === "queued"
        ? `HotUpdater E2E queued${suffix}`
        : status === "success"
          ? `HotUpdater E2E passed${suffix}`
          : `HotUpdater E2E failed${suffix}`;
  return `### ${signalIcon(status)} ${text}`;
}

// A partial run replaces the last result for its own cells only. Accept
// generated rows from the same revision, never arbitrary comment markup.
export function verificationComment(
  sha: string,
  previous: string,
  selection: VerificationRow[],
  options: { runUrl?: string } = {},
) {
  const marker = verificationMarker(sha);
  const rows = new Map<string, ParsedRow>();
  const key = (example: string, platform: string, profile: string) =>
    [example, platform, profile].join("/");
  if (previous.startsWith(marker + "\n")) {
    for (const line of previous.split("\n")) {
      const fields = ROW_RE.exec(line);
      if (fields) {
        const parsed: ParsedRow = {
          example: fields[1]!,
          platform: fields[2] as "ios" | "android",
          profile: fields[3]!,
          scope: fields[4]!,
          provider: fields[5]!.trim(),
          device: fields[6]!.trim(),
        };
        rows.set(key(parsed.example, parsed.platform, parsed.profile), parsed);
      }
    }
  }
  for (const {
    example,
    platform,
    profile,
    scenarios,
    provider,
    device,
  } of selection) {
    const scope =
      scenarios.length === 1 ? scenarios[0]! : String(scenarios.length);
    rows.set(key(example, platform, profile), {
      example,
      platform,
      profile,
      scope,
      provider: provider.trim(),
      device: device.trim(),
    });
  }
  const ordered = [...rows.values()];
  const meta = [`- Head: \`${sha}\``];
  if (
    options.runUrl &&
    /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/actions\/runs\/\d+$/.test(
      options.runUrl,
    )
  ) {
    meta.push(`- Workflow run: ${options.runUrl}`);
  }
  return [
    marker,
    headingLine(ordered),
    "",
    ...meta,
    "",
    "| Example | Platform | Profile | Scenarios | Provider read | Device |",
    "|---|---|---|---|---|---|",
    ...ordered.map(
      ({ example, platform, profile, scope, provider, device }) =>
        `| ${example} | ${platform} | ${profile} | ${scope} | ${formatCell(provider)} | ${formatCell(device)} |`,
    ),
  ].join("\n");
}
