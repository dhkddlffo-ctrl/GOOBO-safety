/**
 * 최소 ZIP 생성기 (무압축 store 방식)
 *
 * 설계서 §14.3 의 "전체 내보내기(ZIP)" 를 만들기 위한 것입니다.
 * 외부 라이브러리를 넣지 않으려고 직접 구현했습니다.
 *
 * · 압축하지 않습니다(store). PDF·JPG 는 이미 압축돼 있어 효과가 없고,
 *   구현이 단순해 데이터가 깨질 위험이 없습니다.
 * · ZIP64 는 지원하지 않습니다. 4GB 초과·65,535개 초과 파일은 대상이 아닙니다.
 *   (현재 자료는 122MB / 수백 건 수준입니다)
 * · 파일명은 UTF-8 로 기록하고 general purpose bit 11 을 켭니다(한글 파일명).
 * · manifestPath 를 주면 **파일별 sha256 · CRC32 · 크기**를 담은 manifest.json 을
 *   ZIP 안에 마지막 항목으로 넣습니다. 한 번 순회로 처리하므로 메모리를 두 배로 쓰지 않습니다.
 */

const encoder = new TextEncoder();

/* ------------------------------------------------------------------ */
/* CRC-32                                                              */
/* ------------------------------------------------------------------ */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

/** CRC32 (무결성 대조용 — ZIP 표준 값) */
export const crc32 = (bytes: Uint8Array): number => {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
};

const toHex = (buffer: ArrayBuffer): string =>
  [...new Uint8Array(buffer)].map(b => b.toString(16).padStart(2, '0')).join('');

/** SHA-256 (manifest 의 파일별 해시) */
const sha256 = async (bytes: Uint8Array): Promise<string> => {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      return toHex(await crypto.subtle.digest('SHA-256', copy));
    }
  } catch {
    /* 아래에서 빈 문자열로 둡니다. */
  }
  return '';
};

/* ------------------------------------------------------------------ */
/* 바이트 쓰기 도우미                                                   */
/* ------------------------------------------------------------------ */

class ByteWriter {
  private chunks: Uint8Array[] = [];
  private length = 0;

  get offset(): number {
    return this.length;
  }

  push(bytes: Uint8Array): void {
    this.chunks.push(bytes);
    this.length += bytes.length;
  }

  u16(value: number): void {
    this.push(new Uint8Array([value & 0xff, (value >>> 8) & 0xff]));
  }

  u32(value: number): void {
    this.push(
      new Uint8Array([
        value & 0xff,
        (value >>> 8) & 0xff,
        (value >>> 16) & 0xff,
        (value >>> 24) & 0xff,
      ]),
    );
  }

  toBlob(type: string): Blob {
    return new Blob(this.chunks as BlobPart[], { type });
  }
}

/* ------------------------------------------------------------------ */
/* ZIP 항목 정의                                                       */
/* ------------------------------------------------------------------ */

export interface ZipEntry {
  /** ZIP 안의 경로 (예: 'documents/현장3-교육일지.pdf') */
  path: string;
  data: Blob | Uint8Array | ArrayBuffer | string;
}

/** manifest.json 에 기록되는 파일 1건 */
export interface ZipManifestFile {
  path: string;
  size: number;
  sha256: string;
  crc32: string;
}

interface CentralRecord {
  nameBytes: Uint8Array;
  crc: number;
  size: number;
  offset: number;
  datetime: { time: number; date: number };
}

const dosDateTime = (d: Date): { time: number; date: number } => {
  const time =
    ((d.getHours() & 0x1f) << 11) | ((d.getMinutes() & 0x3f) << 5) | ((d.getSeconds() / 2) & 0x1f);
  const date =
    (((d.getFullYear() - 1980) & 0x7f) << 9) |
    (((d.getMonth() + 1) & 0x0f) << 5) |
    (d.getDate() & 0x1f);
  return { time, date };
};

const toBytes = async (data: ZipEntry['data']): Promise<Uint8Array> => {
  if (typeof data === 'string') return encoder.encode(data);
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return new Uint8Array(await data.arrayBuffer());
};

const normalizePath = (path: string): string =>
  path.replace(/\\/g, '/').replace(/^\/+/, '');

