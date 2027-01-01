import { describe, expect, it } from "vitest";
import {
  BRAND_ALTERNATE_NAMES,
  BRAND_LEGAL_NAME,
  BRAND_NAME,
  DEFAULT_OG_IMAGE_PATH,
  HOME_FAQS,
  NOINDEX_METADATA,
  SITE_URL,
  buildDownloadPageGraphSchema,
  buildHomepageGraphSchema,
  buildOrganizationAndWebsiteSchema,
  buildPageMetadata,
  normalizeSiteUrl,
  parseSameAsUrls,
  safeJsonLdStringify,
} from "@/lib/seo";

describe("seo helpers and structured data", () => {
  it("normalizes site URLs safely with https fallback", () => {
    expect(normalizeSiteUrl(undefined)).toBe("https://tabletapy.online");
    expect(normalizeSiteUrl("")).toBe("https://tabletapy.online");
    expect(normalizeSiteUrl("tabletapy.online/")).toBe("https://tabletapy.online");
    expect(normalizeSiteUrl("https://tabletapy.online/some-path?x=1")).toBe(
      "https://tabletapy.online"
    );
    expect(normalizeSiteUrl("not a valid url :::")).toBe(
      "https://tabletapy.online"
    );
  });

  it("parses and deduplicates verified HTTPS entity sameAs links", () => {
    const urls = parseSameAsUrls(
      "https://github.com/AkshatSingh90/TableTapy, https://instagram.com/tabletapy invalid http://insecure.example"
    );

    expect(urls).toEqual([
      "https://github.com/AkshatSingh90/TableTapy",
      "https://instagram.com/tabletapy",
    ]);
  });

  it("builds consistent canonical, OpenGraph, and Twitter card metadata", () => {
    const meta = buildPageMetadata({
      title: "TableTapy — Restaurant POS from QR to Kitchen",
      description: "Test description",
      path: "/download/",
    });

    expect(meta.alternates?.canonical).toBe("/download");
    expect(meta.openGraph).toMatchObject({
      type: "website",
      siteName: BRAND_NAME,
      url: `${SITE_URL}/download`,
      images: [
        expect.objectContaining({
          url: DEFAULT_OG_IMAGE_PATH,
          width: 1200,
          height: 630,
        }),
      ],
    });
    expect(meta.twitter).toMatchObject({
      card: "summary_large_image",
      images: [DEFAULT_OG_IMAGE_PATH],
    });
  });

  it("defines strict noindex directives for private and customer session routes", () => {
    expect(NOINDEX_METADATA.robots).toMatchObject({
      index: false,
      follow: false,
      nocache: true,
    });
  });

  it("escapes script-closing sequences inside JSON-LD while remaining valid JSON", () => {
    const payload = {
      name: `TableTapy</script><script>alert("xss")</script>&more`,
    };
    const serialized = safeJsonLdStringify(payload);

    expect(serialized).not.toContain("</script>");
    expect(serialized).not.toContain("<");
    expect(serialized).not.toContain(">");
    expect(serialized).not.toContain("&");
    expect(JSON.parse(serialized)).toEqual(payload);
  });

  it("builds Organization + WebSite schema anchored to FlowTalk Enterprise and TableTapy", () => {
    const schema = buildOrganizationAndWebsiteSchema();
    const graph = schema["@graph"];

    expect(graph).toHaveLength(2);
    const org = graph[0];
    const site = graph[1];

    expect(org["@type"]).toBe("Organization");
    expect(org.name).toBe(BRAND_NAME);
    expect(org.legalName).toBe(BRAND_LEGAL_NAME);
    expect(org.alternateName).toEqual([...BRAND_ALTERNATE_NAMES]);
    expect(org.sameAs).toContain("https://github.com/AkshatSingh90/TableTapy");
    expect(site["@type"]).toBe("WebSite");
    expect(site.name).toBe(BRAND_NAME);
  });

  it("builds Homepage graph with SoftwareApplication INR pricing, matching FAQs, and breadcrumb", () => {
    const schema = buildHomepageGraphSchema("0.1.3");
    const graph = schema["@graph"];

    const software = graph.find((node) => node["@type"] === "SoftwareApplication");
    const faq = graph.find((node) => node["@type"] === "FAQPage");
    const breadcrumb = graph.find((node) => node["@type"] === "BreadcrumbList");

    expect(software).toBeDefined();
    expect(software?.softwareVersion).toBe("0.1.3");
    expect(software?.offers).toHaveLength(4);
    expect(software?.offers?.map((offer) => offer.price)).toEqual([
      "999",
      "9999",
      "1999",
      "19999",
    ]);
    expect(faq?.mainEntity).toHaveLength(HOME_FAQS.length);
    expect(breadcrumb?.itemListElement).toHaveLength(1);
  });

  it("builds Download page graph with Windows installer metadata and breadcrumb", () => {
    const schema = buildDownloadPageGraphSchema(
      "https://github.com/AkshatSingh90/TableTapy/releases/latest",
      "0.1.3"
    );
    const graph = schema["@graph"];

    const app = graph.find((node) => node["@type"] === "SoftwareApplication");
    const breadcrumb = graph.find((node) => node["@type"] === "BreadcrumbList");

    expect(app?.downloadUrl).toBe(
      "https://github.com/AkshatSingh90/TableTapy/releases/latest"
    );
    expect(app?.operatingSystem).toContain("Windows 11");
    expect(breadcrumb?.itemListElement).toHaveLength(2);
  });
});
