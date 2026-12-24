import type { Metadata, Viewport } from "next";
import { Atkinson_Hyperlegible_Next } from "next/font/google";
import "./globals.css";

// Drawn by the Braille Institute so that letters are hard to confuse with low vision.
const face = Atkinson_Hyperlegible_Next({ subsets: ["latin"], variable: "--font-face", display: "swap" });

const description = "An indoor guide for people who are blind or have low vision. Walk a route once with someone, and your phone talks you through it from then on.";

export const metadata: Metadata = {
  metadataBase: new URL("https://wander.veermshah.com"),
  title: { default: "Wander: walk it once together, then on your own", template: "%s | Wander" },
  description,
  applicationName: "Wander",
  openGraph: { title: "Wander", description, url: "/", siteName: "Wander", type: "website" },
  twitter: { card: "summary_large_image" },
  appleWebApp: { capable: true, title: "Wander", statusBarStyle: "black" },
};

export const viewport: Viewport = { themeColor: "#0b0907", viewportFit: "cover" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={face.variable}>
      <body>{children}</body>
    </html>
  );
}
