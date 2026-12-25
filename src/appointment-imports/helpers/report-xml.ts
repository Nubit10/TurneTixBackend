/**
 * Las etiquetas `<Detalles …/>` del XML del reporte y sus atributos.
 *
 * Se recorre el texto una sola vez (SPEC-57). Con expresiones regulares, un
 * archivo hecho a propósito (`<Detalles <Detalles …` sin cerrar, o un atributo
 * de miles de letras) obligaba a releerlo todo desde cada posición: medio mega
 * dejaba el servidor quieto cinco segundos para todos los negocios.
 */
const TAG = '<Detalles';
const isNameChar = (c: string | undefined) => !!c && /[\w.:]/.test(c);
const isSpace = (c: string | undefined) => !!c && /\s/.test(c);

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

function unescapeXml(value: string): string {
  if (!value.includes('&')) return value;
  return value.replace(
    /&(#\d{1,7}|#x[0-9a-fA-F]{1,6}|\w{1,10});/g,
    (all, name: string) => {
      if (name.startsWith('#x'))
        return String.fromCodePoint(parseInt(name.slice(2), 16));
      if (name.startsWith('#'))
        return String.fromCodePoint(Number(name.slice(1)));
      return ENTITIES[name] ?? all;
    },
  );
}

/** El contenido de cada etiqueta, hasta `max`. */
export function detailTags(content: string, max: number): string[] {
  const tags: string[] = [];
  let from = 0;
  while (tags.length < max) {
    const at = content.indexOf(TAG, from);
    if (at < 0) break;
    const start = at + TAG.length;
    // `<DetallesOtros` es otra etiqueta.
    if (isNameChar(content[start])) {
      from = start;
      continue;
    }
    const end = content.indexOf('>', start);
    if (end < 0) break;
    tags.push(content.slice(start, end));
    from = end + 1;
  }
  return tags;
}

export function attributesOf(tag: string): Record<string, string> {
  const attributes = Object.create(null) as Record<string, string>;
  let from = 0;
  for (;;) {
    const equals = tag.indexOf('=', from);
    if (equals < 0) return attributes;
    let end = equals;
    while (end > from && isSpace(tag[end - 1])) end -= 1;
    let start = end;
    while (start > from && isNameChar(tag[start - 1])) start -= 1;
    let quote = equals + 1;
    while (isSpace(tag[quote])) quote += 1;
    if (tag[quote] !== '"' || start === end) {
      from = quote > equals + 1 ? quote : equals + 1;
      continue;
    }
    const close = tag.indexOf('"', quote + 1);
    if (close < 0) return attributes;
    attributes[tag.slice(start, end)] = unescapeXml(
      tag.slice(quote + 1, close),
    );
    from = close + 1;
  }
}
