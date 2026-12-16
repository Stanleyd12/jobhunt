import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "Jobhunt",
  description: "Find jobs that fit, apply on the company's own site, and track every application.",
};

const NAV = [
  { href: "/", label: "Tracker" },
  { href: "/jobs", label: "Jobs" },
  { href: "/sources", label: "Sources" },
  { href: "/profile", label: "Profile" },
];

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full">
        <header className="border-b border-stone-200 bg-white">
          <nav className="mx-auto flex max-w-5xl items-center gap-6 px-6 py-3">
            <Link href="/" className="text-lg font-semibold tracking-tight">
              jobhunt
            </Link>
            <div className="flex gap-4 text-sm text-stone-600">
              {NAV.map((n) => (
                <Link key={n.href} href={n.href} className="hover:text-stone-900">
                  {n.label}
                </Link>
              ))}
            </div>
          </nav>
        </header>
        <main className="mx-auto max-w-5xl px-6 py-8">{children}</main>
      </body>
    </html>
  );
}
