import type { Metadata } from "next";
import { TABLETAPY_SUPPORT_EMAIL } from "@/lib/brandContact";

export const BRAND_NAME = "TableTapy";
export const BRAND_LEGAL_NAME = "FlowTalk Enterprise";
export const BRAND_TAGLINE = "Restaurant POS from QR to Kitchen";
export const BRAND_ALTERNATE_NAMES = [
  "Table Tapy",
  "TableTapy POS",
  "TableTapy Restaurant OS",
] as const;

export const DEFAULT_APP_VERSION = "0.1.3";
export const GITHUB_REPO_URL = "https://github.com/AkshatSingh90/TableTapy";
export const DEFAULT_OG_IMAGE_PATH = "/og-share.png";
export const DEFAULT_OG_IMAGE_ALT =
  "TableTapy — Restaurant POS from QR ordering to floor plan, billing, and thermal kitchen tickets";

export const SOFTWARE_KEYWORDS = [
  "TableTapy",
  "TableTapy POS",
  "Table Tapy",
  "TableTapy Restaurant OS",
  "restaurant POS software India",
  "QR table ordering system",
  "Windows restaurant billing software",
  "offline restaurant POS",
  "thermal KOT billing software",
  "ESC/POS restaurant terminal",
  "restaurant floor plan POS",
] as const;

/**
 * Normalizes the public canonical site origin so trailing slashes, paths,
 * or malformed env values never produce broken canonical or schema URLs.
 */
export function normalizeSiteUrl(raw?: string | null): string {
  const fallback = "https://tabletapy.online";
  const trimmed = raw?.trim();
  if (!trimmed) return fallback;

  const withScheme = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;

  try {
    const parsed = new URL(withScheme);
    return parsed.origin.replace(/\/+$/, "");
  } catch {
    return fallback;
  }
}

export const SITE_URL = normalizeSiteUrl(process.env.NEXT_PUBLIC_SITE_URL);
export const DEFAULT_OG_IMAGE_URL = `${SITE_URL}${DEFAULT_OG_IMAGE_PATH}`;

/**
 * Parses comma- or whitespace-separated social/entity profile URLs while
 * always anchoring the verified GitHub repository for brand entity resolution.
 */
export function parseSameAsUrls(raw?: string | null): string[] {
  const urls = new Set<string>([GITHUB_REPO_URL]);
  if (!raw?.trim()) return Array.from(urls);

  for (const candidate of raw.split(/[\s,]+/)) {
    const cleaned = candidate.trim();
    if (!cleaned) continue;
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol === "https:") {
        urls.add(parsed.toString());
      }
    } catch {
      // Ignore malformed profile links rather than emitting invalid schema URIs.
    }
  }

  return Array.from(urls);
}

/**
 * Shared FAQ source of truth rendered visibly on `/` and emitted in FAQPage
 * JSON-LD so structured data and visible page copy never diverge.
 */
export const HOME_FAQS: readonly (readonly [string, string])[] = [
  [
    "Will billing work if my internet drops?",
    "The local POS can continue using data on the device. Queued changes sync again when connectivity returns.",
  ],
  [
    "Which printers work with TableTapy?",
    "Compatible ESC/POS thermal printers can connect over USB or LAN. Check your exact printer model and setup before purchasing.",
  ],
  [
    "Can I use TableTapy on a phone?",
    "The POS app is for Windows. Guests can open the QR menu from a phone browser.",
  ],
  [
    "Can I see it before choosing a plan?",
    "Book a walkthrough with the founder to see the product and discuss your restaurant’s setup.",
  ],
];

export const NOINDEX_METADATA: Metadata = {
  robots: {
    index: false,
    follow: false,
    nocache: true,
    googleBot: {
      index: false,
      follow: false,
      noimageindex: true,
    },
  },
};

function normalizePath(path: string): string {
  const trimmed = path.trim();
  if (!trimmed || trimmed === "/") return "/";
  const withLeadingSlash = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return withLeadingSlash.replace(/\/+$/, "") || "/";
}

export interface PageMetadataInput {
  title: string;
  description: string;
  path: string;
  keywords?: readonly string[];
  imageAlt?: string;
}

/**
 * Builds uniform canonical, OpenGraph, and Twitter card metadata for public pages.
 */
