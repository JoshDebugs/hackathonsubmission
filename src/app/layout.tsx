import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "BankVoice",
  description: "Accessibility-first multilingual voice banking assistant (prototype, fictional data)",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="antialiased">{children}</body>
    </html>
  );
}
