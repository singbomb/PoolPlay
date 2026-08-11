/*
 * PoolPlay - Collegiate club volleyball tournament hub
 * Copyright (C) 2026 Andrew Chang
 * 
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 * 
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 * 
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */

import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { HeaderNav } from "@/components/layout/header-nav";
import { PoolPlayMark } from "@/components/layout/poolplay-mark";
import { ThemeToggle } from "@/components/theme-toggle";
import { UserMenu } from "@/components/layout/user-menu";
import { Trophy, Users, Calendar, Zap, ArrowRight, Volleyball } from "lucide-react";
import { cn } from "@/lib/utils";
import { getCurrentAuthProfile } from "@/lib/auth";
import { getFeaturedTournaments } from "@/lib/marketing/featured-tournaments";
import { loadPublicHomepageData } from "@/lib/marketing/homepage-data";
import { pageMetadata } from "@/lib/metadata";
import { PublicSiteFooter } from "@/components/layout/public-site-footer";
import { TournamentDemoSection } from "@/components/marketing/tournament-demo-section";
import { AudienceSplitSection } from "@/components/marketing/audience-split-section";
import { FeaturedTournamentsSection } from "@/components/marketing/featured-tournaments-section";
import { OperationsFeaturesSection } from "@/components/marketing/operations-features-section";

export const metadata = pageMetadata("Home");

export const dynamic = "force-dynamic";

const FEATURES = [
  {
    icon: Trophy,
    title: "Tournament Management",
    desc: "Spin up divisions, pools, and brackets, then run the whole event from draft to finals.",
    accent: "from-primary/15 to-primary/5 text-primary",
  },
  {
    icon: Users,
    title: "Team Registration",
    desc: "Register your club, manage rosters and jersey numbers, and track application status.",
    accent: "from-secondary/15 to-secondary/5 text-secondary",
  },
  {
    icon: Calendar,
    title: "Smart Scheduling",
    desc: "Auto-generate court assignments and time slots with warmup windows built in.",
    accent: "from-primary/15 to-primary/5 text-primary",
  },
  {
    icon: Zap,
    title: "Live Scoring",
    desc: "Real-time set scores and standings so players, captains, and fans never lose the thread.",
    accent: "from-secondary/15 to-secondary/5 text-secondary",
  },
];

const STATS = [
  { value: "50+", label: "Teams per tournament" },
  { value: "1,000+", label: "Matches tracked" },
  { value: "9", label: "Regions nationwide" },
];

