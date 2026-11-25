const browserImageTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
const imageExtensions = new Set(["jpg", "jpeg", "png", "webp", "gif", "heic", "heif", "avif", "tif", "tiff"]);

export async function normalizeBrowserImage(file: File, maxEdge = 2048): Promise<File> {
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  const looksLikeImage = file.type.startsWith("image/") || imageExtensions.has(extension);
  if (!looksLikeImage || browserImageTypes.has(file.type)) return file;

  const objectUrl = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = objectUrl;
    await new Promise<void>((resolve, reject) => {
      if (image.complete && image.naturalWidth) resolve();
      else { image.onload = () => resolve(); image.onerror = () => reject(new Error("This photo format cannot be opened by this browser.")); }
    });
    const scale = Math.min(1, maxEdge / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This photo cannot be prepared in this browser.");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", 0.88));
    if (!blob) throw new Error("This photo could not be converted. Save it as JPG, PNG, or WebP and try again.");
    const baseName = file.name.replace(/\.[^.]+$/, "") || "photo";
    return new File([blob], `${baseName}.webp`, { type: "image/webp", lastModified: Date.now() });
  } catch (error) {
    throw new Error(error instanceof Error && error.message ? `${error.message} If it still will not open, save it as JPG, PNG, or WebP.` : "This photo could not be converted. Save it as JPG, PNG, or WebP and try again.");
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
