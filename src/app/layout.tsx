import type { Metadata, Viewport } from "next";
import { Figtree } from "next/font/google";
import "./globals.css";

const figtree = Figtree({ variable: "--font-figtree", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Twiggy Genie",
  description: "Tell Genie what you want to eat. It respects your diet, allergens, and budget, and orders only after you say yes.",
};

export const viewport: Viewport = { themeColor: "#14633d", interactiveWidget: "resizes-content" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${figtree.variable} antialiased`}>
      <body className="bg-background text-foreground">{children}</body>
    </html>
  );
}