/* ------------------------------------------------------------------ */
/* 생성                                                                */
/* ------------------------------------------------------------------ */

export interface BuildZipOptions {
  /** 주면 이 경로로 manifest.json 을 ZIP 마지막에 추가합니다. */
  manifestPath?: string;
  /** manifest.json 에 함께 담을 값 (앱 이름·건수·메모 등) */
  manifestMeta?: Record<string, unknown>;
}

export interface BuildZipResult {
  blob: Blob;
  /** 파일별 크기·CRC32·SHA-256 (manifest 와 동일) */
  files: ZipManifestFile[];
}

/**
 * ZIP 을 만듭니다.
 * @param entries 경로 + 데이터
 * @param onProgress 진행률 콜백
 * @param options manifest 포함 여부
 */
export const buildZip = async (
  entries: ZipEntry[],
  onProgress?: (done: number, total: number) => void,
  options: BuildZipOptions = {},
): Promise<BuildZipResult> => {
  const body = new ByteWriter();
  const central: CentralRecord[] = [];
  const files: ZipManifestFile[] = [];
  const stamp = dosDateTime(new Date());

  /** 실제 바이트를 ZIP 에 쓰고 기록을 남깁니다. */
  const writeEntry = (path: string, bytes: Uint8Array, crc: number): void => {
    const nameBytes = encoder.encode(path);
    const offset = body.offset;

    body.u32(0x04034b50); // local file header
    body.u16(20); // version needed
    body.u16(0x0800); // UTF-8 파일명 플래그
    body.u16(0); // store (무압축)
    body.u16(stamp.time);
    body.u16(stamp.date);
    body.u32(crc);
    body.u32(bytes.length); // compressed size
    body.u32(bytes.length); // uncompressed size
    body.u16(nameBytes.length);
    body.u16(0); // extra length
    body.push(nameBytes);
    body.push(bytes);

    central.push({ nameBytes, crc, size: bytes.length, offset, datetime: stamp });
  };

  for (let i = 0; i < entries.length; i += 1) {
    const path = normalizePath(entries[i].path);
    const bytes = await toBytes(entries[i].data);
    const crc = crc32(bytes);
    writeEntry(path, bytes, crc);
    files.push({
      path,
      size: bytes.length,
      sha256: await sha256(bytes),
      crc32: crc.toString(16).padStart(8, '0'),
    });
    onProgress?.(i + 1, entries.length);
  }

  /* manifest 는 모든 해시가 계산된 뒤에 만듭니다(자기 자신은 목록에서 뺍니다). */
  if (options.manifestPath) {
    const manifest = {
      app: 'gubo-safety',
      ...(options.manifestMeta ?? {}),
      fileCount: files.length,
      files,
    };
    const bytes = encoder.encode(JSON.stringify(manifest, null, 2));
    writeEntry(normalizePath(options.manifestPath), bytes, crc32(bytes));
  }

  const centralStart = body.offset;
  central.forEach(rec => {
    body.u32(0x02014b50); // central directory header
    body.u16(20); // version made by
    body.u16(20); // version needed
    body.u16(0x0800); // UTF-8
    body.u16(0); // store
    body.u16(rec.datetime.time);
    body.u16(rec.datetime.date);
    body.u32(rec.crc);
    body.u32(rec.size);
    body.u32(rec.size);
    body.u16(rec.nameBytes.length);
    body.u16(0); // extra
    body.u16(0); // comment
    body.u16(0); // disk number
    body.u16(0); // internal attrs
    body.u32(0); // external attrs
    body.u32(rec.offset);
    body.push(rec.nameBytes);
  });

  const centralSize = body.offset - centralStart;

  body.u32(0x06054b50); // end of central directory
  body.u16(0); // disk
  body.u16(0); // disk with central dir
  body.u16(central.length);
  body.u16(central.length);
  body.u32(centralSize);
  body.u32(centralStart);
  body.u16(0); // comment length

  return { blob: body.toBlob('application/zip'), files };
};

/** 파일명 안전화 — 한글은 유지하고 경로 구분자·제어문자만 바꿉니다. */
export const safeZipName = (name: string, fallback = 'file'): string => {
  const cleaned = (name || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim();
  return cleaned || fallback;
};
