import type { Metadata } from "next";

export const metadata: Metadata = { title: "Shared chat" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
