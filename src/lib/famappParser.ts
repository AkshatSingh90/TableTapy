export interface ParsedFamAppCredit {
  isCredit: true;
  amount: number;
  amountPaise: number;
  sender: string | null;
  famTxId: string | null;
  utr: string | null;
  noteOrderId: string | null;
  rawSnippet: string;
}

const DEFAULT_ALLOWED_SENDERS = ["no-reply@famapp.in"];

const DEBIT_OR_REJECT_KEYWORDS = [
  "you have successfully paid",
  "you paid",
  "you sent",
  "paid to",
  "debited",
  "payment failed",
  "failed",
  "declined",
  "requested",
  "requesting",
  "keeper vault",
  "keeper just saved",
  "auto-save",
];

const CREDIT_KEYWORDS = [
  "you have successfully received",
  "successfully received",
  "received",
  "credited",
  "sent you",
  "paid you",
  "got ₹",
  "got rs",
];

/** Extracts the raw lowercase email address from an RFC 5322 From header. */
export function extractSenderEmail(fromHeader: string): string {
  const raw = String(fromHeader || "").trim();
  if (!raw) return "";
  const angleMatch = raw.match(/<([^<>\s]+@[^<>\s]+)>/);
  const candidate = angleMatch ? angleMatch[1] : raw.split(/\s+/).find((tok) => tok.includes("@")) || raw;
  return candidate.replace(/[<>,"']/g, "").trim().toLowerCase();
}

/** Verifies the email sender strictly matches FamPay's official sender allowlist. */
export function isAllowedFamSender(fromHeader: string, allowedCsv?: string): boolean {
  const sender = extractSenderEmail(fromHeader);
  if (!sender) return false;
  const allowList = (allowedCsv || DEFAULT_ALLOWED_SENDERS.join(","))
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return allowList.includes(sender);
}

/** Converts raw HTML email bodies into clean single-spaced plain text. */
export function stripEmailHtml(raw: string): string {
  return String(raw || "")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#8377;|&rupee;/gi, "₹")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Parses an incoming FamApp credit email using deterministic regex matching.
 * Avoids matching "Updated Balance : ₹X" by isolating the credit clause before balance text.
 */
export function parseFamAppCreditEmail(input: {
  subject?: string;
  body?: string;
}): ParsedFamAppCredit | null {
  const combined = `${input.subject || ""} ${input.body || ""}`.replace(/\s+/g, " ").trim();
  if (!combined) return null;

  const lower = combined.toLowerCase();
  if (DEBIT_OR_REJECT_KEYWORDS.some((kw) => lower.includes(kw))) {
    return null;
  }
  if (!CREDIT_KEYWORDS.some((kw) => lower.includes(kw))) {
    return null;
  }

  // Isolate amount section before "Updated Balance" so balance never overrides received amount
  const beforeBalance = combined.split(/updated\s*balance/i)[0] || combined;
  const focusedCreditMatch = beforeBalance.match(
    /(?:successfully\s+received|received|credited|sent\s+you|paid\s+you)\s*(?:rs\.?|inr|₹)?\s*(?:₹|rs\.?|inr)\s*([\d,]+(?:\.\d{1,2})?)/i
  );
  const genericAmountMatch =
    focusedCreditMatch || beforeBalance.match(/(?:₹|rs\.?|inr)\s*([\d,]+(?:\.\d{1,2})?)/i);

  if (!genericAmountMatch) return null;

  const parsedNum = parseFloat(genericAmountMatch[1].replace(/,/g, ""));
  if (!Number.isFinite(parsedNum) || parsedNum <= 0) return null;

  const amountPaise = Math.round(parsedNum * 100);
  if (amountPaise <= 0) return null;

  const senderMatch = beforeBalance.match(
    /\bfrom\s+([A-Za-z0-9 ._-]{2,60}?)(?=\s+(?:at\s+\d|with\s+transaction\b|(?:Transaction\s*ID|Date|Updated|Your\s+updated|UTR|Ref|on|via|for)\b)|[.!]|$)/i
  );
  const sender = senderMatch ? senderMatch[1].trim() : null;

  const famTxMatch = combined.match(/\b(FMP[A-Z0-9-]{6,48})\b/i);
  const famTxId = famTxMatch ? famTxMatch[1].toUpperCase() : null;

  const utrMatch = combined.match(/(?:utr|ref(?:\s*no\.?)?)\s*[:#-]*\s*([A-Za-z0-9]{8,24})/i);
  const utr = utrMatch ? utrMatch[1].trim() : null;

  const noteOrderMatch = combined.toUpperCase().match(/\b(FAM_[A-F0-9]{8})\b/);
  const noteOrderId = noteOrderMatch ? noteOrderMatch[1] : null;

  return {
    isCredit: true,
    amount: amountPaise / 100,
    amountPaise,
    sender,
    famTxId,
    utr,
    noteOrderId,
    rawSnippet: combined.slice(0, 260),
  };
}

/** Allocates a collision-free amount (+0.00 to +0.99) in integer paise across occupied amounts. */
export function allocateUniquePaiseAmount(
  baseAmount: number,
  occupiedPaise: Set<number>
): { amount: number; amountPaise: number } {
  const basePaise = Math.max(100, Math.round(baseAmount * 100));
  for (let p = 0; p <= 99; p++) {
    const candidate = basePaise + p;
    if (!occupiedPaise.has(candidate)) {
      return {
        amountPaise: candidate,
        amount: candidate / 100,
      };
    }
  }
  return {
    amountPaise: basePaise,
    amount: basePaise / 100,
  };
}

/** Builds standard UPI and Google Pay intent URLs for a hosted subscription checkout session. */
export function buildFamAppUpiLinks(params: {
  upiId: string;
  merchantName?: string;
  amount: number;
  orderId: string;
}): { upiLink: string; gpayLink: string } {
  const query = new URLSearchParams({
    pa: params.upiId.trim(),
    pn: (params.merchantName || "Tabletapy").trim(),
    am: params.amount.toFixed(2),
    cu: "INR",
    tn: params.orderId,
  }).toString();

  return {
    upiLink: `upi://pay?${query}`,
    gpayLink: `tez://upi/pay?${query}`,
  };
}
