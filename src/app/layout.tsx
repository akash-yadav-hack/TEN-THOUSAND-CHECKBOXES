import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "10,000 Checkboxes — One Box Each",
  description:
    "Ten thousand boxes, one per person. Sign your name and watch the wall fill up live.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col font-sans">{children}</body>
    </html>
  );
}
