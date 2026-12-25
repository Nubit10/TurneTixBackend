import { lookup as dnsLookup } from 'node:dns';
import { BlockList, isIP, type LookupFunction } from 'node:net';

/**
 * Las direcciones a las que este servidor nunca llama por encargo de alguien
 * (SPEC-57): la propia máquina, la red interna, la nube y las reservadas.
 *
 * `BlockList` compara la dirección ya leída, no su texto: `::ffff:7f00:1`,
 * `::ffff:127.0.0.1` y `127.0.0.1` son la misma.
 */
const INTERNAL_V4: Array<[string, number]> = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3],
];
const INTERNAL_V6: Array<[string, number]> = [
  // Las que llevan una IPv4 adentro: compatible, NAT64 y 6to4.
  ['::', 96],
  ['64:ff9b::', 96],
  ['64:ff9b:1::', 48],
  ['2002::', 16],
  ['100::', 64],
  ['2001:db8::', 32],
  ['fc00::', 7],
  ['fe80::', 10],
  ['fec0::', 10],
  ['ff00::', 8],
];

const internal = new BlockList();
for (const [network, prefix] of INTERNAL_V4)
  internal.addSubnet(network, prefix, 'ipv4');
for (const [network, prefix] of INTERNAL_V6)
  internal.addSubnet(network, prefix, 'ipv6');

/** Privada, de la propia máquina, de enlace local o reservada. */
export function isPrivateIp(ip: string): boolean {
  const clean = ip.split('%')[0];
  const version = isIP(clean);
  if (version === 0) return true;
  return internal.check(clean, version === 4 ? 'ipv4' : 'ipv6');
}

export class InternalAddressError extends Error {
  constructor() {
    super('La dirección es interna.');
  }
}

/**
 * Resuelve el nombre y revisa la dirección EN EL MOMENTO de conectar. Mirarla
 * antes no basta: el dueño del dominio puede contestar una pública al revisar y
 * una interna un segundo después, al conectar.
 */
export const publicLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (error, found) => {
    const addresses = found ?? [];
    if (error) return callback(error, '', 0);
    if (!addresses.length || addresses.some((a) => isPrivateIp(a.address)))
      return callback(new InternalAddressError(), '', 0);
    if (options.all) return callback(null, addresses);
    return callback(null, addresses[0].address, addresses[0].family);
  });
};
