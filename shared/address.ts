import type { AddressForm } from './contracts';

/** The same sentence in every form of address. `one` is for text that is written alike in feminine and masculine. */
export type AddressText = { female: string; male: string; plural: string } | { one: string; plural: string };

/** Nothing chosen (or signed out) = plural. Slash forms are never shown (PRD 4.3). */
export function addressed(form: AddressForm | null | undefined, text: AddressText): string {
  if (!form || form === 'plural') return text.plural;
  return 'one' in text ? text.one : text[form];
}
