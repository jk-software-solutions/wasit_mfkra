import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "مفكرة الوسيط",
  description: "MVP لإدارة العروض والطلبات والعملاء والتذكيرات العقارية.",
  manifest: "/manifest.webmanifest",
  applicationName: "مفكرة الوسيط",
  appleWebApp: {
    capable: true,
    title: "مفكرة الوسيط",
    statusBarStyle: "black-translucent",
  },
};

export const viewport: Viewport = {
  themeColor: "#0c1a36",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ar" dir="rtl">
      <body>{children}</body>
    </html>
  );
}
