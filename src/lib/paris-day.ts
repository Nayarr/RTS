const PARIS = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Paris',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
/** Jour de Paris (AAAA-MM-JJ) d'un horodatage, ou la date telle quelle. */
export const parisDay = (value: string | null | undefined) =>
  !value ? null : value.length === 10 ? value : PARIS.format(new Date(value));