export default async function HomePage() {
  const { user, tournaments } = await loadPublicHomepageData({
    loadAuthProfile: getCurrentAuthProfile,
    loadFeaturedTournaments: () => getFeaturedTournaments(6),
  });

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-40 border-b bg-background/95 backdrop-blur-sm transition-[background-color,backdrop-filter] duration-300 ease-out motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-top-1">
        <div className="container mx-auto flex h-14 items-center justify-between gap-4 px-4 transition-[padding,gap] duration-300 ease-out">
          <div className="flex min-w-0 items-center gap-4 sm:gap-6">
            <PoolPlayMark href="/" wordmarkClassName="text-lg" />
            <HeaderNav />
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <ThemeToggle />
            {user ? (
              <UserMenu fullName={user.fullName} email={user.email} />
            ) : (
              <>
                <Link
                  href="/login"
                  className={buttonVariants({ variant: "ghost" })}
                >
                  Sign In
                </Link>
                <Link href="/signup" className={buttonVariants()}>
                  Get Started
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1">
        <section className="relative flex min-h-[calc(100svh-3.5rem)] overflow-hidden">
          {/* Decorative backdrop */}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 -z-10 text-foreground/[0.07] bg-dot-grid [mask-image:radial-gradient(ellipse_80%_60%_at_50%_0%,black,transparent)]"
          />
          <div
            aria-hidden
            className="pointer-events-none absolute -left-32 top-[-10%] -z-10 h-96 w-96 rounded-full bg-primary/20 blur-3xl"
          />
          <div
            aria-hidden
            className="pointer-events-none absolute -right-32 top-[10%] -z-10 h-96 w-96 rounded-full bg-secondary/20 blur-3xl"
          />

          <div className="container mx-auto flex flex-1 items-center justify-center px-4 py-16 text-center sm:py-20">
            <div className="mx-auto flex max-w-3xl flex-col items-center">
              <span className="inline-flex items-center gap-2 rounded-full border bg-card/70 px-4 py-1.5 text-xs font-medium text-muted-foreground shadow-sm backdrop-blur-sm">
                <Volleyball className="h-3.5 w-3.5 text-primary" />
                Built for collegiate club volleyball
              </span>

              <h1 className="mt-6 text-balance text-5xl font-bold leading-[1.05] tracking-tight sm:text-6xl md:text-7xl">
                Run the whole
                <br />
                tournament on{" "}
                <span className="text-gradient-brand">PoolPlay</span>
              </h1>

              <p className="mx-auto mt-6 max-w-xl text-pretty text-base text-muted-foreground sm:text-lg">
                Pools, brackets, court scheduling, and live scores in one place,
                so hosts, teams, and fans can ditch the spreadsheets and group
                chats.
              </p>

              {!user && (
                <div className="mt-9 flex flex-col items-center gap-3 sm:flex-row">
                  <Link
                    href="/signup"
                    className={buttonVariants({
                      size: "lg",
                      className: "group h-11 px-6 text-sm shadow-lg shadow-primary/20",
                    })}
                  >
                    Create Account
                    <ArrowRight className="ml-1 h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                  </Link>
                  <Link
                    href="/explore"
                    className={buttonVariants({
                      size: "lg",
                      variant: "outline",
                      className: "h-11 px-6 text-sm",
                    })}
                  >
                    Browse Tournaments
                  </Link>
                  <Link
                    href="#demo"
                    className={buttonVariants({
                      size: "lg",
                      variant: "ghost",
                      className: "h-11 px-6 text-sm",
                    })}
                  >
                    Watch demo
                  </Link>
                </div>
              )}

              <dl className="mt-14 grid w-full max-w-lg grid-cols-3 gap-px overflow-hidden rounded-2xl border bg-border/60 shadow-sm">
                {STATS.map((stat) => (
                  <div
                    key={stat.label}
                    className="flex flex-col items-center gap-1 bg-card/80 px-3 py-5 backdrop-blur-sm"
                  >
                    <dt className="order-2 text-xs text-muted-foreground">
                      {stat.label}
                    </dt>
                    <dd className="order-1 font-heading text-2xl font-bold text-gradient-brand sm:text-3xl">
                      {stat.value}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>
        </section>

        <AudienceSplitSection />

        <TournamentDemoSection />

        <FeaturedTournamentsSection tournaments={tournaments} />

        <section className="relative border-t">
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 bg-line-grid [mask-image:radial-gradient(ellipse_70%_80%_at_50%_50%,black,transparent)]"
          />
          <div className="container relative mx-auto px-4 py-20">
            <div className="max-w-2xl">
              <h2 className="text-balance text-3xl font-bold tracking-tight sm:text-4xl">
                Everything to run game day
              </h2>
              <p className="mt-3 max-w-xl text-pretty text-muted-foreground">
                From the first registration to the final point.
              </p>
            </div>

            <div className="mt-12 overflow-hidden rounded-3xl ring-1 ring-border/70">
              {FEATURES.map((feature, index) => (
                <article
                  key={feature.title}
                  className={cn(
                    "group relative grid gap-6 overflow-hidden px-6 py-8 sm:grid-cols-[auto_1fr] sm:items-center sm:gap-8 sm:px-10 sm:py-10",
                    index > 0 && "border-t border-border/60",
                    index % 2 === 0
                      ? "bg-muted/20"
                      : "bg-gradient-to-r from-primary/[0.05] via-card to-secondary/[0.05]"
                  )}
                >
                  <feature.icon
                    aria-hidden
                    className="pointer-events-none absolute -bottom-6 -right-4 h-28 w-28 text-foreground/[0.04] sm:h-32 sm:w-32"
                  />
                  <div
                    className={cn(
                      "relative flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br ring-1 ring-inset ring-foreground/5 transition-transform duration-300 group-hover:scale-105",
                      feature.accent
                    )}
                  >
                    <feature.icon className="h-6 w-6" />
                  </div>
                  <div className="relative min-w-0">
                    <h3 className="font-heading text-xl font-semibold tracking-tight">
                      {feature.title}
                    </h3>
                    <p className="mt-2 max-w-prose text-sm leading-relaxed text-muted-foreground sm:text-base">
                      {feature.desc}
                    </p>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        <OperationsFeaturesSection />

        {!user && (
          <section className="container mx-auto px-4 py-20">
            <div className="relative overflow-hidden rounded-3xl border bg-gradient-to-br from-primary/10 via-card to-secondary/10 px-6 py-14 text-center shadow-sm sm:px-12">
              <div
                aria-hidden
                className="pointer-events-none absolute inset-0 text-foreground/[0.05] bg-dot-grid"
              />
              <div className="relative mx-auto max-w-xl">
                <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">
                  Ready for your next tournament?
                </h2>
                <p className="mt-3 text-muted-foreground">
                  Create a free account and host your first event in minutes.
                </p>
                <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
                  <Link
                    href="/signup"
                    className={buttonVariants({
                      size: "lg",
                      className: "group h-11 px-6 text-sm shadow-lg shadow-primary/20",
                    })}
                  >
                    Get Started
                    <ArrowRight className="ml-1 h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                  </Link>
                  <Link
                    href="/login"
                    className={buttonVariants({
                      size: "lg",
                      variant: "outline",
                      className: "h-11 px-6 text-sm",
                    })}
                  >
                    Sign In
                  </Link>
                </div>
              </div>
            </div>
          </section>
        )}
      </main>

      <PublicSiteFooter showTagline />
    </div>
  );
}
