/** El código de una sede a partir de su nombre: `Sede Montería` → `sede-monteria`. */
export function codeFromName(name: string): string {
  const code = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 34)
    .replace(/-+$/, '');
  return code.length >= 3 ? code : `sede-${code || '1'}`;
}

/** El primero libre: `sede-monteria`, `sede-monteria-2`… */
export function freeCode(wanted: string, taken: ReadonlySet<string>): string {
  if (!taken.has(wanted)) return wanted;
  let n = 2;
  while (taken.has(`${wanted}-${n}`)) n += 1;
  return `${wanted}-${n}`;
}
