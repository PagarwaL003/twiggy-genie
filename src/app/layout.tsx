import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import Link from "next/link";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Twiggy Genie",
  description: "Order food by chatting: from Twiggy's own assistant or any MCP-capable AI assistant.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col bg-zinc-50">
        <header className="border-b border-zinc-200 bg-white">
          <nav className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3">
            <Link href="/" className="text-lg font-semibold text-orange-600">
              Twiggy <span className="text-zinc-900">Genie</span>
            </Link>
            <div className="flex gap-4 text-sm text-zinc-700">
              <Link href="/" className="hover:text-orange-700">Genie</Link>
              <Link href="/orders" className="hover:text-orange-700">Orders</Link>
              <Link href="/connect" className="hover:text-orange-700">Connect</Link>
              <Link href="/profile" className="hover:text-orange-700">Profile</Link>
              <Link href="/login" className="hover:text-orange-700">Log in</Link>
              <Link href="/signup" className="hover:text-orange-700">Sign up</Link>
            </div>
          </nav>
        </header>
        <div className="flex flex-1 flex-col">{children}</div>
      </body>
    </html>
  );
}
