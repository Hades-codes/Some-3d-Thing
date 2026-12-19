import type { IndexedMesh } from './meshProcessor.ts';

/**
 * Exports an IndexedMesh to Wavefront OBJ text format (v / vt / vn / f).
 */
export function exportMeshToObj(mesh: IndexedMesh, objectName = 'Forma3DSubject'): Buffer {
  const lines: string[] = [
    '# Exported by Forma3D',
    `o ${objectName.replace(/[^a-zA-Z0-9_-]/g, '_')}`,
  ];
  const vertCount = mesh.positions.length / 3;
  for (let i = 0; i < vertCount; i++) {
    lines.push(
      `v ${mesh.positions[i * 3].toFixed(5)} ${mesh.positions[i * 3 + 1].toFixed(5)} ${mesh.positions[i * 3 + 2].toFixed(5)}`,
    );
  }
  for (let i = 0; i < vertCount; i++) {
    lines.push(`vt ${mesh.uvs[i * 2].toFixed(5)} ${(1 - mesh.uvs[i * 2 + 1]).toFixed(5)}`);
  }
  for (let i = 0; i < vertCount; i++) {
    lines.push(
      `vn ${mesh.normals[i * 3].toFixed(5)} ${mesh.normals[i * 3 + 1].toFixed(5)} ${mesh.normals[i * 3 + 2].toFixed(5)}`,
    );
  }
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const a = mesh.indices[i] + 1;
    const b = mesh.indices[i + 1] + 1;
    const c = mesh.indices[i + 2] + 1;
    lines.push(`f ${a}/${a}/${a} ${b}/${b}/${b} ${c}/${c}/${c}`);
  }
  return Buffer.from(lines.join('\n') + '\n', 'utf8');
}

/**
 * Exports an IndexedMesh to Binary STL format (80-byte header + uint32 triangle count + facets).
 */
export function exportMeshToStl(mesh: IndexedMesh): Buffer {
  const triCount = Math.floor(mesh.indices.length / 3);
  const buffer = Buffer.alloc(84 + triCount * 50);
  buffer.write('Forma3D Binary STL Export', 0, 'ascii');
  buffer.writeUInt32LE(triCount, 80);

  let offset = 84;
  const pos = mesh.positions;
  for (let i = 0; i < triCount; i++) {
    const ia = mesh.indices[i * 3] * 3;
    const ib = mesh.indices[i * 3 + 1] * 3;
    const ic = mesh.indices[i * 3 + 2] * 3;

    const abx = pos[ib] - pos[ia];
    const aby = pos[ib + 1] - pos[ia + 1];
    const abz = pos[ib + 2] - pos[ia + 2];
    const acx = pos[ic] - pos[ia];
    const acy = pos[ic + 1] - pos[ia + 1];
    const acz = pos[ic + 2] - pos[ia + 2];
    let nx = aby * acz - abz * acy;
    let ny = abz * acx - abx * acz;
    let nz = abx * acy - aby * acx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;

    buffer.writeFloatLE(nx, offset); offset += 4;
    buffer.writeFloatLE(ny, offset); offset += 4;
    buffer.writeFloatLE(nz, offset); offset += 4;

    for (const v of [ia, ib, ic]) {
      buffer.writeFloatLE(pos[v], offset); offset += 4;
      buffer.writeFloatLE(pos[v + 1], offset); offset += 4;
      buffer.writeFloatLE(pos[v + 2], offset); offset += 4;
    }
    buffer.writeUInt16LE(0, offset); offset += 2;
  }
  return buffer;
}

// CRC-32 table for ZIP archive encoding
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Exports an IndexedMesh as a Pixar USDZ archive (uncompressed ZIP store containing
 * a 64-byte aligned scene.usda ASCII Universal Scene Description mesh file).
 */
