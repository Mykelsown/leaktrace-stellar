/**
 * Header hints. Leakers rename, translate and abbreviate columns, so headers are matched
 * against synonym lists (English, Spanish, French, Portuguese, German, Dutch and common
 * abbreviations). Headers are only a hint: column kinds are always confirmed by values.
 */
import type { ColumnKind } from './normalize.js';

/** Lowercase, no accents, words separated by single spaces. 'E-Mail_Adresse' -> 'e mail adresse'. */
export function normalizeHeader(header: string): string {
  return header
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/([a-z])([0-9])/g, '$1 $2')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Synonyms per kind, checked in this order (more specific kinds first). */
export const HEADER_HINTS: readonly (readonly [ColumnKind, readonly string[]])[] = [
  [
    'email',
    ['email', 'e mail', 'mail', 'eml', 'correo', 'courriel', 'adresse mail', 'e mail adresse'],
  ],
  [
    'phone',
    [
      'phone',
      'phone number',
      'tel',
      'telephone',
      'telefono',
      'telefone',
      'telefoon',
      'mobile',
      'mob',
      'cell',
      'cellphone',
      'msisdn',
      'gsm',
      'whatsapp',
      'ph',
      'contact number',
      'celular',
      'movil',
      'portable',
      'handy',
    ],
  ],
  [
    'id',
    [
      'id',
      'ref',
      'reference',
      'code',
      'account',
      'acct',
      'identifier',
      'codigo',
      'customer id',
      'client id',
      'member id',
      'uid',
      'no',
      'nr',
      'num',
    ],
  ],
  [
    'date',
    [
      'date',
      'dob',
      'birth',
      'birthday',
      'born',
      'joined',
      'join date',
      'signup',
      'sign up',
      'registered',
      'created',
      'since',
      'fecha',
      'data',
      'datum',
      'date inscription',
    ],
  ],
  [
    'amount',
    [
      'amount',
      'amt',
      'spend',
      'spent',
      'total',
      'price',
      'balance',
      'revenue',
      'salary',
      'income',
      'monto',
      'importe',
      'montant',
      'valor',
      'value',
      'fee',
      'cost',
      'payment',
      'gasto',
      'bedrag',
      'betrag',
    ],
  ],
  [
    'category',
    [
      'plan',
      'tier',
      'type',
      'status',
      'segment',
      'category',
      'class',
      'level',
      'group',
      'tipo',
      'categoria',
      'nivel',
      'gender',
      'sex',
      'niveau',
      'stufe',
    ],
  ],
  [
    'name',
    [
      'name',
      'full name',
      'fullname',
      'customer',
      'customer name',
      'client',
      'client name',
      'contact',
      'person',
      'nombre',
      'nom',
      'nome',
      'naam',
      'cliente',
      'nm',
    ],
  ],
  [
    'text',
    [
      'city',
      'town',
      'address',
      'addr',
      'state',
      'region',
      'country',
      'ciudad',
      'direccion',
      'ville',
      'stadt',
      'notes',
      'note',
    ],
  ],
];

/** The kind a header suggests, if any. Exact phrase first, then any word, then abbreviations. */
export function headerKindHint(header: string): ColumnKind | undefined {
  const h = normalizeHeader(header);
  if (h === '') return undefined;
  const words = h.split(' ');
  for (const [kind, synonyms] of HEADER_HINTS) {
    if (synonyms.includes(h)) return kind;
  }
  for (const [kind, synonyms] of HEADER_HINTS) {
    if (words.some((w) => synonyms.includes(w))) return kind;
  }
  for (const [kind, synonyms] of HEADER_HINTS) {
    // Abbreviations: 'teleph', 'cust nm' -> a word that starts a synonym (3+ letters).
    if (words.some((w) => w.length >= 3 && synonyms.some((s) => s.startsWith(w)))) return kind;
  }
  return undefined;
}
