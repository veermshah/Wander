import type { Metadata } from "next";
import { Offline } from "@/components/Offline";
import "./app.css";

export const metadata: Metadata = { title: "Your routes" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <Offline />
      {children}
    </>
  );
}
