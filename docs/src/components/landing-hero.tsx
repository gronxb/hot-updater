"use client";
import { Github } from "lucide-react";
import { Link } from "waku";

import { Logo } from "./Logo";
import { runDeployDemo } from "./terminal/deploy-demo";
import { TerminalEmulator } from "./terminal/terminal-emulator";

export function LandingHero() {
  return (
    <div className="relative overflow-hidden bg-fd-background">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-20 sm:py-24 lg:py-32">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-10 lg:gap-16 items-center">
          {/* Left side - Content */}
          <div className="space-y-8 sm:space-y-8">
            {/* Title */}
            <div className="space-y-3 sm:space-y-4">
              <h1 className="text-4xl sm:text-5xl lg:text-6xl xl:text-7xl font-bold tracking-tight">
                <div className="flex items-center gap-4">
                  <Logo className="h-6 sm:h-10 lg:h-12 xl:h-16 shrink-0" />
                  <span className="bg-linear-to-r from-orange-400 via-orange-400 to-orange-500 bg-clip-text text-transparent">
                    Hot Updater
                  </span>
                </div>
              </h1>
              <p className="text-lg sm:text-xl lg:text-2xl text-fd-muted-foreground max-w-xl">
                Self-hosted over-the-air updates for mobile frameworks
              </p>
              <nav
                aria-label="Supported frameworks"
                className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm"
              >
                <span className="text-fd-muted-foreground">
                  Supported frameworks
                </span>
                <Link
                  to="/docs/get-started/installation"
                  className="underline underline-offset-4"
                >
                  React Native
                </Link>
                <Link
                  to="/docs/get-started/nitro/installation"
                  className="underline underline-offset-4"
                >
                  Nitro UI
                </Link>
              </nav>
            </div>

            {/* Setup: with an agent, or with the CLI's interactive init */}
            <div className="relative w-full max-w-md">
              <div className="relative rounded-lg border border-fd-border bg-fd-card/80 backdrop-blur-sm px-3 sm:px-4 py-3 sm:py-4 shadow-lg space-y-3">
                <div className="space-y-1.5">
                  <p className="text-xs text-fd-muted-foreground">
                    <span className="text-orange-500">1.</span> Terminal
                  </p>
                  <code className="block text-xs sm:text-sm font-mono text-fd-foreground break-words">
                    npx skills@latest add hot-updater/skills
                  </code>
                </div>
                <div className="space-y-1.5 border-t border-fd-border pt-3">
                  <p className="text-xs text-fd-muted-foreground">
                    <span className="text-orange-500">2.</span> Your agent
                  </p>
                  <code className="block text-xs sm:text-sm font-mono text-fd-foreground break-words">
                    $hot-updater Set up this app and test OTA.
                  </code>
                </div>
                <div className="flex items-center gap-3 text-xs text-fd-muted-foreground">
                  <span className="h-px flex-1 bg-fd-border" />
                  or
                  <span className="h-px flex-1 bg-fd-border" />
                </div>
                <div className="space-y-1.5">
                  <p className="text-xs text-fd-muted-foreground">
                    Interactive CLI setup
                  </p>
                  <code className="block text-xs sm:text-sm font-mono text-fd-foreground break-words">
                    npx hot-updater init
                  </code>
                </div>
              </div>
            </div>

            {/* CTA buttons */}
            <div className="flex flex-wrap items-center gap-3 sm:gap-4">
              <Link
                unstable_prefetchOnView
                to="/docs/get-started/introduction"
                className="inline-flex items-center justify-center rounded-lg bg-linear-to-r from-orange-400 to-orange-500 px-5 sm:px-6 py-2.5 sm:py-3 text-sm font-semibold text-white shadow-lg transition-all hover:shadow-orange-500/30 hover:scale-105"
              >
                Get started
              </Link>
              <a
                href="https://github.com/gronxb/hot-updater"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-2 rounded-lg border border-fd-border bg-fd-card/50 px-5 sm:px-6 py-2.5 sm:py-3 text-sm font-semibold text-fd-foreground backdrop-blur-sm transition-all hover:bg-fd-accent/50 hover:border-fd-border/70"
              >
                <Github className="w-4 h-4" />
                GitHub
              </a>
            </div>
          </div>

          {/* Right side - Terminal Demo */}
          <div className="relative mt-8 lg:mt-0">
            <div className="absolute -inset-2 sm:-inset-4 bg-linear-to-r from-orange-500/20 to-red-600/20 rounded-2xl blur-2xl opacity-50 sm:opacity-100" />
            <div className="relative rounded-xl border border-zinc-800 bg-zinc-950/95 backdrop-blur-xl shadow-2xl overflow-hidden">
              {/* Terminal header */}
              <div className="flex items-center gap-2 px-3 sm:px-4 py-2 sm:py-3 border-b border-zinc-800 bg-zinc-900/80">
                <div className="flex gap-1.5">
                  <div className="w-2.5 h-2.5 sm:w-3 sm:h-3 rounded-full bg-red-500/80" />
                  <div className="w-2.5 h-2.5 sm:w-3 sm:h-3 rounded-full bg-yellow-500/80" />
                  <div className="w-2.5 h-2.5 sm:w-3 sm:h-3 rounded-full bg-green-500/80" />
                </div>
                <span className="ml-2 text-[10px] sm:text-xs text-zinc-500 font-mono">
                  terminal
                </span>
              </div>

              {/* Terminal */}
              <div className="p-2 sm:p-4 min-h-[300px] sm:min-h-[392px]">
                <TerminalEmulator onReady={runDeployDemo} />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
