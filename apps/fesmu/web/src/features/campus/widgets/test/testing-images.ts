export const testImageTypes = ["image/jpeg", "image/png", "image/webp"];
export const testImageSizeMiB = 10;

export function bytesToDataURL(mimeType: string, bytes: Uint8Array) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return `data:${mimeType || "application/octet-stream"};base64,${btoa(binary)}`;
}

export function questionImages(question: {
  imageFileIds: bigint[];
  previewImages: { mimeType: string; content: Uint8Array }[];
}) {
  return question.imageFileIds.map((id, index) => {
    const image = question.previewImages[index];
    return { id, preview: image?.content.length ? bytesToDataURL(image.mimeType, image.content) : "" };
  });
}
