import { BlobWriter, Uint8ArrayReader, ZipWriter, configure } from '@zip.js/zip.js';

/** Zip a package map under a single top-level folder. */
export async function zipPackage(folder: string, files: Map<string, Uint8Array>): Promise<Blob> {
  configure({ useWebWorkers: false });
  const writer = new ZipWriter(new BlobWriter('application/zip'));
  for (const [path, data] of files) {
    // Default level only: zip.js sets general-purpose bit 0 ("encrypted") for
    // levels below 4, which Windows Explorer and unzip then refuse to extract.
    await writer.add(`${folder}/${path}`, new Uint8ArrayReader(data));
  }
  return writer.close();
}
