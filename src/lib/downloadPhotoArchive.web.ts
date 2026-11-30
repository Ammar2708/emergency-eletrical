import { signedPhotoUrls } from '@/lib/taskPhotos';
import type { TaskPhoto } from '@/types/tasks';

// The archive stores the already compressed image files without recompressing them.
const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
  return value;
});
function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 0xff];
  return (crc ^ 0xffffffff) >>> 0;
}

function zip(files: { name: string; image: ArrayBuffer }[]) {
  const contents: BlobPart[] = [];
  const directory: BlobPart[] = [];
  let offset = 0;
  let directorySize = 0;
  const encoder = new TextEncoder();
  for (const { name, image } of files) {
    const filename = encoder.encode(name);
    const local = new DataView(new ArrayBuffer(30));
    const central = new DataView(new ArrayBuffer(46));
    const crc = crc32(new Uint8Array(image));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(12, 33, true); // DOS date 1980-01-01
    local.setUint32(14, crc, true);
    local.setUint32(18, image.byteLength, true);
    local.setUint32(22, image.byteLength, true);
    local.setUint16(26, filename.length, true);
    central.setUint32(0, 0x02014b50, true);
    central.setUint16(4, 20, true);
    new Uint8Array(central.buffer).set(new Uint8Array(local.buffer, 4), 6);
    central.setUint32(42, offset, true);
    contents.push(local.buffer, filename, image);
    directory.push(central.buffer, filename);
    offset += local.byteLength + filename.length + image.byteLength;
    directorySize += central.byteLength + filename.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true);
  return new Blob([...contents, ...directory, end.buffer], { type: 'application/zip' });
}

export async function downloadPhotoArchive(taskId: string, photos: TaskPhoto[]) {
  const sorted = [...photos].sort((a, b) => b.type.localeCompare(a.type) || a.position - b.position);
  const urls = await signedPhotoUrls(sorted.map((photo) => photo.storage_path));
  const files = [];
  for (const [index, photo] of sorted.entries()) {
    const response = await fetch(urls[index], { cache: 'no-store' });
    if (!response.ok) throw new Error('Photo download failed.');
    const extension = /\.(jpe?g|webp|png)$/i.exec(photo.storage_path)?.[1]?.toLowerCase() ?? 'jpg';
    files.push({ name: `${photo.type}/${String(photo.position).padStart(2, '0')}.${extension}`, image: await response.arrayBuffer() });
  }
  const url = URL.createObjectURL(zip(files));
  const link = document.createElement('a');
  link.href = url;
  link.download = `task-${taskId}-photos.zip`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

