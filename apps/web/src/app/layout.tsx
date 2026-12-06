import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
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
  title: "TeamBox",
  description: "Time clock, schedules, tasks and live locations for your team",
  applicationName: "TeamBox",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/icons/favicon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/icons/icon.svg", type: "image/svg+xml" },
    ],
    // Used by iPhone "Add to Home Screen".
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180" }],
  },
  // Opens full-screen like an app when launched from the iPhone home screen.
  appleWebApp: { capable: true, title: "TeamBox", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  themeColor: "#ffffff",
  // No viewport-fit=cover: the phone app then places the page between the
  // status bar and the bottom bar (drawn underneath them, fixed bars got cut off).
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col font-sans">{children}</body>
    </html>
  );
}