export function buildPageMetadata({
  title,
  description,
  path,
  keywords,
  imageAlt = DEFAULT_OG_IMAGE_ALT,
}: PageMetadataInput): Metadata {
  const canonicalPath = normalizePath(path);
  const canonicalUrl = `${SITE_URL}${canonicalPath === "/" ? "/" : canonicalPath}`;

  return {
    title,
    description,
    keywords: keywords ? [...keywords] : [...SOFTWARE_KEYWORDS],
    alternates: {
      canonical: canonicalPath,
    },
    openGraph: {
      type: "website",
      locale: "en_IN",
      siteName: BRAND_NAME,
      url: canonicalUrl,
      title,
      description,
      images: [
        {
          url: DEFAULT_OG_IMAGE_PATH,
          width: 1200,
          height: 630,
          alt: imageAlt,
          type: "image/png",
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [DEFAULT_OG_IMAGE_PATH],
    },
  };
}

/**
 * Escapes HTML-significant characters inside inline JSON-LD scripts to prevent
 * `</script>` breakout while keeping the serialized payload valid JSON.
 */
export function safeJsonLdStringify(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function getOrganizationId() {
  return `${SITE_URL}/#organization`;
}

function getWebsiteId() {
  return `${SITE_URL}/#website`;
}

function getSoftwareId() {
  return `${SITE_URL}/#software`;
}

/**
 * Root Organization + WebSite JSON-LD graph clarifying that TableTapy is a
 * restaurant POS software brand (not a generic misspelling of "tablet").
 */
export function buildOrganizationAndWebsiteSchema() {
  const organizationId = getOrganizationId();
  const websiteId = getWebsiteId();

  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": organizationId,
        name: BRAND_NAME,
        legalName: BRAND_LEGAL_NAME,
        alternateName: [...BRAND_ALTERNATE_NAMES],
        url: `${SITE_URL}/`,
        logo: {
          "@type": "ImageObject",
          url: `${SITE_URL}/app-icon.png`,
          width: 512,
          height: 512,
        },
        image: DEFAULT_OG_IMAGE_URL,
        email: TABLETAPY_SUPPORT_EMAIL,
        description:
          "TableTapy builds restaurant POS, QR table ordering, live floor plan management, and offline-first Windows counter billing and thermal KOT printing software, operated by FlowTalk Enterprise.",
        areaServed: {
          "@type": "Country",
          name: "India",
        },
        contactPoint: [
          {
            "@type": "ContactPoint",
            contactType: "customer support",
            email: TABLETAPY_SUPPORT_EMAIL,
            areaServed: "IN",
            availableLanguage: ["English", "Hindi"],
          },
        ],
        sameAs: parseSameAsUrls(process.env.NEXT_PUBLIC_SOCIAL_LINKS),
      },
      {
        "@type": "WebSite",
        "@id": websiteId,
        url: `${SITE_URL}/`,
        name: BRAND_NAME,
        alternateName: [...BRAND_ALTERNATE_NAMES],
        description: `${BRAND_NAME} — ${BRAND_TAGLINE}.`,
        inLanguage: "en-IN",
        publisher: {
          "@id": organizationId,
        },
      },
    ],
  };
}

const SOFTWARE_FEATURE_LIST = [
  "Guest QR code menu and phone ordering",
  "Live restaurant floor plan and table state board",
  "Offline-first Windows desktop POS terminal",
  "USB and LAN ESC/POS thermal KOT and bill printing",
  "Captain floor app and kitchen ticket routing",
  "Counter settlement, GST receipts, and cloud sync",
] as const;

function buildPricingOffers() {
  const pricingUrl = `${SITE_URL}/#pricing`;

  return [
    {
      "@type": "Offer",
      name: "TableTapy Starter — Monthly",
      price: "999",
      priceCurrency: "INR",
      availability: "https://schema.org/InStock",
      url: pricingUrl,
      priceSpecification: {
        "@type": "UnitPriceSpecification",
        price: 999,
        priceCurrency: "INR",
        unitCode: "MON",
      },
    },
    {
      "@type": "Offer",
      name: "TableTapy Starter — Annual",
      price: "9999",
      priceCurrency: "INR",
      availability: "https://schema.org/InStock",
      url: pricingUrl,
      priceSpecification: {
        "@type": "UnitPriceSpecification",
        price: 9999,
        priceCurrency: "INR",
        unitCode: "ANN",
      },
    },
    {
      "@type": "Offer",
      name: "TableTapy Pro — Monthly",
      price: "1999",
      priceCurrency: "INR",
      availability: "https://schema.org/InStock",
      url: pricingUrl,
      priceSpecification: {
        "@type": "UnitPriceSpecification",
        price: 1999,
        priceCurrency: "INR",
        unitCode: "MON",
      },
    },
    {
      "@type": "Offer",
      name: "TableTapy Pro — Annual",
      price: "19999",
      priceCurrency: "INR",
      availability: "https://schema.org/InStock",
      url: pricingUrl,
      priceSpecification: {
        "@type": "UnitPriceSpecification",
        price: 19999,
        priceCurrency: "INR",
        unitCode: "ANN",
      },
    },
  ];
}

