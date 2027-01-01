import type { Metadata } from "next";
import { NOINDEX_METADATA } from "@/lib/seo";

export const metadata: Metadata = NOINDEX_METADATA;

export default function BillReceiptLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
