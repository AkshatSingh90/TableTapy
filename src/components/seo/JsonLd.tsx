import { safeJsonLdStringify } from "@/lib/seo";

interface JsonLdProps {
  id?: string;
  data: Record<string, unknown>;
}

/**
 * Renders structured data inside a safely escaped JSON-LD script element.
 */
export function JsonLd({ id, data }: JsonLdProps) {
  return (
    <script
      id={id}
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: safeJsonLdStringify(data) }}
    />
  );
}