export function exportMeshToUsdz(mesh: IndexedMesh): Buffer {
  const vertCount = mesh.positions.length / 3;
  const triCount = Math.floor(mesh.indices.length / 3);

  const points: string[] = [];
  const normals: string[] = [];
  for (let i = 0; i < vertCount; i++) {
    points.push(
      `(${mesh.positions[i * 3].toFixed(4)}, ${mesh.positions[i * 3 + 1].toFixed(4)}, ${mesh.positions[i * 3 + 2].toFixed(4)})`,
    );
    normals.push(
      `(${mesh.normals[i * 3].toFixed(4)}, ${mesh.normals[i * 3 + 1].toFixed(4)}, ${mesh.normals[i * 3 + 2].toFixed(4)})`,
    );
  }
  const faceCounts = new Array<number>(triCount).fill(3).join(', ');
  const faceIndices = Array.from(mesh.indices).join(', ');

  const usda = `#usda 1.0
(
    defaultPrim = "Forma3DScene"
    upAxis = "Y"
    metersPerUnit = 1
)

def Xform "Forma3DScene"
{
    def Mesh "SubjectMesh"
    {
        int[] faceVertexCounts = [${faceCounts}]
        int[] faceVertexIndices = [${faceIndices}]
        point3f[] points = [${points.join(', ')}]
        normal3f[] normals = [${normals.join(', ')}] (
            interpolation = "vertex"
        )
        uniform token subdivisionScheme = "none"
    }
}
`;

  const filenameBuf = Buffer.from('scene.usda', 'utf8');
  const dataBuf = Buffer.from(usda, 'utf8');
  const dataCrc = crc32(dataBuf);

  // USDZ requires file payload offset aligned to 64 bytes via ZIP extra field
  const baseHeaderLen = 30 + filenameBuf.length;
  const rem = baseHeaderLen % 64;
  const extraLen = rem === 0 ? 0 : 64 - rem;
  const extraBuf = Buffer.alloc(extraLen, 0);

  const localHeader = Buffer.alloc(30);
  localHeader.writeUInt32LE(0x04034b50, 0); // local file header signature
  localHeader.writeUInt16LE(20, 4); // version needed
  localHeader.writeUInt16LE(0, 6); // flags
  localHeader.writeUInt16LE(0, 8); // compression: STORE (0)
  localHeader.writeUInt16LE(0, 10); // mod time
  localHeader.writeUInt16LE(0, 12); // mod date
  localHeader.writeUInt32LE(dataCrc, 14);
  localHeader.writeUInt32LE(dataBuf.length, 18);
  localHeader.writeUInt32LE(dataBuf.length, 22);
  localHeader.writeUInt16LE(filenameBuf.length, 26);
  localHeader.writeUInt16LE(extraBuf.length, 28);

  const centralOffset = localHeader.length + filenameBuf.length + extraBuf.length + dataBuf.length;
  const centralHeader = Buffer.alloc(46);
  centralHeader.writeUInt32LE(0x02014b50, 0);
  centralHeader.writeUInt16LE(20, 4);
  centralHeader.writeUInt16LE(20, 6);
  centralHeader.writeUInt16LE(0, 8);
  centralHeader.writeUInt16LE(0, 10);
  centralHeader.writeUInt16LE(0, 12);
  centralHeader.writeUInt16LE(0, 14);
  centralHeader.writeUInt32LE(dataCrc, 16);
  centralHeader.writeUInt32LE(dataBuf.length, 20);
  centralHeader.writeUInt32LE(dataBuf.length, 24);
  centralHeader.writeUInt16LE(filenameBuf.length, 28);
  centralHeader.writeUInt16LE(0, 30); // extra length
  centralHeader.writeUInt16LE(0, 32); // comment length
  centralHeader.writeUInt16LE(0, 34); // disk number
  centralHeader.writeUInt16LE(0, 36); // internal attrs
  centralHeader.writeUInt32LE(0, 38); // external attrs
  centralHeader.writeUInt32LE(0, 42); // relative offset of local header

  const centralSize = centralHeader.length + filenameBuf.length;
  const endRecord = Buffer.alloc(22);
  endRecord.writeUInt32LE(0x06054b50, 0);
  endRecord.writeUInt16LE(0, 4);
  endRecord.writeUInt16LE(0, 6);
  endRecord.writeUInt16LE(1, 8);
  endRecord.writeUInt16LE(1, 10);
  endRecord.writeUInt32LE(centralSize, 12);
  endRecord.writeUInt32LE(centralOffset, 16);
  endRecord.writeUInt16LE(0, 20);

  return Buffer.concat([localHeader, filenameBuf, extraBuf, dataBuf, centralHeader, filenameBuf, endRecord]);
}
