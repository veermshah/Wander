import type { Metadata } from "next";

export const metadata: Metadata = { title: "Record a route" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