/**
 * Homepage WebPage + SoftwareApplication + FAQPage + BreadcrumbList schema.
 */
export function buildHomepageGraphSchema(version = DEFAULT_APP_VERSION) {
  const websiteId = getWebsiteId();
  const organizationId = getOrganizationId();
  const softwareId = getSoftwareId();

  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebPage",
        "@id": `${SITE_URL}/#webpage`,
        url: `${SITE_URL}/`,
        name: `${BRAND_NAME} — ${BRAND_TAGLINE}`,
        description:
          "See how TableTapy connects guest QR ordering, the restaurant floor plan, counter billing, and kitchen printing.",
        inLanguage: "en-IN",
        isPartOf: {
          "@id": websiteId,
        },
        about: {
          "@id": softwareId,
        },
        primaryImageOfPage: {
          "@type": "ImageObject",
          url: DEFAULT_OG_IMAGE_URL,
          width: 1200,
          height: 630,
        },
      },
      {
        "@type": "SoftwareApplication",
        "@id": softwareId,
        name: BRAND_NAME,
        alternateName: [...BRAND_ALTERNATE_NAMES],
        description:
          "Restaurant POS operating system connecting guest QR table ordering, live floor plan management, counter billing, captain workflows, and ESC/POS thermal kitchen printing.",
        applicationCategory: "BusinessApplication",
        applicationSubCategory: "Restaurant Point of Sale & QR Ordering",
        operatingSystem: "Windows 10, Windows 11, Web",
        softwareVersion: version,
        url: `${SITE_URL}/`,
        downloadUrl: `${SITE_URL}/download`,
        screenshot: DEFAULT_OG_IMAGE_URL,
        featureList: [...SOFTWARE_FEATURE_LIST],
        publisher: {
          "@id": organizationId,
        },
        offers: buildPricingOffers(),
      },
      {
        "@type": "FAQPage",
        "@id": `${SITE_URL}/#faq`,
        mainEntity: HOME_FAQS.map(([question, answer]) => ({
          "@type": "Question",
          name: question,
          acceptedAnswer: {
            "@type": "Answer",
            text: answer,
          },
        })),
      },
      {
        "@type": "BreadcrumbList",
        "@id": `${SITE_URL}/#breadcrumb`,
        itemListElement: [
          {
            "@type": "ListItem",
            position: 1,
            name: "Home",
            item: `${SITE_URL}/`,
          },
        ],
      },
    ],
  };
}

/**
 * Windows POS download page WebPage + SoftwareApplication + BreadcrumbList schema.
 */
export function buildDownloadPageGraphSchema(
  installerUrl?: string | null,
  version = DEFAULT_APP_VERSION
) {
  const cleanInstaller = installerUrl?.trim();

  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebPage",
        "@id": `${SITE_URL}/download#webpage`,
        url: `${SITE_URL}/download`,
        name: "Download TableTapy POS for Windows",
        description:
          "Install the offline-first Windows desktop POS terminal for billing, KOT, and thermal printing.",
        inLanguage: "en-IN",
        isPartOf: {
          "@id": getWebsiteId(),
        },
        about: {
          "@id": `${SITE_URL}/download#windows-app`,
        },
      },
      {
        "@type": "SoftwareApplication",
        "@id": `${SITE_URL}/download#windows-app`,
        name: "TableTapy POS for Windows",
        alternateName: [...BRAND_ALTERNATE_NAMES],
        description:
          "Offline-first Windows desktop POS terminal for restaurant counter billing, kitchen KOT printing, USB/LAN thermal printers, and embedded local sync.",
        applicationCategory: "BusinessApplication",
        applicationSubCategory: "Desktop Restaurant POS Terminal",
        operatingSystem: "Windows 10 (64-bit), Windows 11 (64-bit)",
        softwareRequirements:
          "Windows 10 or Windows 11 (x64) with USB or LAN ESC/POS thermal printer support",
        softwareVersion: version,
        url: `${SITE_URL}/download`,
        downloadUrl: cleanInstaller || `${SITE_URL}/download`,
        screenshot: DEFAULT_OG_IMAGE_URL,
        featureList: [...SOFTWARE_FEATURE_LIST],
        publisher: {
          "@id": getOrganizationId(),
        },
      },
      {
        "@type": "BreadcrumbList",
        "@id": `${SITE_URL}/download#breadcrumb`,
        itemListElement: [
          {
            "@type": "ListItem",
            position: 1,
            name: "Home",
            item: `${SITE_URL}/`,
          },
          {
            "@type": "ListItem",
            position: 2,
            name: "Download Windows POS",
            item: `${SITE_URL}/download`,
          },
        ],
      },
    ],
  };
}
