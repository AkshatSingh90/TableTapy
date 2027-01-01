import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { DesktopAppBoundary } from "@/components/DesktopAppBoundary";
import { JsonLd } from "@/components/seo/JsonLd";
import {
  BRAND_LEGAL_NAME,
  BRAND_NAME,
  BRAND_TAGLINE,
  DEFAULT_OG_IMAGE_ALT,
  DEFAULT_OG_IMAGE_PATH,
  SITE_URL,
  SOFTWARE_KEYWORDS,
  buildOrganizationAndWebsiteSchema,
} from "@/lib/seo";

// Injecting a crisp, enterprise-grade sans-serif font
const inter = Inter({ 
  subsets: ["latin"],
  display: 'swap',
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  applicationName: BRAND_NAME,
  title: `${BRAND_NAME} | Restaurant OS`,
  description: `${BRAND_NAME} — ${BRAND_TAGLINE}. The offline-first operating system for modern restaurants.`,
  keywords: [...SOFTWARE_KEYWORDS],
  authors: [{ name: BRAND_LEGAL_NAME, url: SITE_URL }],
  creator: BRAND_LEGAL_NAME,
  publisher: BRAND_LEGAL_NAME,
  category: "Restaurant Software",
  manifest: "/manifest.json",
  icons: {
    icon: [
      { url: "/app-icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/app-icon.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/app-icon-192.png", sizes: "180x180", type: "image/png" }],
    shortcut: ["/app-icon-192.png"],
  },
  openGraph: {
    type: "website",
    locale: "en_IN",
    siteName: BRAND_NAME,
    url: `${SITE_URL}/`,
    title: `${BRAND_NAME} | ${BRAND_TAGLINE}`,
    description: `${BRAND_NAME} — ${BRAND_TAGLINE}. Connect guest QR ordering, floor plans, counter billing, and kitchen thermal printing.`,
    images: [
      {
        url: DEFAULT_OG_IMAGE_PATH,
        width: 1200,
        height: 630,
        alt: DEFAULT_OG_IMAGE_ALT,
        type: "image/png",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: `${BRAND_NAME} | ${BRAND_TAGLINE}`,
    description: `${BRAND_NAME} — ${BRAND_TAGLINE}. Connect guest QR ordering, floor plans, counter billing, and kitchen thermal printing.`,
    images: [DEFAULT_OG_IMAGE_PATH],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#E46254",
};


export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
      </head>
      <body
        suppressHydrationWarning
        className={`${inter.className} bg-[#FBFBFC] text-zinc-900 antialiased selection:bg-[#E46254]/30`}
      >
        <JsonLd
          id="tabletapy-org-website-schema"
          data={buildOrganizationAndWebsiteSchema()}
        />
        <DesktopAppBoundary />
        {children}
</body>
    </html>
  );
}
