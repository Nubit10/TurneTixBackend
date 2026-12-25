import { deflateRawSync } from 'node:zlib';
import { MAX_ROWS, readReportFile, readXml } from './report-file';
import { attributesOf, detailTags } from './report-xml';
import { xlsxSize } from './xlsx-size';

const TZ = 'America/Bogota';
const elapsed = (job: () => unknown) => {
  const start = performance.now();
  job();
  return performance.now() - start;
};

/** Un ZIP con una sola parte, que puede mentir sobre cuánto pesa abierta. */
function zipWith(content: Buffer, declared = content.length): Uint8Array {
  const packed = deflateRawSync(content, { level: 9 });
  const name = Buffer.from('xl/worksheets/sheet1.xml');
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(packed.length, 18);
  local.writeUInt32LE(declared, 22);
  local.writeUInt16LE(name.length, 26);
  const entry = Buffer.alloc(46);
  entry.writeUInt32LE(0x02014b50, 0);
  entry.writeUInt16LE(8, 10);
  entry.writeUInt32LE(packed.length, 20);
  entry.writeUInt32LE(declared, 24);
  entry.writeUInt16LE(name.length, 28);
  const directoryAt = local.length + name.length + packed.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(entry.length + name.length, 12);
  end.writeUInt32LE(directoryAt, 16);
  return new Uint8Array(Buffer.concat([local, name, packed, entry, name, end]));
}

describe('archivos hechos para tumbar el servidor (SPEC-57)', () => {
  it('etiquetas sin cerrar y atributos enormes se leen en una pasada', () => {
    const open = '<Detalles '.repeat(200_000);
    const name = `<Detalles ${'a'.repeat(2_000_000)}/>`;
    const spaces = `<Detalles ${'a='.concat(' '.repeat(50)).repeat(40_000)}/>`;
    for (const content of [open, name, spaces])
      expect(elapsed(() => readXml(content, TZ))).toBeLessThan(1_500);
  });

  it('se leen los mismos datos de siempre', () => {
    expect(
      detailTags('<Detalles a="1"/><DetallesOtros b="2"/><Detalles c="3">', 9),
    ).toHaveLength(2);
    expect({
      ...attributesOf(` a = "1" b="x &amp; &#241;" c='no' d:e="2>3" `),
    }).toEqual({ a: '1', b: 'x & ñ', 'd:e': '2>3' });
    expect({ ...attributesOf('x="1" roto="sin cerrar') }).toEqual({ x: '1' });
  });

  it('no se leen más citas que el tope y una', () =>
    expect(
      readXml('<Detalles a="1"/>'.repeat(MAX_ROWS + 50), TZ).errors.length,
    ).toBe(MAX_ROWS + 1));

  it('un Excel que se infla no se abre, aunque mienta sobre su tamaño', async () => {
    const bomb = zipWith(Buffer.alloc(60 * 1024 * 1024, 65), 100);
    expect(bomb.length).toBeLessThan(200_000);
    expect(await xlsxSize(bomb)).toBe('too_big');
    expect((await readReportFile(bomb, TZ)).errors[0].reason).toContain(
      'demasiado grande por dentro',
    );
    expect(await xlsxSize(zipWith(Buffer.from('<x/>')))).toBe('fits');
    expect(await xlsxSize(new Uint8Array([0x50, 0x4b, 1, 2]))).toBe('damaged');
  });
});
