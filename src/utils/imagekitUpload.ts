import { createClient } from "@/utils/supabase/client";

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/avif",
]);

const ALLOWED_IMAGE_EXT_RE = /\.(jpe?g|png|webp|avif)$/i;

/**
 * Validates strictly that the selected file is a real raster dish image
 * (JPG, PNG, WebP, or AVIF) — blocking PDFs, SVGs, docs, videos, and disguised files.
 */
export async function validateRasterImageFile(file: File): Promise<void> {
  if (!file) {
    throw new Error("No file selected.");
  }
  const mime = (file.type || "").toLowerCase();
  const name = file.name || "";
  if (!ALLOWED_IMAGE_EXT_RE.test(name) || (mime && !ALLOWED_IMAGE_MIME_TYPES.has(mime))) {
    throw new Error("Only JPG, PNG, WebP, or AVIF image files are allowed.");
  }
  if (file.size > 15 * 1024 * 1024) {
    throw new Error("Image is too large (max 15 MB before compression).");
  }

  // Verify the file actually decodes as a real raster image in the browser
  if (typeof window !== "undefined") {
    await new Promise<void>((resolve, reject) => {
      const testUrl = URL.createObjectURL(file);
      const probe = new Image();
      probe.onload = () => {
        URL.revokeObjectURL(testUrl);
        if (probe.naturalWidth > 0 && probe.naturalHeight > 0) {
          resolve();
        } else {
          reject(new Error("Invalid or empty image file."));
        }
      };
      probe.onerror = () => {
        URL.revokeObjectURL(testUrl);
        reject(new Error("File is not a valid image. Please choose a JPG, PNG, or WebP photo."));
      };
      probe.src = testUrl;
    });
  }
}

/**
 * Compresses an uploaded photo on the client to lightweight WebP before uploading
 * so restaurant dish photos stay fast on 4G and well inside free storage/bandwidth.
 */
export async function compressImageToWebP(
  file: File,
  maxDimension: number = 900,
  quality: number = 0.82
): Promise<Blob> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return file;
  }

  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        let { width, height } = img;
        if (width > maxDimension || height > maxDimension) {
          if (width >= height) {
            height = Math.round((height * maxDimension) / width);
            width = maxDimension;
          } else {
            width = Math.round((width * maxDimension) / height);
            height = maxDimension;
          }
        }

        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          URL.revokeObjectURL(objectUrl);
          resolve(file);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        canvas.toBlob(
          (blob) => {
            URL.revokeObjectURL(objectUrl);
            if (blob && blob.size > 0) {
              resolve(blob);
            } else {
              resolve(file);
            }
          },
          "image/webp",
          quality
        );
      } catch {
        URL.revokeObjectURL(objectUrl);
        resolve(file);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(file);
    };
    img.src = objectUrl;
  });
}

export interface ImageKitUploadOptions {
  folder: string;
  maxDimension?: number;
  quality?: number;
  fallbackName?: string;
}

/**
 * Requests a short-lived signed upload token from `/api/media/imagekit-auth`
 * and uploads the WebP-compressed raster image straight from the browser to ImageKit.
 */
export async function uploadImageToImageKit(
  file: File,
  options: ImageKitUploadOptions
): Promise<{ url: string; fileId: string }> {
  await validateRasterImageFile(file);

  let authHeaders: Record<string, string> = {};
  try {
    const supabase = createClient();
    const { data: sessionData } = await supabase.auth.getSession();
    const accessToken = sessionData?.session?.access_token;
    if (accessToken) {
      authHeaders = { Authorization: `Bearer ${accessToken}` };
    }
  } catch {}

  const authRes = await fetch("/api/media/imagekit-auth", {
    method: "GET",
    headers: authHeaders,
  });
  const authData = await authRes.json().catch(() => ({}));
  if (!authRes.ok || !authData?.signature) {
    throw new Error(authData?.error || "Could not authorize image upload.");
  }

  const compressedBlob = await compressImageToWebP(
    file,
    options.maxDimension ?? 900,
    options.quality ?? 0.82
  );
  const cleanBaseName =
    file.name.replace(/\.[^.]+$/, "").replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 40) ||
    options.fallbackName ||
    "image";
  const fileName = `${cleanBaseName}-${Date.now()}.webp`;

  const formData = new FormData();
  formData.append("file", compressedBlob, fileName);
  formData.append("fileName", fileName);
  formData.append("publicKey", authData.publicKey);
  formData.append("signature", authData.signature);
  formData.append("expire", String(authData.expire));
  formData.append("token", authData.token);
  formData.append("useUniqueFileName", "true");
  formData.append("folder", options.folder);

  const uploadRes = await fetch("https://upload.imagekit.io/api/v1/files/upload", {
    method: "POST",
    body: formData,
  });
  const uploadData = await uploadRes.json().catch(() => ({}));
  if (!uploadRes.ok || !uploadData?.url) {
    throw new Error(uploadData?.message || "ImageKit upload failed.");
  }

  return {
    url: String(uploadData.url),
    fileId: String(uploadData.fileId || ""),
  };
}

