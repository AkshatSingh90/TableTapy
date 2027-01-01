import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/seo";

export const dynamic = "force-static";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/download", "/privacy", "/terms"],
        disallow: [
          "/api/",
          "/dashboard/",
          "/admin/",
          "/founder/",
          "/captain/",
          "/orders_app/",
          "/designer/",
          "/designer_app/",
          "/bill/",
          "/pay/",
          "/r/",
          "/sites/",
          "/test/",
          "/login",
          "/signup",
        ],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
