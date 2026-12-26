import { addressed, type AddressText } from '@shared/address';
import { useProfile } from './api';

/** Text in the form of address the user chose: say({ female, male, plural }) or say({ one, plural }). */
export function useSay() {
  const form = useProfile().data?.preferences.address_form;
  return (text: AddressText) => addressed(form, text);
}
