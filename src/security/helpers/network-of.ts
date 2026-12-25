import { isIP } from 'node:net';

/**
 * La red de una IP, para contar intentos y peticiones (SPEC-57).
 *
 * Una conexión IPv6 de casa trae un bloque /64: 18 trillones de direcciones de
 * la MISMA persona. Contando por dirección, con cambiarla en cada intento
 * ningún freno se llena. Una IPv4 se cuenta completa, también si llega escrita
 * como IPv6 (`::ffff:1.2.3.4`).
 */
export function networkOf(ip: string | null | undefined): string | null {
  if (!ip) return null;
  const clean = ip.split('%')[0].toLowerCase();
  if (isIP(clean) !== 6) return clean;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(clean);
  if (mapped) return mapped[1];
  const [head, tail = ''] = clean.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = clean.includes('::')
    ? [
        ...left,
        ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'),
        ...right,
      ]
    : left;
  return `${groups
    .slice(0, 4)
    .map((g) => g.replace(/^0+(?=.)/, ''))
    .join(':')}::/64`;
}
