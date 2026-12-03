import { DocsLayout } from "fumadocs-ui/layouts/docs";
import { Archive, Layers2 } from "lucide-react";
import type { ReactNode } from "react";

import { baseOptions } from "@/lib/layout.shared";
import { source } from "@/lib/source";

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <DocsLayout
      {...baseOptions()}
      links={[]}
      tabs={{
        transform: (tab, folder) => {
          const current = folder.$id === "(latest)";
          const Icon = current ? Layers2 : Archive;
          return {
            ...tab,
            icon: (
              <span className="docs-version-icon">
                <Icon aria-hidden="true" size={15} />
              </span>
            ),
            title: (
              <span className="docs-version">
                <span className="docs-version-label">
                  <span className="sr-only">Documentation </span>Version
                </span>
                <span className="docs-version-number">{tab.title}</span>
                <span className="docs-version-status" data-current={current}>
                  {current ? "Current" : "Archive"}
                </span>
              </span>
            ),
            description: undefined,
          };
        },
      }}
      tree={source.pageTree}
      sidebar={{
        className: "bg-fd-background",
      }}
    >
      {children}
    </DocsLayout>
  );
}
