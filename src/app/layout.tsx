import type { Metadata } from "next";
import Link from "next/link";
import { Fraunces, Inter } from "next/font/google";
import { getProfile, listProfiles } from "@/lib/profile";
import { switchTrack } from "./actions";
import { emailNews } from "@/lib/applied";
import "./globals.css";

const fraunces = Fraunces({ subsets: ["latin"], variable: "--font-fraunces", display: "swap" });
const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });

// Every page reads the local database (the open career track), so nothing is prerendered at build time.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Jobhunt",
  description: "Find jobs that fit, apply on the company's own site, and track every application.",
};

const NAV = [
  { href: "/", label: "Home" },
  { href: "/jobs", label: "Jobs" },
  { href: "/apply", label: "Apply" },
  { href: "/applied", label: "Applied" },
];

export default function RootLayout({ children }: LayoutProps<"/">) {
  const tracks = listProfiles();
  const active = getProfile();
  const news = active ? emailNews(active.id).length : 0;
  return (
    <html lang="en" className={`h-full antialiased ${fraunces.variable} ${inter.variable}`}>
      <body className="min-h-full">
        <header className="border-b border-line">
          <nav className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-8 gap-y-2 px-6 py-4">
            <Link href="/" className="serif text-2xl font-semibold tracking-tight">
              jobhunt<span className="text-tang">.</span>
            </Link>
            {active && (
              <div className="flex gap-1 text-sm">
                {NAV.map((n) => (
                  <Link key={n.href} href={n.href} className="rounded-full px-3 py-1.5 text-ink-2 hover:bg-paper-2 hover:text-ink">
                    {n.label}
                    {n.href === "/applied" && news > 0 && (
                      <span className="ml-1.5 rounded-full bg-tang px-1.5 py-0.5 text-[10px] font-semibold text-white">{news}</span>
                    )}
                  </Link>
                ))}
              </div>
            )}
            {active && (
              <details className="relative ml-auto">
                <summary className="flex cursor-pointer list-none items-center gap-2 rounded-full border border-line px-3.5 py-1.5 text-sm hover:bg-paper-2">
                  <span className="h-2 w-2 rounded-full bg-tang" />
                  {active.data.track}
                  <span className="text-muted">▾</span>
                </summary>
                <div className="absolute right-0 z-20 mt-2 w-64 rounded-2xl border border-line bg-card p-2 shadow-lg">
                  <p className="eyebrow px-3 pt-2 pb-1">Career tracks</p>
                  {tracks.map((t) => (
                    <form key={t.id} action={switchTrack}>
                      <input type="hidden" name="id" value={t.id} />
                      <button
                        className={`w-full rounded-xl px-3 py-2 text-left text-sm hover:bg-paper-2 ${t.id === active.id ? "font-semibold" : ""}`}
                      >
                        {t.data.track}
                      </button>
                    </form>
                  ))}
                  <Link href="/start" className="block rounded-xl px-3 py-2 text-sm text-tang-dark hover:bg-paper-2">
                    + Add a career track
                  </Link>
                  <div className="my-1 border-t border-line" />
                  <Link href="/profile" className="block rounded-xl px-3 py-2 text-sm hover:bg-paper-2">
                    Profile and resume
                  </Link>
                  <Link href="/sources" className="block rounded-xl px-3 py-2 text-sm hover:bg-paper-2">
                    Where we look
                  </Link>
                </div>
              </details>
            )}
          </nav>
        </header>
        <main className="mx-auto max-w-5xl px-6 py-10">{children}</main>
      </body>
    </html>
  );
}