/**
 * Uploads a restaurant dish photo to `/restaurants/{restaurantId}/menu` on ImageKit.
 */
export async function uploadDishImageToImageKit(
  file: File,
  restaurantId: string
): Promise<{ url: string; fileId: string }> {
  return uploadImageToImageKit(file, {
    folder: `/restaurants/${restaurantId || "general"}/menu`,
    maxDimension: 900,
    quality: 0.82,
    fallbackName: "dish",
  });
}

/**
 * Uploads a restaurant brand asset (logo or menu background) to ImageKit WebP CDN
 * so large base64 blobs are never stored inside Supabase Postgres.
 */
export async function uploadBrandAssetToImageKit(
  file: File,
  restaurantId: string,
  assetType: "logo" | "background"
): Promise<{ url: string; fileId: string }> {
  return uploadImageToImageKit(file, {
    folder: `/restaurants/${restaurantId || "general"}/${assetType}`,
    maxDimension: assetType === "logo" ? 512 : 1400,
    quality: assetType === "logo" ? 0.85 : 0.82,
    fallbackName: assetType,
  });
}

/**
 * Returns true if the URL is an inline base64 data URI that must never be persisted to Postgres.
 */
export function isDataImageUrl(value?: string | null): boolean {
  return typeof value === "string" && /^\s*data:image\//i.test(value);
}

/**
 * Safely extracts an optional menu background image URL from `restaurants.bg_image`,
 * ignoring JSON settings payloads (`saasAccount`, `zones`, `posTerminalAccess`, etc.).
 */
export function extractBackgroundImageUrl(bgImage: unknown, width: number = 1200): string {
  if (!bgImage) return "";

  if (typeof bgImage === "string") {
    const trimmed = bgImage.trim();
    if (!trimmed) return "";
    if (/^https?:\/\//i.test(trimmed)) {
      return getOptimizedImageUrl(trimmed, width);
    }
    if (trimmed.startsWith("{")) {
      try {
        return extractBackgroundImageUrl(JSON.parse(trimmed), width);
      } catch {
        return "";
      }
    }
    return "";
  }

  if (typeof bgImage === "object") {
    const obj = bgImage as Record<string, unknown>;
    const candidate =
      obj.themeBackgroundUrl ?? obj.menuBgUrl ?? obj.backgroundUrl ?? obj.imageUrl;
    if (typeof candidate === "string" && /^https?:\/\//i.test(candidate.trim())) {
      return getOptimizedImageUrl(candidate.trim(), width);
    }
  }

  return "";
}

/**
 * Appends ImageKit edge optimization (`f-auto`, `q-70`, width resize) cleanly
 * for ImageKit URLs while leaving external URLs untouched.
 * If already transformed with `tr=w-...`, cleanly adjusts width when a larger/smaller size is requested.
 */
export function getOptimizedImageUrl(url?: string | null, width: number = 400): string {
  if (!url) return "";
  const trimmed = url.trim();
  if (!trimmed.startsWith("https://ik.imagekit.io/")) return trimmed;
  if (trimmed.includes("tr=")) {
    return trimmed.replace(/([?&]tr=[^&]*\bw-)\d+/i, `$1${width}`);
  }
  const joiner = trimmed.includes("?") ? "&" : "?";
  return `${trimmed}${joiner}tr=w-${width},f-auto,q-70`;
}
