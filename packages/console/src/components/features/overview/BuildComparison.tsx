import { useState } from "react";

import { SandboxBadge } from "@/components/features/native-builds/SandboxBadge";
import { HashValueDisplay } from "@/components/HashValueDisplay";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { OverviewBuild } from "@/lib/build-overview";
import { platformLabel } from "@/lib/native-builds";

const FIELDS = [
  { key: "fingerprintHash", label: "Fingerprint" },
  { key: "buildKey", label: "Build key" },
] as const;

/** Whether two hashes match: unknown when either build recorded none. */
const compare = (a: string | null, b: string | null) =>
  !a || !b ? "Unknown" : a === b ? "Match" : "Different";

/** A build as the pickers name it, such as `iOS · 1.7.0 (66) · IPA · beta`. */
const buildName = (build: OverviewBuild) =>
  [platformLabel(build.platform), build.version, build.artifact, build.channel]
    .filter(Boolean)
    .join(" · ");

/** A build's hash as Native builds shows it, past a build key's prefix. */
function ComparedHash({ hash }: { readonly hash: string | null }) {
  return hash ? (
    <HashValueDisplay display={hash.replace(/^nbk1:/, "")} value={hash} />
  ) : (
    <span className="text-muted-foreground">Not recorded</span>
  );
}

function BuildPicker({
  label,
  builds,
  value,
  onChange,
}: {
  readonly label: string;
  readonly builds: readonly OverviewBuild[];
  readonly value: string;
  readonly onChange: (id: string) => void;
}) {
  const items = builds.map((build) => ({
    value: build.id,
    label: buildName(build),
  }));
  return (
    <Select
      items={items}
      value={value}
      onValueChange={(next) => {
        if (next) onChange(next);
      }}
    >
      <SelectTrigger
        aria-label={label}
        className="w-full min-w-0 data-[size=default]:h-11 sm:data-[size=default]:h-8"
      >
        <SelectValue className="truncate" />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {builds.map((build) => (
            <SelectItem key={build.id} value={build.id}>
              {buildName(build)}
              <SandboxBadge build={{ is_sandbox: build.isSandbox }} />
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}

/**
 * Two builds of one platform side by side, by what decides whether they share
 * OTAs (the fingerprint) and inputs (the build key). It opens on the newest
 * build that has another to compare with.
 */
export function BuildComparison({
  builds,
  hasAnyBuilds,
}: {
  readonly builds: readonly OverviewBuild[];
  /** Whether the overview read any build at all, in any period. */
  readonly hasAnyBuilds: boolean;
}) {
  const [firstId, setFirstId] = useState<string>();
  const [secondId, setSecondId] = useState<string>();
  const candidates = builds.filter((build) =>
    builds.some(
      (other) => other.id !== build.id && other.platform === build.platform,
    ),
  );
  const first = candidates.find(({ id }) => id === firstId) ?? candidates[0];
  const others = candidates.filter(
    ({ id, platform }) => platform === first?.platform && id !== first.id,
  );
  const second = others.find(({ id }) => id === secondId) ?? others[0];

  if (!first || !second) {
    return (
      <p className="p-6 text-center text-muted-foreground">
        {hasAnyBuilds ? (
          "Choose a period with at least two builds of one platform."
        ) : (
          <>
            No native builds yet. Build one with{" "}
            <code className="font-mono text-xs">native-build android</code> or{" "}
            <code className="font-mono text-xs">native-build ios</code>, or
            import one built elsewhere with{" "}
            <code className="font-mono text-xs">native-build import</code>.
          </>
        )}
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-4 p-4 sm:px-6">
      <div className="grid gap-3 sm:grid-cols-2">
        <BuildPicker
          label="First build"
          builds={candidates}
          value={first.id}
          onChange={setFirstId}
        />
        <BuildPicker
          label="Second build"
          builds={others}
          value={second.id}
          onChange={setSecondId}
        />
      </div>
      {FIELDS.map(({ key, label }) => (
        <section aria-label={label} className="flex flex-col gap-2" key={key}>
          <h3 className="font-medium">
            {label} · {compare(first[key], second[key])}
          </h3>
          <div className="grid grid-cols-2 gap-3">
            {[first, second].map((build) => (
              <div className="min-w-0" key={build.id}>
                <ComparedHash hash={build[key]} />
              </div>
            ))}
          </div>
        </section>
      ))}
      <p className="text-muted-foreground">
        Builds with the same fingerprint have compatible native code. A build
        key identifies a build's inputs; matching keys don't prove that one
        build was reused for the other.
      </p>
    </div>
  );
}
